import { uuidPattern } from '../../../src/domain/identity';
import { OutboxEngine } from '../../../src/sync/engine';
import type { WorkoutTransport } from '../../../src/sync/transport';
import { sameStorageOwner, type LocalStorage, type LocalWorkout, type OpenLocalStorage, type OutboxDelivery } from '../../../src/data/local-storage';
import type { LocalAccess, ServerAuthorization, Session } from '../../../src/data/session';
import { requireProgramId, writablePersonalProgram, type ProgramAccessSnapshot } from '../../../src/data/workout-access';

import { workoutDatabaseName } from '../../../src/data/workout-database';
export { workoutDatabaseName } from '../../../src/data/workout-database';

interface WorkoutDependencies {
  openStorage: OpenLocalStorage;
  randomUUID(): string;
  bindWorkout(auth: ServerAuthorization): WorkoutTransport & {
    readProgramAccess(id: string): Promise<ProgramAccessSnapshot>;
  };
}

export class WorkoutFinishFlow {
  #engine?: { auth: ServerAuthorization; engine: OutboxEngine };
  #stopped = false;

  private constructor(private readonly session: Session, readonly access: LocalAccess,
    private readonly storage: LocalStorage, private readonly dependencies: WorkoutDependencies) {}

  static async open(session: Session, access: LocalAccess, dependencies: WorkoutDependencies): Promise<WorkoutFinishFlow> {
    if (session.snapshot().local !== access || !access.isCurrent()) throw new Error('Local access is locked');
    const storage = await dependencies.openStorage(workoutDatabaseName, access.owner);
    if (!access.isCurrent() || !sameStorageOwner(storage.owner, access.owner)) {
      await storage.close();
      throw new Error('Local access is locked');
    }
    return new WorkoutFinishFlow(session, access, storage, dependencies);
  }

  async start(programId: string, now = Date.now()): Promise<string> {
    this.#assertActive();
    const auth = this.session.authorization(this.storage.owner);
    if (!auth) throw new Error('Server authorization required');
    requireProgramId(programId);
    const access = await this.dependencies.bindWorkout(auth).readProgramAccess(programId);
    this.#assertActive();
    if (!auth.canSend()) throw new Error('Server authorization required');
    const program = writablePersonalProgram(programId, access);
    for (const day of program.days) {
      for (const slot of day.slots) {
        if (slot.kind !== 'exercise') continue;
        const variant = slot.exercises.find((row) => row.variant_order === 0);
        if (!variant || !Number.isInteger(variant.reps) || variant.reps < 1 || variant.reps > 999
            || ![day.id, slot.id, variant.id].every((id) => uuidPattern.test(id))) continue;
        const started = new Date(now);
        const at = started.toISOString();
        const localDate = `${started.getFullYear()}-${String(started.getMonth() + 1).padStart(2, '0')}-${String(started.getDate()).padStart(2, '0')}`;
        // Single diagnostic set on an actual program node; no editor or fake program IDs.
        const id = this.dependencies.randomUUID();
        await this.storage.transact([{ kind: 'start-workout', workout: { state: 'active', draft: {
          id, program_id: program.id, day_id: day.id, started_at: at, local_date: localDate,
          exercises: [{ slot_id: slot.id, chosen_variant_id: variant.id, is_completed: true }],
          sets: [{ id: this.dependencies.randomUUID(), slot_id: slot.id, variant_id: variant.id, weight: 0, reps: variant.reps, performed_at: at }],
        } } }]);
        return id;
      }
    }
    throw new Error('Program has no suitable exercise');
  }

  async finish(id: string, now = Date.now()): Promise<void> {
    this.#assertActive();
    const current = await this.storage.getWorkout(id);
    this.#assertActive();
    if (current?.state !== 'active') throw new Error('Workout is not active');
    const payload = { ...current.draft, finished_at: new Date(Math.max(now, Date.parse(current.draft.started_at))).toISOString() };
    await this.storage.transact([{ kind: 'finish-workout', payload, queuedAt: now }]);
  }

  async list() {
    this.#assertActive();
    const workouts = await this.storage.listWorkouts();
    this.#assertActive();
    const rows = await Promise.all(workouts.map(async (workout: LocalWorkout) => ({ workout,
      delivery: workout.state === 'finished' ? (await this.storage.getOperation(workout.draft.id))?.delivery : undefined,
    })));
    this.#assertActive();
    return rows;
  }

  /** Serialize refresh/drain independently of React. The caller only signals
   * foreground, reconnect, local writes and timer ticks. */
  observe(report: (rows: Awaited<ReturnType<WorkoutFinishFlow['list']>>) => void, failed: () => void,
    foreground: () => boolean) {
    let live = true;
    let running = false;
    let dirty = false;
    const current = () => live && this.access.isCurrent();
    const tick = async () => {
      if (running || !current()) return;
      running = true;
      try {
        do {
          dirty = false;
          const before = await this.list();
          if (!current()) break;
          report(before);
          if (foreground() && await this.#syncIfReady(before) && current()) {
            const after = await this.list();
            if (current()) report(after);
          }
        } while (current() && dirty);
      } catch {
        if (current()) failed();
      } finally { running = false; }
    };
    return {
      wake: () => { dirty = true; void tick(); },
      stop: () => { live = false; },
    };
  }

  async #syncIfReady(rows: readonly { delivery?: OutboxDelivery }[]): Promise<boolean> {
    this.#assertActive();
    const auth = this.session.authorization(this.storage.owner);
    if (!auth || !rows.some(({ delivery }) => delivery?.state === 'pending' || delivery?.state === 'in_flight'
        || delivery?.state === 'needs_auth'
        || (delivery?.state === 'retry_wait' && delivery.retryAt <= Date.now()))) return false;
    if (this.#engine?.auth !== auth) {
      this.#engine?.engine.stop();
      const engine = new OutboxEngine(this.storage, this.dependencies.bindWorkout(auth));
      await engine.resumeWorkoutAuth();
      if (this.#stopped || !auth.canSend()) { engine.stop(); return false; }
      this.#engine = { auth, engine };
    }
    await this.#engine.engine.drain();
    return true;
  }

  async close(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#engine?.engine.stop();
    await this.storage.close();
  }

  #assertActive() {
    if (this.#stopped || !this.access.isCurrent()) throw new Error('Session closed');
  }
}
