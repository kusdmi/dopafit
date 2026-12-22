export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface StorageOwner {
  /** Canonical API environment identifier, supplied by the caller. */
  readonly apiEnvironment: string;
  readonly userId: string;
}

export function sameStorageOwner(a: StorageOwner, b: StorageOwner): boolean {
  return a.apiEnvironment === b.apiEnvironment && a.userId === b.userId;
}
