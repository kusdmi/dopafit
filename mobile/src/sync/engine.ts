import { canReplayWorkout, sameStorageOwner, type LocalStorage, type LocalWrite, type OutboxDelivery,
  type OutboxOperation, type OutboxUpdate } from '../data/local-storage';
import { dependencyGates, Gate, queueSlots } from './queue';
import type { SyntheticTransport, TransportResult, WorkoutTransport, WorkoutTransportResult } from './transport';

type DeliveryResult = TransportResult | WorkoutTransportResult;

export type ConflictResolution = { readonly reviewedRevision: number } & (
  | { readonly kind: 'accept_remote' }
  | { readonly kind: 'reapply_local'; readonly operationId: string }
  | { readonly kind: 'merge'; readonly operationId: string; readonly label: string }
);

interface EngineOptions {
  now?: () => number;
  random?: () => number;
  leaseMs?: number;
}

const MAX_TIME = Number.MAX_SAFE_INTEGER;
const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;

type Patch = NonNullable<OutboxUpdate<unknown>['delivery']>[number];
const patch = (op: OutboxOperation, updatedAt: number, value: OutboxDelivery): Patch => (
  { operationId: op.operationId, updatedAt, value }
);

const dueAt = (now: number, delay: number) => Math.min(MAX_TIME, now + delay);
const isLeased = (op: OutboxOperation, now: number) => (
  op.delivery.state === 'in_flight' && now < op.delivery.leaseUntil
);

export class OutboxEngine {
  readonly #now: () => number;
  readonly #random: () => number;
  readonly #leaseMs: number;
  #stopped = false;

  constructor(
    private readonly storage: Pick<LocalStorage, 'owner' | 'updateOutbox'>,
    private readonly transport: SyntheticTransport | WorkoutTransport,
    options: EngineOptions = {},
  ) {
    const { owner } = storage;
    if (!sameStorageOwner(owner, transport.owner)) {
      throw new Error('Transport must be bound to the outbox owner');
    }
    this.#now = options.now ?? Date.now;
    this.#random = options.random ?? Math.random;
    this.#leaseMs = options.leaseMs ?? 30_000;
    if (!Number.isSafeInteger(this.#leaseMs) || this.#leaseMs < 3 || this.#leaseMs > 2_147_483_647) {
      throw new Error('Invalid lease duration');
    }
  }

  /** Retire this instance before switching owners. Already submitted work cannot be recalled. */
  stop(): void { this.#stopped = true; }

  #canSend(): boolean {
    return !this.#stopped && (!('sendWorkout' in this.transport) || this.transport.canSend());
  }

  #time(): number {
    const now = this.#now();
    if (!Number.isSafeInteger(now) || now < 0 || now === MAX_TIME) throw new Error('Invalid sync clock');
    return now;
  }

  #claim(): Promise<OutboxOperation | undefined> {
    return this.storage.updateOutbox((queue) => {
      const now = this.#time();
      if (!this.#canSend() || queue.some((op) => isLeased(op, now))) return { result: undefined };

      const changes = new Map<string, Patch>();
      const set = (op: OutboxOperation, delivery: OutboxDelivery) => changes.set(op.operationId, patch(op, now, delivery));
      const workoutEngine = 'sendWorkout' in this.transport;
      const matches = (op: OutboxOperation) => (op.kind === 'workout-finish') === workoutEngine;
      const recovered = queue.map((op) => {
        if (!matches(op) || op.delivery.state !== 'in_flight') return op;
        // Only the audited personal finish can safely overlap an earlier attempt:
        // PostgreSQL locks/deduplicates the same UUID even across connections.
        const delivery: OutboxDelivery = op.kind === 'workout-finish' && canReplayWorkout(op, this.storage.owner)
          ? { state: 'retry_wait', attempts: op.delivery.attempts, retryAt: now }
          : { state: 'unknown_outcome', attempts: op.delivery.attempts, reason: 'lease_expired' };
        set(op, delivery);
        return { ...op, delivery };
      });
      const slots = queueSlots(recovered);
      const gate = dependencyGates(slots);
      let claimed: OutboxOperation | undefined;
      for (const op of slots.ordered) {
        if (!matches(op)) continue;
        const { delivery } = op;
        const waitingOnDependency = delivery.state === 'blocked' && delivery.reason === 'dependency';
        const readyToRetry = delivery.state === 'retry_wait' && now >= delivery.retryAt;
        if (delivery.state !== 'pending' && !waitingOnDependency && !readyToRetry) continue;
        if (op.kind === 'workout-finish' && !canReplayWorkout(op, this.storage.owner)) {
          set(op, delivery.attempts === 0
            ? { state: 'blocked', attempts: 0, reason: 'retry_not_allowed' }
            : { state: 'unknown_outcome', attempts: delivery.attempts, reason: 'transport' });
          continue;
        }
        const readiness = gate(op);
        if (readiness === Gate.Blocked && delivery.state === 'pending') {
          set(op, { state: 'blocked', reason: 'dependency', attempts: delivery.attempts });
        } else if (readiness === Gate.Ready) {
          if (!claimed) {
            const lease = { state: 'in_flight', attempts: delivery.attempts + 1, leaseUntil: dueAt(now, this.#leaseMs) } as const;
            set(op, lease);
            claimed = { ...op, delivery: lease };
          } else if (waitingOnDependency) {
            set(op, { state: 'pending', attempts: delivery.attempts });
          }
        }
      }
      return { result: claimed, delivery: [...changes.values()] };
    });
  }

  // The attempt number is the durable generation for this operation. Both renewal
  // and finalization CAS the scope, operation, in_flight state, generation and expiry.
  #withLease(claim: OutboxOperation, update: (current: OutboxOperation, now: number) => OutboxDelivery) {
    return this.storage.updateOutbox((queue) => {
      const now = this.#time();
      const current = queue.find((op) => op.operationId === claim.operationId);
      if (this.#stopped || ('sendWorkout' in this.transport && !this.transport.isCurrent())
          || !current || !sameStorageOwner(current.owner, claim.owner)
          || current.delivery.attempts !== claim.delivery.attempts || !isLeased(current, now)) {
        return { result: false };
      }
      return { result: true, delivery: [patch(current, now, update(current, now))] };
    });
  }

  #classify(op: OutboxOperation, now: number, result: DeliveryResult): OutboxDelivery {
    const { attempts } = op.delivery;
    switch (result.kind) {
      case 'confirmed': return { state: 'acked', attempts, receipt: result.receipt };
      case 'workout_created': return { state: 'acked', attempts, receipt: result.receipt, evidence: 'workout_created' };
      case 'workout_exists': return { state: 'workout_exists', attempts, summary: result.summary };
      case 'access_denied':
      case 'subject_conflict':
      case 'calendar_conflict':
      case 'reference_or_access': return { state: 'blocked', attempts, reason: result.kind };
      case 'auth_required': return { state: 'needs_auth', attempts };
      case 'version_conflict': return { state: 'conflict', attempts, remote: { ...result.remote } };
      case 'business_error': return { state: 'blocked', attempts, reason: 'business' };
      case 'rejected': return { state: 'blocked', attempts, reason: 'rejected' };
      case 'temporary':
      case 'unknown': {
        const safe = op.kind === 'workout-finish' ? canReplayWorkout(op, this.storage.owner) : op.replay === 'safe';
        if (!safe) return result.kind === 'unknown'
          ? { state: 'unknown_outcome', attempts, reason: 'transport' }
          : { state: 'blocked', attempts, reason: 'retry_not_allowed' };
        const cap = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempts - 1));
        const random = this.#random();
        if (!Number.isFinite(random) || random < 0 || random > 1) throw new Error('Invalid jitter source');
        const backoff = Math.floor(cap * (0.5 + random * 0.5));
        const hint = result.retryAfterMs ?? 0;
        const retryAfter = Number.isSafeInteger(hint) && hint > 0 ? hint : 0;
        return { state: 'retry_wait', attempts, retryAt: dueAt(now, Math.max(backoff, retryAfter)) };
      }
    }
  }

  async #send(claim: OutboxOperation): Promise<DeliveryResult> {
    let heartbeat: Promise<void> | undefined;
    let failed: { error: unknown } | undefined;
    const timer = setInterval(() => {
      if (this.#stopped) { clearInterval(timer); return; }
      if (heartbeat) return;
      heartbeat = this.#withLease(claim, (_op, now) => ({
        state: 'in_flight', attempts: claim.delivery.attempts, leaseUntil: dueAt(now, this.#leaseMs),
      })).then((renewed) => { if (!renewed) clearInterval(timer); })
        .catch((error: unknown) => { failed = { error }; clearInterval(timer); })
        .finally(() => { heartbeat = undefined; });
    }, Math.floor(this.#leaseMs / 3));

    let result: DeliveryResult;
    try {
      if (claim.kind === 'workout-finish' && 'sendWorkout' in this.transport) {
        result = await this.transport.sendWorkout(claim);
      } else if (!claim.kind && 'send' in this.transport) {
        const { operationId, entityId, payload, base, replay } = claim;
        result = await this.transport.send({ operationId, entityId, payload, base, replay });
      } else {
        throw new Error('Incompatible transport');
      }
    } catch {
      result = { kind: 'unknown' };
    } finally {
      clearInterval(timer);
      await heartbeat;
    }
    if (failed) throw failed.error;
    return result;
  }

  /** Drain currently eligible work only. Returns the count of ACKs durably committed by this call. */
  async drain(): Promise<number> {
    let acked = 0;
    while (this.#canSend()) {
      const claim = await this.#claim();
      if (!claim || !this.#canSend()) break;
      if (!isLeased(claim, this.#time())) continue;
      const result = await this.#send(claim);
      if (this.#stopped) break;
      const committed = await this.#withLease(claim, (current, now) => this.#classify(current, now, result));
      if (!committed) break; // Lost lease or stopped: don't consume further work from this drain.
      if (result.kind === 'confirmed' || result.kind === 'workout_created') acked++;
    }
    return acked;
  }

  /** Call only after establishing a new session for the same owner. No unsafe replay. */
  resumeAuth(operationId: string): Promise<boolean> {
    return this.storage.updateOutbox((queue) => {
      const op = queue.find((row) => row.operationId === operationId);
      if (this.#stopped || op?.kind || op?.delivery.state !== 'needs_auth' || op.replay !== 'safe') return { result: false };
      return { result: true, delivery: [patch(op, this.#time(), { state: 'pending', attempts: op.delivery.attempts })] };
    });
  }

  resumeWorkoutAuth(): Promise<void> {
    return this.storage.updateOutbox((queue) => {
      if (!this.#canSend() || !('sendWorkout' in this.transport)) return { result: undefined };
      const now = this.#time();
      return { result: undefined, delivery: queue.flatMap((op) => op.kind === 'workout-finish'
        && op.delivery.state === 'needs_auth' && canReplayWorkout(op, this.storage.owner)
        ? [patch(op, now, { state: 'pending', attempts: op.delivery.attempts })] : []) };
    });
  }

  resolveConflict(operationId: string, resolution: ConflictResolution): Promise<void> {
    const choice = { ...resolution };
    return this.storage.updateOutbox((queue) => {
      const slots = queueSlots(queue).ordered;
      const index = slots.findIndex((op) => op.operationId === operationId);
      const op = slots[index];
      if (this.#stopped || op?.kind || op?.delivery.state !== 'conflict' || op.delivery.remote.revision !== choice.reviewedRevision) {
        throw new Error('The reviewed conflict is not current');
      }
      const now = this.#time();
      const { remote, attempts } = op.delivery;
      const writes: LocalWrite[] = [];
      const label = choice.kind === 'accept_remote' ? remote.label
        : choice.kind === 'merge' ? choice.label : op.payload.label;
      if (choice.kind !== 'accept_remote') {
        writes.push({ kind: 'append-outbox', operation: {
          operationId: choice.operationId, entityId: op.entityId, payload: { label }, base: remote,
          dependencies: op.dependencies, replay: op.replay, createdAt: now, updatedAt: now,
        } });
      }
      // Later local edits still own the local projection. Never replace them with an older snapshot.
      if (!slots.slice(index + 1).some((row) => row.entityId === op.entityId)) {
        writes.push({ kind: 'put-record', record: { entityId: op.entityId, label, updatedAt: now } });
      }
      return { result: undefined, writes, delivery: [patch(op, now, { state: 'cancelled', attempts, remote,
        ...(choice.kind !== 'accept_remote' && { replacementId: choice.operationId }),
      })] };
    });
  }
}
