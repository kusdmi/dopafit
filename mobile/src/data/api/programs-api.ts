import { uuidPattern } from '../../domain/identity';
import { fromTree } from '../../domain/program-editor';
import { EditorError } from '../programs/editor';
import { offlineStartTTL, personalAdmissionSource, receivedAdmissionSource, type OfflineAdmission } from '../../domain/offline-workout';
import { validSlotVariants, type ProgramDay, type ProgramKind, type ProgramSlot, type ProgramVariant } from '../../domain/program';
import type { DownloadResult, DownloadWithAdmission, ProgramCard, ProgramsSource, ProgramTree } from '../programs/models';
import type { ServerAuthorization } from '../session';
import type { Program, ProgramList, SubscriptionStatus } from './types';

type Clock = { randomUUID(): string; now(): number };
const kinds = new Set<ProgramKind>(['strength', 'functional', 'cardio', 'plyometric', 'custom']);
const malformed = (): never => { throw new Error('Invalid program read response'); };
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v)
  ? v as Record<string, unknown> : malformed();
const array = (v: unknown): unknown[] => Array.isArray(v) ? v : malformed();
const string = (v: unknown): string => typeof v === 'string' ? v : malformed();
const id = (v: unknown): string => typeof v === 'string' && uuidPattern.test(v) ? v : malformed();
const int = (v: unknown, min = 0): number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min ? v : malformed();
const flag = (v: unknown) => typeof v === 'boolean' ? v : malformed();
const timestamp = (v: unknown) => { if (!Number.isFinite(Date.parse(string(v)))) malformed(); };
const kind = (v: unknown): ProgramKind => kinds.has(v as ProgramKind) ? v as ProgramKind : malformed();

function unique<T>(rows: T[], key: (row: T) => string | number): T[] {
  if (new Set(rows.map(key)).size !== rows.length) malformed();
  return rows;
}

function classify(list: unknown, status: unknown): ProgramCard[] {
  const entries = unique(array(list).map((entry) => {
    const p = object(entry);
    timestamp(p.updated_at);
    return {
      card: { id: id(p.id), name: string(p.name), kind: kind(p.kind), updatedAt: string(p.updated_at),
        dayCount: int(p.day_count), exerciseCount: int(p.exercise_count) },
      standard: flag(p.is_standard), received: p.is_received === undefined ? undefined : flag(p.is_received),
      forClient: p.for_client_id == null ? p.for_client_id : id(p.for_client_id),
    };
  }), ({ card }) => card.id);
  // Optional in the public subscription DTO. A response without it cannot confirm personal ownership.
  const subscription = object(status);
  flag(subscription.is_active);
  const entitlements = object(subscription.entitlements);
  timestamp(entitlements.server_time);
  flag(entitlements.is_active);
  const resources = unique(array(entitlements.programs).map((entry) => {
    const p = object(entry);
    return { id: id(p.id), client: p.client_id === null ? null : id(p.client_id) };
  }), (p) => p.id);
  const personal = new Set(resources.filter((r) => r.client === null).map((r) => r.id));
  return entries.filter((p) => !p.standard && p.received === false && p.forClient === null && personal.has(p.card.id))
    .map((p) => p.card);
}

function tree(body: unknown, expected: string, scope: 'personal' | 'received' | 'standard' = 'personal'): DownloadResult {
  const received = scope === 'received';
  const p = object(body);
  if (id(p.id) !== expected) malformed();
  timestamp(p.updated_at);
  const standard = flag(p.is_standard);
  if (standard !== (scope === 'standard') || (standard ? p.is_received === true
    : p.is_received === undefined || flag(p.is_received) !== received)) return { kind: 'unavailable' };
  const seen = new Set<string>();
  const node = (v: unknown): string => {
    const key = id(v);
    if (seen.has(key)) malformed();
    seen.add(key);
    return key;
  };
  const position = (a: { position: number; id: string }, b: { position: number; id: string }) =>
    a.position - b.position || a.id.localeCompare(b.id);
  const days = array(p.days).map((rawDay): ProgramDay => {
    const d = object(rawDay);
    const slots = array(d.slots).map((rawSlot): ProgramSlot => {
      const s = object(rawSlot);
      if (s.kind !== 'exercise' && s.kind !== 'drop_set') return malformed();
      const variants = array(s.exercises).map((rawVariant): ProgramVariant => {
        const v = object(rawVariant);
        return { id: node(v.id), exerciseId: v.exercise_id === null ? null : id(v.exercise_id), name: string(v.name),
          order: int(v.variant_order), sets: int(v.sets, 1), reps: int(v.reps, 1) };
      }).sort((a, b) => a.order - b.order);
      if (!validSlotVariants(s.kind, variants)) malformed();
      return { id: node(s.id), position: int(s.position), kind: s.kind, variants };
    }).sort(position);
    return { id: node(d.id), name: string(d.name), position: int(d.position), slots };
  }).sort(position);
  const sourceAuthorName = received && p.source_author_name !== null ? string(p.source_author_name).trim() : undefined;
  const value: ProgramTree = { id: expected, name: string(p.name), kind: kind(p.kind), days,
    ...(sourceAuthorName && { sourceAuthorName }) };
  return { kind: 'available', tree: value };
}

export function editorSnapshot(body: unknown, programId: string) {
  const result = tree(body, programId);
  if (result.kind !== 'available') throw new EditorError('denied');
  const updatedAt = string(object(body).updated_at);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(updatedAt)) malformed();
  return { program: fromTree(result.tree), updatedAt };
}

export function standardTree(body: unknown, programId: string) {
  const result = tree(body, programId, 'standard');
  if (result.kind !== 'available') throw new EditorError('denied');
  return fromTree(result.tree);
}

export function clientProgramTree(body: unknown, programId: string, clientId: string) {
  const parsed = tree(body, programId);
  if (parsed.kind !== 'available' || object(body).for_client_id !== clientId) return undefined;
  return parsed.tree;
}

export function standardCards(body: unknown): ProgramCard[] {
  return unique(array(body).map((raw) => {
    const p = object(raw);
    if (p.is_standard !== true || p.is_received === true || p.for_client_id != null) return malformed();
    return { id: id(p.id), name: string(p.name), kind: kind(p.kind), dayCount: int(p.day_count), exerciseCount: int(p.exercise_count) };
  }), (p) => p.id);
}

function catalogFailure(...statuses: number[]) {
  if (statuses.includes(401)) return new EditorError('session');
  if (statuses.includes(403) || statuses.includes(404)) return new EditorError('denied');
  return new EditorError('request');
}

/** Positive current eligibility only. Do not use the server's historical
 * subscription-end bypass for a newly started workout. */
function grantWindow(status: unknown, programId: string): { rule: OfflineAdmission['rule']; duration: number; serverTime: string } | undefined {
  const subscription = object(status);
  const e = object(subscription.entitlements);
  const serverTime = string(e.server_time);
  timestamp(serverTime);
  const active = flag(e.is_active);
  if (flag(subscription.is_active) !== active) malformed();
  const resources = unique(array(e.programs).map((entry) => {
    const r = object(entry);
    return { id: id(r.id), clientId: r.client_id === null ? null : id(r.client_id), compatible: flag(r.compatible) };
  }), (r) => r.id).filter((r) => r.clientId === null);
  const target = resources.find((r) => r.id === programId);
  if (!target) return;
  if (active) {
    if (e.ends_at !== null) timestamp(e.ends_at);
    const duration = e.ends_at === null ? offlineStartTTL : Math.min(offlineStartTTL, Date.parse(string(e.ends_at)) - Date.parse(serverTime));
    if (duration > 0) return { rule: 'active_subscription', serverTime, duration };
    return;
  }
  const selection = object(e.selection);
  const pending = flag(selection.required) && (resources.length > int(object(e.limits).own_programs, 1)
    || resources.some((r) => !r.compatible));
  const selected = array(selection.program_ids).map(id);
  if (target.compatible && !pending && selected.includes(programId)) return { rule: 'free_selection', serverTime, duration: offlineStartTTL };
}

/** Catalog membership and preview are read access only. The opt-in detail
 * response explicitly authorizes the exact, independently owned copy. */
export class ReceivedProgramsApi implements ProgramsSource {
  constructor(private readonly auth: ServerAuthorization, private readonly clock: Clock) {}

  private async catalog() {
    const { status, data } = await this.auth.request<ProgramList>('/api/v1/programs?standard=false');
    if (status !== 200) throw catalogFailure(status);
    return unique(array(data).flatMap((raw): ProgramCard[] => {
      const p = object(raw);
      if (p.is_standard !== false || p.is_received !== true || p.for_client_id !== null) return [];
      timestamp(p.updated_at);
      return [{ id: id(p.id), name: string(p.name), kind: kind(p.kind), updatedAt: string(p.updated_at),
        dayCount: int(p.day_count), exerciseCount: int(p.exercise_count) }];
    }), (p) => p.id);
  }

  loadCatalog() { return this.catalog(); }

  async loadPreview(programId: string): Promise<DownloadResult> {
    if (!uuidPattern.test(programId)) return { kind: 'unavailable' };
    const entry = (await this.catalog()).find((p) => p.id === programId);
    if (!entry) return { kind: 'unavailable' };
    const detail = await this.auth.request<Program>(`/api/v1/programs/${programId}`);
    if (detail.status === 403 || detail.status === 404) return { kind: 'unavailable' };
    if (detail.status !== 200) throw catalogFailure(detail.status);
    const result = tree(detail.data, programId, 'received');
    if (result.kind === 'available' && detail.data?.updated_at !== entry.updatedAt) malformed();
    return result;
  }

  async loadDownload(programId: string): Promise<DownloadWithAdmission> {
    if (!uuidPattern.test(programId)) return { kind: 'unavailable' };
    const checkedAt = this.clock.now();
    const { status, data } = await this.auth.request<Program>(`/api/v1/programs/${programId}?workout_admission=true`);
    const observedAt = this.clock.now();
    if (status === 403 || status === 404) return { kind: 'unavailable' };
    if (status !== 200) throw catalogFailure(status);
    const result = tree(data, programId, 'received');
    if (result.kind !== 'available') return result;
    const programUpdatedAt = string(data?.updated_at);
    const download = { ...result, programUpdatedAt };
    // An explicit null is a denial. A response from an older server without
    // the field cannot confirm a new start or revoke an earlier grant.
    if (data?.workout_admission === null) return { ...download, admissionDenied: true };
    const grant = object(data?.workout_admission);
    const { rule } = grant;
    const serverTime = string(grant.server_time);
    const duration = Date.parse(string(grant.expires_at)) - Date.parse(serverTime);
    if (grant.user_id !== this.auth.owner.userId || grant.program_id !== programId || grant.program_updated_at !== programUpdatedAt
        || (rule !== 'active_subscription' && rule !== 'free_compatible') || !(duration > 0 && duration <= offlineStartTTL)) return malformed();
    const expiresAt = checkedAt + duration; // Network latency never extends the server window.
    if (observedAt < checkedAt || observedAt >= expiresAt || !this.auth.canSend()) return malformed();
    return { ...download, admission: {
      version: 1, source: receivedAdmissionSource, owner: this.auth.owner, programId, programUpdatedAt,
      snapshotId: this.clock.randomUUID(), serverTime, rule, checkedAt, observedAt, expiresAt,
    } };
  }
}

export class ProgramsApi implements ProgramsSource {
  constructor(private readonly auth: ServerAuthorization, private readonly clock: Clock) {}

  private async catalogResponses() {
    const [list, status] = await Promise.all([
      this.auth.request<ProgramList>('/api/v1/programs?standard=false'),
      this.auth.request<SubscriptionStatus>('/api/v1/subscriptions/status'),
    ]);
    if (list.status !== 200 || status.status !== 200) throw catalogFailure(list.status, status.status);
    return { list: list.data, status: status.data, entries: classify(list.data, status.data) };
  }

  async loadCatalog(): Promise<readonly ProgramCard[]> { return (await this.catalogResponses()).entries; }

  async loadEditable(programId: string) {
    if (!uuidPattern.test(programId)) throw new EditorError('missing');
    const detail = await this.auth.request<Program>(`/api/v1/programs/${programId}`);
    if (detail.status === 404) throw new EditorError('missing');
    if (detail.status !== 200) throw catalogFailure(detail.status);
    const snapshot = editorSnapshot(detail.data, programId);
    const entry = (await this.loadCatalog()).find((row) => row.id === programId);
    if (!entry) throw new EditorError('denied');
    if (entry.updatedAt !== snapshot.updatedAt) throw new EditorError('request');
    return snapshot;
  }

  async loadCatalogVerification() {
    const { entries, status } = await this.catalogResponses();
    return { entries, admissionDenied: entries.filter((entry) => !grantWindow(status, entry.id)).map((entry) => entry.id) };
  }

  async loadDownload(programId: string): Promise<DownloadWithAdmission> {
    if (!uuidPattern.test(programId)) return { kind: 'unavailable' };
    const clock = this.clock;
    const checkedAt = clock.now();
    const { entries, list } = await this.catalogResponses();
    if (!entries.some((entry) => entry.id === programId)) return { kind: 'unavailable' };
    const result = await this.auth.request<Program>(`/api/v1/programs/${programId}`);
    if (result.status === 403 || result.status === 404) return { kind: 'unavailable' };
    if (result.status !== 200) throw new Error('Program detail could not be loaded');
    const download = tree(result.data, programId);
    if (download.kind !== 'available') return download;
    const programUpdatedAt = result.data?.updated_at;
    if (!programUpdatedAt || list?.find((p) => p.id === programId)?.updated_at !== programUpdatedAt) return malformed();
    // Verify entitlements again after retrieving the exact downloadable tree.
    const status = await this.auth.request<SubscriptionStatus>('/api/v1/subscriptions/status');
    if (status.status === 403 || status.status === 404) return { ...download, admissionDenied: true };
    if (status.status !== 200) throw catalogFailure(status.status);
    const observedAt = clock.now();
    const grant = grantWindow(status.data, programId);
    if (!grant) return { ...download, admissionDenied: true };
    if (observedAt < checkedAt || observedAt >= checkedAt + grant.duration || !this.auth.canSend()) return malformed();
    return { kind: 'available', tree: download.tree, programUpdatedAt, admission: {
      version: 1, source: personalAdmissionSource, owner: this.auth.owner,
      programId, programUpdatedAt, snapshotId: clock.randomUUID(), serverTime: grant.serverTime, rule: grant.rule,
      checkedAt, observedAt, expiresAt: checkedAt + grant.duration,
    } };
  }
}
