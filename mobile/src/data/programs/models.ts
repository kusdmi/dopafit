import type { OfflineAdmission } from '../../domain/offline-workout';
import type { ProgramDay, ProgramKind } from '../../domain/program';

export const programScope = 'personal:standard=false' as const;
export const receivedScope = 'received:standard=false' as const;
export type ProgramScope = typeof programScope | typeof receivedScope;

export interface ProgramCard {
  readonly id: string;
  readonly name: string;
  readonly kind: ProgramKind;
  readonly dayCount: number;
  readonly exerciseCount: number;
  /** Missing only in older persisted read models or synthetic fixtures. */
  readonly updatedAt?: string;
}

export interface ProgramTree {
  readonly id: string;
  readonly name: string;
  readonly kind: ProgramKind;
  readonly days: readonly ProgramDay[];
  readonly sourceAuthorName?: string;
}

export type Availability = 'available' | 'unavailable';
export interface ProgramDownload extends ProgramTree {
  readonly snapshotId?: string;
  readonly programUpdatedAt?: string;
  readonly downloadedAt: number;
  readonly checkedAt: number;
}

export interface ProgramCatalog {
  readonly scope: ProgramScope;
  readonly checkedAt: number;
  readonly entries: readonly ProgramCard[];
}

export type CatalogView = ProgramCatalog & {
  readonly downloads: Readonly<Record<string, Availability>>;
};

export type DownloadResult = { kind: 'available'; tree: ProgramTree; programUpdatedAt?: string } | { kind: 'unavailable' };
export type DownloadWithAdmission = DownloadResult & { admission?: OfflineAdmission; admissionDenied?: true };
export type Target = 'catalog' | `program:${string}`;
export type RefreshTicket = { readonly target: Target; readonly number: number; readonly catalogVersion: number };

export type ProgramCacheChange =
  | { kind: 'catalog'; snapshot: ProgramCatalog; admissionDenied?: readonly string[] }
  | { kind: 'download'; value: ProgramDownload; admission?: OfflineAdmission; admissionDenied?: true }
  | { kind: 'unavailable' };

export interface ProgramsSource {
  loadCatalog(): Promise<readonly ProgramCard[]>;
  loadPreview?(id: string): Promise<DownloadResult>;
  loadCatalogVerification?(): Promise<{ entries: readonly ProgramCard[]; admissionDenied: readonly string[] }>;
  loadDownload(id: string): Promise<DownloadWithAdmission>;
}

export interface PilotProgramStore extends ProgramReadStore {
  /** Serialize with program cache/selection writers, not a transaction across two DBs. */
  withPilotSelection<T>(work: () => Promise<T>): Promise<T>;
  checkSelection(): Promise<void>;
  inspectAdmission(id: string, now: () => number): Promise<{
    download?: ProgramDownload; proof?: OfflineAdmission; problem?: string;
  }>;
}

export interface ProgramReadStore {
  withProgramNetwork<T>(id: string, work: () => Promise<T>): Promise<T>;
  invalidateAdmission(id: string, current: () => boolean, problem?: 'server-denied' | 'program-changed'): Promise<void>;
  removeConfirmedProgram(id: string, current: () => boolean): Promise<void>;
  list(): Promise<CatalogView | undefined>;
  getDownload(id: string): Promise<ProgramDownload | undefined>;
  begin(target: Target, current: () => boolean): Promise<RefreshTicket | undefined>;
  commit(ticket: RefreshTicket, change: ProgramCacheChange, current: () => boolean): Promise<boolean>;
  removeDownload(id: string): Promise<void>;
  subscribe(changed: () => void): () => void;
}
