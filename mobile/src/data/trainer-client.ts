import { sameStorageOwner, uuidPattern, type StorageOwner } from '../domain/identity';
import { canAssign, canDecide, type AccountRole, type AssignmentSource, type LinkedClient,
  type LinkRequest, type TrainerLink } from '../domain/trainer-client';
import type { WorkoutBooking } from '../domain/personal-workout';
import type { LocalAccess } from './session';

type Refusal = 'offline' | 'forbidden' | 'client-limit' | 'revoked' | 'conflict' | 'rejected' | 'unavailable' | 'retired' | 'ambiguous';
export class ConnectionError extends Error {
  constructor(readonly kind: Refusal) { super(kind); }
}
const refusal = (error: unknown): Refusal => error instanceof ConnectionError ? error.kind : 'unavailable';
export type Connections = { requests: readonly LinkRequest[] } & (
  { role: 'trainer'; clients: readonly LinkedClient[]; programs: readonly AssignmentSource[] } |
  { role: 'client'; trainer: TrainerLink | null }
);
export type ConnectionCommand = { kind: 'invite'; query: string } | { kind: 'accept' | 'decline' | 'cancel' | 'unlink'; id: string }
  | { kind: 'assign'; clientId: string; program: AssignmentSource; booking?: WorkoutBooking };
export type ConnectionResult = { kind: Refusal | 'pending' } | { kind: 'success'; copyId?: string };

export interface ConnectionsSource {
  role(): Promise<AccountRole>;
  requests(): Promise<readonly LinkRequest[]>;
  clients(): Promise<readonly LinkedClient[]>;
  trainer(): Promise<TrainerLink | null>;
  programs(): Promise<readonly AssignmentSource[]>;
  invite(query: string): Promise<void>;
  decide(id: string, action: 'accept' | 'decline'): Promise<void>;
  cancel(id: string): Promise<void>;
  unlink(id: string): Promise<void>;
  assign(programId: string, clientId: string, booking?: WorkoutBooking): Promise<string>;
}
type Permit = { owner: StorageOwner; current(): boolean; source: ConnectionsSource };

/** Online-only. Not an outbox: commands are sent once, after fresh checks,
 * and server authorization/transactions remain authoritative. */
export class TrainerClientFlow {
  #pending = false;
  #uncertain = new Set<string>();

  constructor(readonly access: LocalAccess, private readonly authorize: () => Permit | undefined,
    private readonly online: () => boolean, private readonly checkSelection: () => Promise<void>) {}

  private async check(permit?: Permit) {
    if (!this.access.isCurrent()) throw new ConnectionError('retired');
    await this.checkSelection().catch(() => { throw new ConnectionError('retired'); });
    if (!this.access.isCurrent()) throw new ConnectionError('retired');
    if (!this.online()) throw new ConnectionError('offline');
    if (permit && !sameStorageOwner(permit.owner, this.access.owner)) throw new ConnectionError('forbidden');
    if (permit && !permit.current()) throw new ConnectionError('retired');
  }

  private async permit() {
    await this.check();
    const permit = this.authorize();
    if (!permit || !sameStorageOwner(permit.owner, this.access.owner) || !permit.current()) throw new ConnectionError('forbidden');
    return permit;
  }

  read = async (includePrograms = true): Promise<Connections> => {
    const permit = await this.permit();
    const { source } = permit;
    const role = await source.role();
    await this.check(permit);
    if (role === 'trainer') {
      const [requests, clients, programs] = await Promise.all([source.requests(), source.clients(), includePrograms ? source.programs() : []]);
      await this.check(permit);
      return { role, requests, clients, programs };
    }
    const [requests, trainer] = await Promise.all([source.requests(), source.trainer()]);
    await this.check(permit);
    return { role, requests, trainer };
  };

  execute = async (command: ConnectionCommand): Promise<ConnectionResult> => {
    if (this.#pending) return { kind: 'pending' };
    this.#pending = true;
    const pair = command.kind === 'assign' && uuidPattern.test(command.program.id) && uuidPattern.test(command.clientId)
      ? `${command.program.id}:${command.clientId}:${command.booking?.id ?? ''}` : undefined;
    let sent = false;
    try {
      if (pair && this.#uncertain.has(pair)) return { kind: 'ambiguous' };
      const permit = await this.permit();
      const { source } = permit;
      const role = await source.role();
      let send: () => Promise<string | void>;
      switch (command.kind) {
        case 'invite': {
          const query = command.query.trim();
          if (!query || query.length > 255) return { kind: 'rejected' };
          send = () => source.invite(query);
          break;
        }
        case 'accept': case 'decline': {
          const { id, kind } = command;
          if (!uuidPattern.test(id) || !(await source.requests()).some((r) => r.id === id && canDecide(r))) return { kind: 'revoked' };
          send = () => source.decide(id, kind);
          break;
        }
        case 'cancel': {
          const { id } = command;
          if (!uuidPattern.test(id) || !(await source.requests()).some((r) => r.id === id && r.direction === 'outgoing' && r.status === 'pending'))
            return { kind: 'revoked' };
          send = () => source.cancel(id);
          break;
        }
        case 'unlink': {
          const { id } = command;
          if (!uuidPattern.test(id) || (role === 'trainer' ? !(await source.clients()).some((c) => c.id === id && c.status === 'active')
            : (await source.trainer())?.id !== id)) return { kind: 'revoked' };
          send = () => source.unlink(id);
          break;
        }
        case 'assign': {
          if (role !== 'trainer') return { kind: 'forbidden' };
          const { clientId, program } = command;
          if (!uuidPattern.test(clientId) || !uuidPattern.test(program.id)) return { kind: 'rejected' };
          const [clients, programs] = await Promise.all([source.clients(), source.programs()]);
          if (!canAssign(role, clients.find((c) => c.id === clientId))) return { kind: 'revoked' };
          const fresh = programs.find((p) => p.id === program.id);
          if (!fresh) return { kind: 'forbidden' };
          if (fresh.updatedAt !== program.updatedAt) return { kind: 'conflict' };
          send = () => source.assign(program.id, clientId, command.booking);
          break;
        }
      }
      await this.check(permit);
      sent = true;
      const copyId = await send();
      await this.check(permit);
      return { kind: 'success', ...(copyId && { copyId }) };
    } catch (error) {
      const kind = refusal(error);
      const uncertain = sent && (kind === 'ambiguous' || kind === 'unavailable' || kind === 'offline' || kind === 'retired');
      if (uncertain && pair) this.#uncertain.add(pair);
      return { kind: !this.access.isCurrent() ? 'retired' : uncertain ? 'ambiguous' : kind };
    } finally { this.#pending = false; }
  };
}
