import type { LocalAccess } from '../session';
import { uuidPattern } from '../../domain/identity';
import { programScope, type ProgramReadStore, type ProgramScope, type ProgramsSource } from './models';

export type RefreshResult = 'saved' | 'unavailable' | 'retired' | 'refresh-error' | 'storage-error';
type Permit = { current(): boolean; source: ProgramsSource };

/** Read-only application API. It has no dependency on the workout database or drain. */
export class ProgramQueries {
  constructor(readonly access: LocalAccess, private readonly store: ProgramReadStore,
    private readonly authorize: () => Permit | undefined, private readonly now: () => number = Date.now,
    private readonly scope: ProgramScope = programScope) {}

  list = () => this.store.list();
  getDownload = (id: string) => this.store.getDownload(id);
  subscribe = (changed: () => void) => this.store.subscribe(changed);
  removeDownload = (id: string) => this.store.removeDownload(id);

  async refreshCatalog(): Promise<RefreshResult> {
    return this.refresh('catalog');
  }

  async download(id: string): Promise<RefreshResult> {
    return uuidPattern.test(id) ? this.store.withProgramNetwork(id, () => this.refresh(`program:${id}`, id)) : 'unavailable';
  }

  /** Read server detail without implicitly saving a download. */
  async preview(id: string) {
    if (!uuidPattern.test(id)) return { kind: 'unavailable' } as const;
    const permit = this.authorize();
    if (!permit) throw new Error('local-access-closed');
    const check = async () => {
      // Verify the durable selection too, not just the in-memory permit.
      await this.store.list();
      if (!permit.current() || !this.access.isCurrent()) throw new Error('local-access-closed');
    };
    await check();
    const result = await (permit.source.loadPreview ? permit.source.loadPreview(id) : permit.source.loadDownload(id));
    await check();
    return result;
  }

  private async refresh(target: 'catalog' | `program:${string}`, id?: string): Promise<RefreshResult> {
    const permit = this.authorize();
    if (!permit) return 'retired';
    const current = () => this.access.isCurrent() && permit.current();
    let ticket;
    try { ticket = await this.store.begin(target, current); }
    catch { return current() ? 'storage-error' : 'retired'; }
    if (!ticket || !current()) return 'retired';
    let change;
    try {
      if (!id) {
        const verified = await permit.source.loadCatalogVerification?.();
        const entries = verified?.entries ?? await permit.source.loadCatalog();
        change = { kind: 'catalog', snapshot: { scope: this.scope, entries, checkedAt: this.now() },
          admissionDenied: verified?.admissionDenied } as const;
      } else {
        const result = await permit.source.loadDownload(id);
        const at = this.now();
        const admission = result.admission;
        change = result.kind === 'available'
          ? { kind: 'download', value: { ...result.tree, downloadedAt: at, checkedAt: at,
            ...(result.programUpdatedAt && { programUpdatedAt: result.programUpdatedAt }),
            ...(admission && { snapshotId: admission.snapshotId }) }, admission, admissionDenied: result.admissionDenied } as const
          : result;
      }
    } catch { return current() ? 'refresh-error' : 'retired'; }
    if (!current()) return 'retired';
    try {
      if (!await this.store.commit(ticket, change, current)) return 'retired';
      return change.kind === 'unavailable' ? 'unavailable' : 'saved';
    } catch { return current() ? 'storage-error' : 'retired'; }
  }
}

export function isCatalogStale(checkedAt: number, now = Date.now()): boolean {
  return now < checkedAt || now - checkedAt >= 24 * 60 * 60 * 1000;
}
