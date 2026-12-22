export const readDbName = 'dopafit-read-models';
export const readDbVersion = 1;
export const revokedSelectionPrefix = `${readDbName}:revoked:`;

export type Plan<T> = { result: T; changes?: readonly (readonly [key: string, value: unknown])[] };

/** The planner is synchronous; undefined values delete entries. No transport inside a transaction. */
export interface ReadDatabase {
  run<T>(keys: readonly string[], mode: 'readonly' | 'readwrite', plan: (rows: readonly unknown[]) => Plan<T>,
    beforeCommit?: () => void): Promise<T>;
  close(): Promise<void>;
}

export interface SelectionFence {
  isRevoked(generation: number): boolean;
  revoke(generation: number): void;
  release(generation: number): void;
  subscribe(revoked: (generation: number) => void): () => void;
}

export type ReadEvent = { selection: number } | { changed: true };
export interface ReadEvents {
  send(event: ReadEvent): void;
  subscribe(listener: (event: ReadEvent) => void): () => void;
  close(): void;
}
