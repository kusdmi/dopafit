import { sameStorageOwner, uuidPattern, type StorageOwner } from '../../domain/identity';
import { admissionProblem, personalAdmissionSource, receivedAdmissionSource, type OfflineAdmission } from '../../domain/offline-workout';
import { programScope, receivedScope, type Availability, type CatalogView, type ProgramCatalog, type ProgramDownload,
  type PilotProgramStore, type ProgramScope, type RefreshTicket, type Target } from '../../data/programs/models';
import type { LocalAccess } from '../../data/session';
import type { NotificationReadQueue } from '../../data/home-dashboard';
import type { SessionStorage, StoredSelection } from '../../data/session-storage';
import type { ReadDatabase, ReadEvent, ReadEvents, SelectionFence } from './database';

const selectionKey = 'selection';
const keyFor = (owner: StorageOwner, kind: string, id = '', scope: ProgramScope = programScope) =>
  JSON.stringify([kind, owner.apiEnvironment, owner.userId, scope, id]);
type Selection = { readonly generation: number; readonly owner?: StoredSelection };
type SavedCatalog = { readonly version: number; readonly value: ProgramCatalog };
type DownloadIndex = Record<string, Availability>;
type AdmissionRow = OfflineAdmission | { readonly problem: string };
type Coordinate = <T>(work: () => Promise<T>) => Promise<T>;

function selection(raw: unknown): Selection {
  if (raw === undefined) return { generation: 0 };
  const row = raw as Selection;
  if (!Number.isSafeInteger(row?.generation) || row.generation < 1) throw new Error('Invalid read selection');
  return row;
}

function increment(raw: unknown): number {
  const value = raw === undefined ? 0 : raw;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= Number.MAX_SAFE_INTEGER) {
    throw new Error('Invalid read counter');
  }
  return value + 1;
}

/** Optional history hint, not a program access grant. Only consult the same
 * owner's selected pilot catalog and return IDs, not names or trees. */
export function readSelectedCatalogIds(db: ReadDatabase, access: LocalAccess, isRevoked?: SelectionFence['isRevoked']) {
  return db.run([selectionKey, keyFor(access.owner, 'catalog')], 'readonly', ([active, catalog]) => {
    const selected = selection(active);
    const entries = access.isCurrent() && selected.owner && sameStorageOwner(selected.owner, access.owner)
      && !isRevoked?.(selected.generation) ? (catalog as SavedCatalog | undefined)?.value.entries : undefined;
    return { result: new Set(entries?.map((entry) => entry.id)) };
  });
}

/** Separate pilot session namespace: neither its marker nor its vault can select
 * or mutate the workout diagnostic's account. IDB/SQLite is the authority;
 * cross-tab notifications only invalidate views, never adopt a different owner. */
export function createProgramStorage(db: ReadDatabase, events: ReadEvents, vault?: SessionStorage['vault'],
  fence?: SelectionFence, coordinate?: Coordinate, coordinateNetwork?: <T>(id: string, work: () => Promise<T>) => Promise<T>) {
  const write: typeof db.run = (keys, mode, plan, beforeCommit) => {
    const work = () => db.run(keys, mode, plan, beforeCommit);
    return coordinate ? coordinate(work) : work();
  };
  let selected: Selection = { generation: 0 };
  let newest = 0;
  let closed = false;
  const retired = new Set<() => void>();
  const changed = new Set<() => void>();
  const receive = (event: ReadEvent) => {
    if ('selection' in event) {
      if (event.selection <= newest) return;
      newest = event.selection;
      if (selected.generation < newest) for (const notify of retired) notify();
    } else for (const notify of changed) notify();
  };
  const unsubscribe = events.subscribe(receive);
  const unsubscribeFence = fence?.subscribe((generation) => {
    if (selected.owner && selected.generation === generation) for (const notify of retired) notify();
  });
  const publish = (event: ReadEvent) => {
    if (closed) return;
    receive(event);
    events.send(event);
  };
  const matches = (owner: StorageOwner) => {
    try {
      return selected.generation >= newest && !!selected.owner && !fence?.isRevoked(selected.generation)
        && sameStorageOwner(selected.owner, owner);
    } catch { return false; }
  };

  const sessionStorage: SessionStorage = {
    vault,
    async readSelection() {
      selected = await db.run([selectionKey], 'readonly', ([row]) => ({ result: selection(row) }));
      newest = Math.max(newest, selected.generation);
      return selected.generation === newest && !fence?.isRevoked(selected.generation) ? selected.owner : undefined;
    },
    fenceSelectionClear() {
      if (selected.owner) fence?.revoke(selected.generation);
    },
    async writeSelection(owner, isCurrent) {
      const check = () => { if (isCurrent && !isCurrent()) throw new Error('Sign-in retired'); };
      const expected = selected.generation;
      const next = await write([selectionKey], 'readwrite', ([row]) => {
        check();
        const previous = selection(row);
        if (owner && expected !== previous.generation) throw new Error('Sign-in selection superseded');
        let generation = increment(previous.generation);
        // An old tombstone can survive if traffic stopped before the clear or IDB was evicted.
        while (owner && fence?.isRevoked(generation)) generation = increment(generation);
        const result: Selection = { generation, ...(owner && { owner }) };
        return { result, changes: [[selectionKey, result]] };
      }, check);
      selected = next;
      publish({ selection: selected.generation });
      // Retain the synchronous fence if the transaction did not commit.
      if (!owner && next.generation > expected) {
        try { fence?.release(expected); } catch { /* The old generation is already closed. */ }
      }
    },
    matches,
    subscribe(notify) { retired.add(notify); return () => { retired.delete(notify); }; },
  };

  function bind(access: LocalAccess, scope: ProgramScope = programScope): PilotProgramStore & NotificationReadQueue {
    const owner = access.owner;
    const generation = selected.generation;
    if (!matches(owner) || !access.isCurrent()) throw new Error('Local program access closed');
    const key = (kind: string, id = '') => keyFor(owner, kind, id, scope);
    const catalogKey = key('catalog');
    const indexKey = key('downloads');
    const marksKey = key('notification-marks');
    const isSelected = (raw: unknown) => {
      const row = selection(raw);
      return access.isCurrent() && row.generation === generation && !!row.owner && !fence?.isRevoked(generation)
        && sameStorageOwner(row.owner, owner);
    };
    const requireSelected = (raw: unknown) => {
      if (!isSelected(raw)) throw new Error('Local program access closed');
    };
    const assertCurrent = (current: () => boolean) => () => {
      if (!current() || !access.isCurrent() || !matches(owner)) throw new Error('Local program access closed');
    };
    const ticketKey = (target: Target) => key('ticket', target);
    const programId = (target: Target) => target === 'catalog' ? undefined : target.slice('program:'.length);
    const member = (raw: unknown, id: string) => (raw as SavedCatalog | undefined)?.value.entries.some((p) => p.id === id) === true;

    return {
      withPilotSelection: (work) => {
        if (!coordinate) return Promise.reject(new Error('coordination-unavailable'));
        return coordinate(work);
      },
      async checkSelection() {
        const active = await db.run([selectionKey], 'readonly', ([row]) => ({ result: row }));
        // Retire the stale tab even if its selection notification was delayed.
        // Do not touch the new scope when an older async read completes.
        const durable = selection(active);
        if (durable.generation > generation && selected.generation === generation) receive({ selection: durable.generation });
        requireSelected(active);
      },
      notificationMarks: () => db.run([selectionKey, marksKey], 'readonly', ([active, marks]) => {
        requireSelected(active);
        return { result: (marks as string[] | undefined) ?? [] };
      }),
      changeNotificationMarks: (ids, pending) => write([selectionKey, marksKey], 'readwrite', ([active, raw]) => {
        requireSelected(active);
        const marks = new Set((raw as string[] | undefined) ?? []);
        for (const id of ids) {
          if (!uuidPattern.test(id)) continue;
          if (pending) marks.add(id);
          else marks.delete(id);
        }
        const result = Array.from(marks);
        return { result, changes: [[marksKey, result.length ? result : undefined]] };
      }, assertCurrent(access.isCurrent)),
      withProgramNetwork: (id, work) => coordinateNetwork ? coordinateNetwork(id, work) : work(),
      async invalidateAdmission(id, current, problem = 'program-changed') {
        if (!coordinateNetwork || !uuidPattern.test(id)) throw new Error('coordination-unavailable');
        const ticket = ticketKey(`program:${id}`);
        await write([selectionKey, ticket], 'readwrite', ([active, counter]) => {
          requireSelected(active);
          return { result: undefined, changes: [[ticket, increment(counter)], [key('admission', id), { problem }]] };
        }, assertCurrent(current));
        publish({ changed: true });
      },
      inspectAdmission(id, now) {
        const admissionKey = key('admission', id);
        return db.run<Awaited<ReturnType<PilotProgramStore['inspectAdmission']>>>(
          [selectionKey, catalogKey, indexKey, key('tree', id), admissionKey], 'readwrite',
          ([active, catalog, index, tree, admission]) => {
            requireSelected(active);
            const download = uuidPattern.test(id) && member(catalog, id) && (index as DownloadIndex | undefined)?.[id] === 'available'
              ? tree as ProgramDownload | undefined : undefined;
            if (!download) return { result: { problem: 'download-unavailable' } };
            const row = admission as AdmissionRow | undefined;
            if (row && 'problem' in row) return { result: { download, problem: row.problem } };
            const at = now();
            const entry = (catalog as SavedCatalog).value.entries.find((p) => p.id === id);
            const source = scope === receivedScope ? receivedAdmissionSource : personalAdmissionSource;
            const newer = row && entry?.updatedAt && Date.parse(entry.updatedAt) > Date.parse(row.programUpdatedAt);
            const wrongVersion = scope === receivedScope && row && download.programUpdatedAt !== row.programUpdatedAt;
            const problem = row && row.source !== source ? 'no-admission'
              : newer || wrongVersion ? 'program-changed' : admissionProblem(row, owner, id, download.snapshotId, at);
            if (problem || !row) return { result: { download, problem }, ...(row && { changes: [[admissionKey, { problem }]] }) };
            const proof = { ...row, observedAt: at };
            return { result: { download, proof }, changes: [[admissionKey, proof]] };
          }, assertCurrent(access.isCurrent));
      },
      list: () => db.run<CatalogView | undefined>([selectionKey, catalogKey, indexKey], 'readonly', ([active, catalog, index]) => {
        requireSelected(active);
        const saved = catalog as SavedCatalog | undefined;
        return { result: saved && { ...saved.value, downloads: (index as DownloadIndex | undefined) ?? {} } };
      }),
      getDownload: (id) => db.run<ProgramDownload | undefined>([selectionKey, catalogKey, indexKey, key('tree', id)], 'readonly',
        ([active, catalog, index, value]) => {
          requireSelected(active);
          return { result: uuidPattern.test(id) && member(catalog, id) && (index as DownloadIndex | undefined)?.[id] === 'available'
            ? value as ProgramDownload : undefined };
        }),
      begin(target, current) {
        const ticket = ticketKey(target);
        return write<RefreshTicket | undefined>([selectionKey, catalogKey, ticket], 'readwrite', ([active, catalog, counter]) => {
          const id = programId(target);
          if (!isSelected(active) || !current() || (id && (!uuidPattern.test(id) || !member(catalog, id)))) return { result: undefined };
          const number = increment(counter);
          return { result: { target, number, catalogVersion: (catalog as SavedCatalog | undefined)?.version ?? 0 },
            // A ticket is not evidence about access. Preserve the last grant on
            // timeout/401, bounded by its original expiry and offline checks.
            changes: [[ticket, number]] };
        }, assertCurrent(current));
      },
      async commit(ticket, change, current) {
        const accepted = await write<boolean>([selectionKey, catalogKey, indexKey, ticketKey(ticket.target)], 'readwrite',
          ([active, catalog, index, counter]) => {
            if (!isSelected(active) || !current() || counter !== ticket.number) return { result: false };
            const prior = (index as DownloadIndex | undefined) ?? {};
            if (ticket.target === 'catalog') {
              if (change.kind !== 'catalog' || change.snapshot.scope !== scope) return { result: false };
              const saved: SavedCatalog = { version: ticket.number, value: change.snapshot };
              const ids = new Set(change.snapshot.entries.map((p) => p.id));
              const next = Object.fromEntries(Object.entries(prior).map(([id, state]) => [id, ids.has(id) ? state : 'unavailable']));
              const denied = new Set([...(change.admissionDenied ?? []), ...Object.keys(prior).filter((id) => !ids.has(id))]);
              return { result: true, changes: [[catalogKey, saved], [indexKey, next],
                ...[...denied].map((id) => [key('admission', id), { problem: 'server-denied' }] as const)] };
            }
            const id = programId(ticket.target)!;
            if (change.kind === 'catalog' || (change.kind === 'download' && change.value.id !== id)) return { result: false };
            const admission = key('admission', id);
            // Keep the saved tree itself, but hide it after a definitive access
            // denial. An unrelated catalog refresh cannot supersede this ticket.
            if (change.kind === 'unavailable') return { result: true, changes: [
              [indexKey, { ...prior, [id]: 'unavailable' }], [admission, { problem: 'server-denied' }]] };
            if (!member(catalog, id) || (catalog as SavedCatalog).version !== ticket.catalogVersion) {
              // Do not publish a tree against a different catalog. A verified
              // negative grant still retires the old proof for this exact program.
              return change.admissionDenied ? { result: true, changes: [[admission, { problem: 'server-denied' }]] }
                : { result: false };
            }
            return { result: true, changes: [[indexKey, { ...prior, [id]: 'available' }], [key('tree', id), change.value],
              [admission, change.admissionDenied ? { problem: 'server-denied' } : change.admission]] };
          }, assertCurrent(current));
        if (accepted) publish({ changed: true });
        return accepted;
      },
      async removeConfirmedProgram(id, current) {
        if (!coordinateNetwork || !uuidPattern.test(id)) throw new Error('coordination-unavailable');
        const programTicket = ticketKey(`program:${id}`);
        const catalogTicket = ticketKey('catalog');
        await write([selectionKey, catalogKey, indexKey, programTicket, catalogTicket], 'readwrite',
          ([active, raw, index, programCounter, catalogCounter]) => {
            requireSelected(active);
            const next = { ...index as DownloadIndex | undefined };
            delete next[id];
            const catalog = raw as SavedCatalog | undefined;
            const version = increment(catalogCounter);
            // Retire both stale catalog responses and program downloads. No workout DB writes.
            return { result: undefined, changes: [[indexKey, next], [key('tree', id), undefined],
              [key('admission', id), { problem: 'server-denied' }], [programTicket, increment(programCounter)],
              [catalogTicket, version], ...(catalog ? [[catalogKey, {
                version, value: { ...catalog.value, entries: catalog.value.entries.filter((entry) => entry.id !== id) },
              }] as const] : [])] };
          }, assertCurrent(current));
        publish({ changed: true });
      },
      async removeDownload(id) {
        if (!uuidPattern.test(id)) throw new Error('Invalid program id');
        const ticket = ticketKey(`program:${id}`);
        await write([selectionKey, indexKey, ticket], 'readwrite', ([active, index, counter]) => {
          requireSelected(active);
          const next = { ...index as DownloadIndex | undefined };
          delete next[id];
          return { result: undefined, changes: [[indexKey, next], [key('tree', id), undefined], [key('admission', id), undefined], [ticket, increment(counter)]] };
        });
        publish({ changed: true });
      },
      subscribe(notify) { changed.add(notify); return () => { changed.delete(notify); }; },
    };
  }

  return { sessionStorage, bind, async close() {
    if (closed) return;
    closed = true;
    unsubscribeFence?.(); unsubscribe(); events.close(); await db.close();
  } };
}
