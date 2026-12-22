import { sameStorageOwner, uuidPattern, type StorageOwner } from '../domain/identity';
import { confirmedClients, sameCard, type AccountRole, type AssignmentSource, type CardCommand, type ClientCard, type RosterClient } from '../domain/trainer-client';
import { calendarTime, monthOf, sameEvent, scopeEvent, validEventDate,
  type CalendarCommand, type CalendarEvent, type Month, type WorkoutResults } from '../domain/trainer-workspace';
import type { LocalAccess } from './session';
import { ConnectionError } from './trainer-client';
import type { ProgramCard, ProgramTree } from './programs/models';

type ClientProgram = ProgramCard & { clientId: string };

export interface TrainerWorkspaceSource {
  role(): Promise<AccountRole>;
  roster(): Promise<readonly RosterClient[]>;
  card(id: string): Promise<ClientCard>;
  sendCard(command: CardCommand): Promise<string | undefined>;
  programs(): Promise<readonly AssignmentSource[]>;
  clientPrograms(): Promise<readonly ClientProgram[]>;
  clientProgram(id: string, clientId: string): Promise<ProgramTree>;
  workouts(cardId: string, from: string, to: string): Promise<WorkoutResults>;
  month(period: Month): Promise<CalendarEvent[]>;
  sendEvent(command: CalendarCommand): Promise<void>;
}
type Permit = { owner: StorageOwner; current(): boolean; source: TrainerWorkspaceSource };

/** Server-only workspace. A storage selector check does not store any trainer data. */
export class TrainerWorkspace {
  #writing = false;
  constructor(readonly access: LocalAccess, private readonly authorize: () => Permit | undefined,
    private readonly checkSelection: () => Promise<void>) {}

  async #check(permit?: Permit) {
    if (!this.access.isCurrent()) throw new ConnectionError('retired');
    await this.checkSelection().catch(() => { throw new ConnectionError('retired'); });
    if (!this.access.isCurrent() || (permit && !permit.current())) throw new ConnectionError('retired');
  }

  async #permit(trainerOnly = true) {
    await this.#check();
    const permit = this.authorize();
    if (!permit || !sameStorageOwner(permit.owner, this.access.owner) || !permit.current()) throw new ConnectionError('forbidden');
    if (trainerOnly && await permit.source.role() !== 'trainer') throw new ConnectionError('forbidden');
    await this.#check(permit);
    return permit;
  }

  async roster() {
    const permit = await this.#permit();
    const rows = await permit.source.roster();
    await this.#check(permit);
    return rows;
  }

  async clientPrograms() {
    const permit = await this.#permit();
    const programs = await permit.source.clientPrograms();
    const clients = new Map(confirmedClients(await permit.source.roster()).map((row) => [row.id, row.name]));
    await this.#check(permit);
    return programs.flatMap((program) => clients.has(program.clientId) ? [{ ...program, clientName: clients.get(program.clientId) }] : []);
  }

  async clientProgram(id: string, clientId: string) {
    if (!uuidPattern.test(id) || !uuidPattern.test(clientId)) throw new ConnectionError('revoked');
    const permit = await this.#permit();
    const before = await this.#verifiedCard(permit, clientId);
    if (before.status !== 'active') throw new ConnectionError('revoked');
    const program = await permit.source.clientProgram(id, clientId);
    const after = await this.#verifiedCard(permit, clientId);
    if (after.status !== 'active' || after.accountId !== before.accountId) throw new ConnectionError('revoked');
    return { program, clientName: after.name };
  }

  async #verifiedCard(permit: Permit, id: string) {
    if (!uuidPattern.test(id)) throw new ConnectionError('revoked');
    const card = await permit.source.card(id);
    const current = (await permit.source.roster()).find((row) => row.id === id);
    await this.#check(permit);
    if (!current || current.status === 'unlinked' || current.status !== card.status || current.accountId !== card.accountId)
      throw new ConnectionError('revoked');
    return card;
  }

  async changeCard(command: CardCommand) {
    if (this.#writing) throw new ConnectionError('conflict');
    this.#writing = true;
    try {
      const permit = await this.#permit();
      if (command.kind !== 'create') {
        const current = await this.#verifiedCard(permit, command.card.id);
        if (!sameCard(current, command.card)) throw new ConnectionError('conflict');
        if ((command.kind === 'edit' && current.accountId !== null)
            || (command.kind === 'archive' && current.status !== 'active')
            || (command.kind === 'unarchive' && current.status !== 'archived')
            || (command.kind === 'unlink' && current.accountId === null)) throw new ConnectionError('forbidden');
      }
      await this.#check(permit);
      try {
        const id = await permit.source.sendCard(command);
        await this.#check(permit);
        return id;
      }
      catch (e) {
        if (e instanceof ConnectionError && ['forbidden', 'client-limit', 'revoked', 'conflict', 'rejected'].includes(e.kind)) throw e;
        throw new ConnectionError('ambiguous');
      }
    } finally { this.#writing = false; }
  }

  async client(cardId: string, from: string, to: string) {
    if (!uuidPattern.test(cardId)) throw new ConnectionError('revoked');
    const permit = await this.#permit();
    const { source } = permit;
    const expected = await this.#verifiedCard(permit, cardId);
    if (expected.status === 'archived') return { card: expected };
    const workouts = await source.workouts(cardId, from, to).catch((e: unknown) => {
      if (e instanceof ConnectionError && (e.kind === 'forbidden' || e.kind === 'revoked')) throw e;
      return undefined;
    });
    const card = await this.#verifiedCard(permit, cardId);
    if (card.accountId !== expected.accountId || card.status !== 'active') throw new ConnectionError('revoked');
    return { card, workouts };
  }

  async calendar(period: Month, personalOnly = false) {
    const permit = await this.#permit(!personalOnly);
    const { source } = permit;
    const [events, programs] = await Promise.all([source.month(period), source.programs()]);
    const clients = personalOnly ? [] : confirmedClients(await source.roster());
    await this.#check(permit);
    const active = new Set(clients.map((row) => row.id));
    return { events: events.filter((event) => !personalOnly || event.type === 'personal').map((event) => scopeEvent(event, active)), clients, programs };
  }

  async changeEvent(command: CalendarCommand, personalOnly = false) {
    if (this.#writing) throw new ConnectionError('conflict');
    this.#writing = true;
    try {
      const permit = await this.#permit(!personalOnly);
      const { source } = permit;
      if (personalOnly && ((command.kind !== 'create' && command.event.type !== 'personal')
          || (command.kind !== 'cancel' && command.draft.clientIds.length))) throw new ConnectionError('forbidden');
      const actual = command.kind === 'create' ? undefined
        : (await source.month(monthOf(command.event.date))).find((row) => row.id === command.event.id);
      const active = new Set(personalOnly ? [] : confirmedClients(await source.roster()).map((client) => client.id));
      // Reconcile an observed conflict early. The server checks the same version atomically.
      if (command.kind !== 'create' && (!actual || actual.status !== 'planned' || !sameEvent(command.event, scopeEvent(actual, active))))
        throw new ConnectionError('conflict');
      if (command.kind !== 'cancel') {
        const { draft } = command;
        if (!validEventDate(draft.date) || !calendarTime.test(draft.time) || new Set(draft.clientIds).size !== draft.clientIds.length
            || (draft.programId !== null && !uuidPattern.test(draft.programId))) throw new ConnectionError('rejected');
        if (!draft.clientIds.every((id) => active.has(id))) throw new ConnectionError('revoked');
        if (draft.programId !== null && (command.kind === 'create' || command.event.programId !== draft.programId)
            && !(await source.programs()).some((p) => p.id === draft.programId)) throw new ConnectionError('revoked');
      }
      await this.#check(permit);
      try {
        await source.sendEvent(command);
        await this.#check(permit);
      } catch (e) {
        if (e instanceof ConnectionError && ['forbidden', 'revoked', 'conflict', 'rejected'].includes(e.kind)) throw e;
        throw new ConnectionError('ambiguous');
      }
    } finally { this.#writing = false; }
  }
}
