import type { StorageOwner } from './local-storage';

export interface StoredRefresh {
  readonly owner: StorageOwner;
  readonly refresh: string;
}

/** A negative offline guard from the last verified /users/me; not proof of completion. */
export type StoredSelection = StorageOwner & { readonly onboardingPending?: true };

/** The selection is NOT proof of identity. Only vault may store credentials. */
export interface SessionStorage {
  readSelection(): Promise<unknown>;
  writeSelection(owner?: StoredSelection, isCurrent?: () => boolean): Promise<void>;
  /** Optional synchronous fence before a clear that might be interrupted by a Web reload. */
  fenceSelectionClear?(): void;
  vault?: {
    read(): Promise<unknown>;
    write(record?: StoredRefresh): Promise<void>;
  };
  /** Web: retire rather than adopt a selection changed by another document. */
  subscribe?(retire: () => void): () => void;
  matches?(owner: StorageOwner): boolean;
}
