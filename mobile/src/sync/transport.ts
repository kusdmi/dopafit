import type { WorkoutReceipt } from '../domain/personal-workout';
import type { NewOutboxOperation, RevisionSnapshot, StorageOwner, WorkoutOperation } from '../data/local-storage';

export type SyntheticRequest = Pick<NewOutboxOperation, 'operationId' | 'entityId' | 'payload' | 'base'>
  & { readonly replay: 'safe' | 'never' };

export type TransportResult =
  | { readonly kind: 'confirmed'; readonly receipt: RevisionSnapshot }
  // Only use 'temporary' when the transport can exclude a commit. Timeouts are unknown.
  | { readonly kind: 'temporary' | 'unknown'; readonly retryAfterMs?: number }
  | { readonly kind: 'auth_required' | 'business_error' | 'rejected' }
  | { readonly kind: 'version_conflict'; readonly remote: RevisionSnapshot };

/** Bound to one owner. Resolution of send means the transport attempt itself has ended.
 * An unknown result may still mean remote work committed (or will commit); 'safe'
 * requests require deduplication of that work, not just identical parameters.
 */
export interface SyntheticTransport {
  readonly owner: StorageOwner;
  send(request: SyntheticRequest): Promise<TransportResult>;
}

export type WorkoutTransportResult = Exclude<TransportResult, { kind: 'confirmed' | 'version_conflict' }>
  | { readonly kind: 'workout_created'; readonly receipt: WorkoutReceipt }
  | { readonly kind: 'workout_exists'; readonly summary: WorkoutReceipt }
  | { readonly kind: 'access_denied' | 'reference_or_access' | 'subject_conflict' | 'calendar_conflict' };

export interface WorkoutTransport {
  readonly owner: StorageOwner;
  /** Checked at claim, before I/O and when resuming needs_auth. */
  canSend(): boolean;
  /** A definitive 401 may still be stored by its own generation, but not by a retired sender. */
  isCurrent(): boolean;
  sendWorkout(request: WorkoutOperation): Promise<WorkoutTransportResult>;
}
