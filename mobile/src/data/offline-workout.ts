import type { DraftEdit, OfflineDraft } from '../domain/offline-workout';
import type { RestTimerAction } from '../domain/rest-timer';
import { uuidPattern } from '../domain/identity';
import { localDate } from '../domain/measurements';
import type { TrainerSubject, WorkoutBooking, WorkoutReceipt } from '../domain/personal-workout';
import type { ExerciseHistorySet, HistoricalEdit, JournalDetail, JournalFilter, JournalPage, TrainingAnalytics, TrainingFilter } from '../domain/workout-journal';
import { OutboxEngine } from '../sync/engine';
import type { WorkoutTransport } from '../sync/transport';
import type { LocalStorage, OpenLocalStorage, PilotWrite } from './local-storage';
import type { PilotProgramStore } from './programs/models';
import type { RefreshResult } from './programs/queries';
import type { LocalAccess, ServerAuthorization, Session } from './session';
import { workoutDatabaseName } from './workout-database';
import { WorkoutHistoryQuery } from './workout-history';

export type ExerciseHistoryTarget = { readonly kind: 'exercise' | 'variant'; readonly id: string };
export interface WorkoutReadSource {
  summary(id: string): Promise<WorkoutReceipt>;
  trainerSubject(cardId: string, forStart?: boolean): Promise<TrainerSubject>;
  checkBooking(booking: WorkoutBooking, date: string, programId: string, received: boolean, subject?: TrainerSubject): Promise<void>;
  journal(filter: JournalFilter, cursor?: string, subject?: TrainerSubject): Promise<JournalPage>;
  detail(id: string, subject?: TrainerSubject): Promise<JournalDetail>;
  changeSet(edit: HistoricalEdit, subject?: TrainerSubject): Promise<void>;
  trainingAnalytics(filter: TrainingFilter, subject?: TrainerSubject): Promise<TrainingAnalytics>;
  exerciseHistory(target: ExerciseHistoryTarget, subject?: TrainerSubject): Promise<{ readonly name: string; readonly days: readonly {
    readonly date: string; readonly entries: readonly { readonly set_id: string; readonly reps: number; readonly weight: number }[];
  }[] }>;
}

type Dependencies = {
  openStorage: OpenLocalStorage;
  randomUUID(): string;
  now(): number;
  transport(auth: ServerAuthorization): WorkoutTransport;
  reads(auth: ServerAuthorization): WorkoutReadSource;
  received?: { store: PilotProgramStore; refresh(id: string): Promise<RefreshResult> };
  refreshOwnProgram?(id: string): Promise<RefreshResult>;
};
type ReceivedStart = { readonly receivedVersion: string };

export class OfflineWorkoutFlow {
  #closed = false;
  #history: WorkoutHistoryQuery;

  private constructor(private readonly session: Session, readonly access: LocalAccess, private readonly programs: PilotProgramStore,
    private readonly storage: LocalStorage, private readonly dependencies: Dependencies) {
    this.#history = new WorkoutHistoryQuery(session, access, storage);
  }

  static async open(session: Session, access: LocalAccess, bind: (access: LocalAccess) => PilotProgramStore, dependencies: Dependencies) {
    if (!WorkoutHistoryQuery.isCurrent(session, access)) throw new Error('local-access-closed');
    const programs = bind(access);
    const storage = await dependencies.openStorage(workoutDatabaseName, access.owner);
    const flow = new OfflineWorkoutFlow(session, access, programs, storage, dependencies);
    if (!flow.isCurrent()) { await flow.close(); throw new Error('local-access-closed'); }
    return flow;
  }

  isCurrent = () => !this.#closed && this.#history.isCurrent();

  #requireCurrent() { if (!this.isCurrent()) throw new Error('local-access-closed'); }

  async #checkSelection() {
    this.#requireCurrent();
    await this.programs.checkSelection();
    this.#requireCurrent();
  }

  async resume() {
    this.#requireCurrent();
    const draft = await this.storage.readPilotDraft();
    // IDB/SQLite, not the timing of a BroadcastChannel notification, decides
    // whether the originating tab still owns this result.
    await this.#checkSelection();
    return draft;
  }

  async drafts() {
    this.#requireCurrent();
    const drafts = await this.storage.listPilotDrafts();
    await this.#checkSelection();
    return drafts;
  }

  inspect(programId: string, received = false) {
    const store = received ? this.dependencies.received?.store : this.programs;
    if (!store) throw new Error('download-unavailable');
    return store.withPilotSelection(async () => {
      this.#requireCurrent();
      const result = await store.inspectAdmission(programId, this.dependencies.now);
      this.#requireCurrent();
      return result;
    });
  }

  async startForClient(programId: string, dayId: string, cardId: string, expectedVersion?: string, booking?: WorkoutBooking) {
    const auth = this.session.authorization(this.access.owner);
    if (!auth?.canSend() || !this.dependencies.refreshOwnProgram) throw new Error('admission-refresh-required');
    if (await this.dependencies.refreshOwnProgram(programId) !== 'saved') throw new Error('admission-refresh-required');
    const subject = await this.#readServer((source) => source.trainerSubject(cardId, true));
    return this.#start(programId, dayId, undefined, { auth, subject, expectedVersion }, booking);
  }

  start(programId: string, dayId: string, target?: ReceivedStart, booking?: WorkoutBooking) { return this.#start(programId, dayId, target, undefined, booking); }

  async #start(programId: string, dayId: string, target?: ReceivedStart, trainer?: { auth: ServerAuthorization; subject: TrainerSubject; expectedVersion?: string }, booking?: WorkoutBooking) {
    const received = target && this.dependencies.received;
    if (target && !received) throw new Error('download-unavailable');
    this.#requireCurrent();
    let auth: ServerAuthorization | undefined;
    if (received && this.session.snapshot().online) {
      auth = this.session.authorization(this.access.owner);
      if (!auth) throw new Error('admission-refresh-required');
      // An online start must get a fresh decision. Do not hold the selection
      // gate across network I/O or use the cached grant if the check fails.
      const result = await received.refresh(programId);
      if (result !== 'saved') throw new Error(result === 'unavailable' ? 'server-denied' : 'admission-refresh-required');
    }
    const bookingAuth = booking && this.session.authorization(this.access.owner);
    const bookingDay = booking && localDate(new Date(this.dependencies.now()));
    if (booking && bookingDay) {
      if (!bookingAuth?.canSend()) throw new Error('calendar-changed');
      await this.#readServer((source) => source.checkBooking(booking, bookingDay, programId, !!received, trainer?.subject));
    }
    const store = received?.store ?? this.programs;
    return store.withPilotSelection(async () => {
      this.#requireCurrent();
      const { download, proof, problem } = await store.inspectAdmission(programId, this.dependencies.now);
      this.#requireCurrent();
      if (target && download && download.programUpdatedAt !== target.receivedVersion) throw new Error('program-changed');
      if (target && (auth ? !auth.canSend() : this.session.snapshot().online)) throw new Error('admission-refresh-required');
      if (booking && (!bookingAuth?.canSend() || bookingDay !== localDate(new Date(this.dependencies.now())))) throw new Error('calendar-changed');
      if (trainer && !trainer.auth.canSend()) throw new Error('admission-refresh-required');
      if (trainer?.expectedVersion && proof?.programUpdatedAt !== trainer.expectedVersion) throw new Error('program-changed');
      return this.storage.writePilot({ kind: 'start', id: this.dependencies.randomUUID(), programId, dayId, expectedRevision: 0,
        snapshotId: download?.snapshotId, day: download?.days.find((day) => day.id === dayId), proof, problem,
        ...(trainer && { subject: trainer.subject }), ...(booking && { booking }) },
      () => this.isCurrent() && (!trainer || trainer.auth.canSend()) && (!booking || bookingAuth?.canSend() === true), this.dependencies.now);
    }).then((result) => { this.#requireCurrent(); return result; });
  }

  #write(command: PilotWrite) {
    return this.programs.withPilotSelection(async () => {
      // Selection only: the committed day and proof no longer depend on a download.
      await this.#checkSelection();
      return this.storage.writePilot(command, this.isCurrent, this.dependencies.now);
    }).then((result) => { this.#requireCurrent(); return result; });
  }

  edit(draft: OfflineDraft, edit: DraftEdit) {
    return this.#write({ kind: 'edit', id: draft.id, expectedRevision: draft.revision, ...(draft.subject && { subject: draft.subject }), edit });
  }

  record(draft: OfflineDraft, slotId: string, variantId: string, reps: number, weight: number) {
    const now = this.dependencies.now();
    return this.edit(draft, { kind: 'record', set: { id: this.dependencies.randomUUID(), slotId, variantId,
      reps, weight, performedAt: new Date(now).toISOString() } });
  }

  updateSet(draft: OfflineDraft, slotId: string, setId: string, reps: number, weight: number) {
    return this.edit(draft, { kind: 'update-set', slotId, setId, reps, weight });
  }

  deleteSet(draft: OfflineDraft, slotId: string, setId: string) {
    return this.edit(draft, { kind: 'delete-set', slotId, setId });
  }

  restTimer(draft: OfflineDraft, action: RestTimerAction) {
    return this.edit(draft, { kind: 'rest-timer', action });
  }

  discard = (draft: OfflineDraft) => this.#write({ kind: 'discard', id: draft.id, expectedRevision: draft.revision, ...(draft.subject && { subject: draft.subject }) });
  finish = async (draft: OfflineDraft) => {
    const result = await this.#write({ kind: 'finish', id: draft.id, expectedRevision: draft.revision, ...(draft.subject && { subject: draft.subject }) });
    this.#drain?.wake();
    return result;
  };
  async history(subject?: TrainerSubject) {
    const rows = await this.#history.list(subject);
    await this.#checkSelection();
    return rows;
  }

  /** Actor-owned local delivery evidence only; never returns protected client results. */
  async localClientCompletion(id: string, cardId: string) {
    if (!uuidPattern.test(id) || !uuidPattern.test(cardId)) return;
    await this.#checkSelection();
    const delivery = await this.#history.clientDelivery(id, cardId);
    await this.#checkSelection();
    return delivery ? { delivery } : undefined;
  }

  async #readServer<T>(read: (source: WorkoutReadSource) => Promise<T>) {
    const { auth, request } = await this.programs.withPilotSelection(async () => {
      await this.#checkSelection();
      const auth = this.session.authorization(this.access.owner);
      if (!auth?.canSend()) throw new Error('server-read-unavailable');
      const request = read(this.dependencies.reads(auth));
      void request.catch(() => undefined);
      return { auth, request };
    });
    try { return await request; }
    finally {
      await this.#checkSelection();
      if (!auth.canSend()) throw new Error('server-read-unavailable');
    }
  }

  async serverSummary(id: string) {
    if (!uuidPattern.test(id) || !(await this.history())?.some((row) => row.sessionId === id && row.delivery === 'acked')) {
      throw new Error('server-read-unavailable');
    }
    return this.#readServer((source) => source.summary(id));
  }

  trainerSubject = (id: string) => this.#readServer((source) => source.trainerSubject(id));

  journal = (filter: JournalFilter, cursor?: string, subject?: TrainerSubject) => this.#readServer((source) => source.journal(filter, cursor, subject));

  journalDetail = (id: string, subject?: TrainerSubject) => this.#readServer((source) => source.detail(id, subject));

  changeHistoricalSet = (edit: HistoricalEdit, subject?: TrainerSubject) => this.#readServer((source) => source.changeSet(edit, subject));

  trainingAnalytics = (filter: TrainingFilter, subject?: TrainerSubject) => this.#readServer((source) => source.trainingAnalytics(filter, subject));

  exerciseHistory(target: ExerciseHistoryTarget, subject?: TrainerSubject) {
    if (!uuidPattern.test(target.id)) throw new Error('server-read-unavailable');
    return this.#readServer((source) => source.exerciseHistory(target, subject));
  }

  async localExerciseHistory(target: ExerciseHistoryTarget): Promise<ExerciseHistorySet[]> {
    this.#requireCurrent();
    if (!uuidPattern.test(target.id)) return [];
    const sets = await this.#history.exercise(target, this.storage.readFinishedPilotDraft);
    await this.#checkSelection();
    return sets;
  }

  #bindTransport(auth: ServerAuthorization, current: () => boolean, foreground: () => boolean): WorkoutTransport {
    const transport = this.dependencies.transport(auth);
    return {
      owner: transport.owner,
      isCurrent: () => current() && transport.isCurrent(),
      canSend: () => current() && foreground() && transport.canSend(),
      sendWorkout: async (op) => {
        const { request } = await this.programs.withPilotSelection(async () => {
          await this.#checkSelection();
          if (!current() || !foreground() || !transport.canSend()) throw new Error('sender-retired');
          // Initiate under the selection gate; never hold it during network I/O.
          const request = transport.sendWorkout(op);
          void request.catch(() => undefined);
          return { request };
        });
        try { return await request; }
        finally { await this.#checkSelection(); }
      },
    };
  }

  #drain?: { wake(): void; stop(): void };

  /** One foreground sender per open owner flow, independent of any read model. */
  startDrain(foreground: () => boolean) {
    this.#requireCurrent();
    if (this.#drain) throw new Error('Sender already attached');
    let sender: { auth: ServerAuthorization; engine: OutboxEngine } | undefined;
    const task = this.#observe(async (current) => {
      if (!foreground()) return;
      const auth = this.session.authorization(this.access.owner);
      if (!auth) return;
      // Fail closed without a durable selection check or Web Locks.
      await this.programs.withPilotSelection(() => this.#checkSelection());
      if (!current() || !auth.canSend() || !foreground()) return;
      if (sender?.auth !== auth) {
        sender?.engine.stop();
        // Keep the durable selection check and outbox CAS under the same
        // gate as account switches. Never hold it across HTTP.
        const engine = new OutboxEngine({ owner: this.storage.owner,
          updateOutbox: (plan) => this.programs.withPilotSelection(async () => {
            await this.#checkSelection();
            return this.storage.updateOutbox(plan);
          }),
        }, this.#bindTransport(auth, current, foreground), { now: this.dependencies.now });
        sender = { auth, engine };
        // Only a new server permit may resume needs_auth. Don't latch a
        // failed resume (storage error or retirement) as a successful one.
        try { await engine.resumeWorkoutAuth(); }
        catch (error) { engine.stop(); sender = undefined; throw error; }
        if (!current() || !auth.canSend() || !foreground()) { engine.stop(); sender = undefined; return; }
      }
      await sender.engine.drain();
    });
    const unsubscribe = this.session.subscribe(task.wake);
    const drain = { wake: task.wake, stop: () => {
      unsubscribe(); task.stop(); sender?.engine.stop();
      if (this.#drain === drain) this.#drain = undefined;
    } };
    this.#drain = drain;
    drain.wake();
    return drain;
  }

  observeHistory(report: (rows: NonNullable<Awaited<ReturnType<OfflineWorkoutFlow['history']>>>) => void, failed: () => void,
    subject?: TrainerSubject) {
    return this.#observe(async (current) => {
      const rows = await this.history(subject);
      if (current() && rows) report(rows);
    }, failed);
  }

  #stops = new Set<() => void>();
  #observe(work: (current: () => boolean) => Promise<void>, failed?: () => void) {
    let live = true;
    let running = false;
    let dirty = false;
    const current = () => live && this.isCurrent();
    const tick = async () => {
      if (running || !current()) return;
      running = true;
      try {
        do { dirty = false; await work(current); } while (current() && dirty);
      } catch { if (current()) failed?.(); }
      finally { running = false; }
    };
    const stop = () => { live = false; this.#stops.delete(stop); };
    this.#stops.add(stop);
    return { stop, wake: () => { dirty = true; void tick(); } };
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true;
    this.#drain?.stop();
    for (const stop of this.#stops) stop();
    await this.storage.close();
  }
}
