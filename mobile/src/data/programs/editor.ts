import type { ProgramDay } from '../../domain/program';
import { uuidPattern } from '../../domain/identity';
import { copyTemplate, emptyProgram, invalidProgram, removesActiveReferences, sameProgram, sameSnapshot,
  type EditorProgram, type EditorSnapshot, type ExerciseChoice } from '../../domain/program-editor';
import type { LocalAccess } from '../session';
import type { PhotoPicker } from '../measurements';
import type { RefreshResult } from './queries';
import type { ProgramCard } from './models';

export type EditorIssue = 'offline' | 'session' | 'owner' | 'denied' | 'missing' | 'rejected' | 'request' | 'storage' | 'active-draft';
export class EditorError extends Error {
  constructor(readonly issue: EditorIssue | 'conflict') { super(issue); }
}
export type ExerciseDifficulty = 'beginner' | 'intermediate' | 'advanced';
export type ExerciseRow = ExerciseChoice & { category_id: string; difficulty: ExerciseDifficulty; is_favorite: boolean;
  ownership: 'own' | 'shared' | 'global' };
export type ExerciseCategory = { id: string; name: string; exercise_count: number };
export type ExerciseDetails = ExerciseRow & { description: string; contraindications: string | null; alt_names: string[];
  steps: string[]; media: { id: string; kind: 'image' | 'gif' | 'video' | 'iframe'; url: string; position: number }[] };
export type ExerciseDraft = { name: string; category_id: string; difficulty: ExerciseDifficulty; description: string;
  contraindications: string; alt_names: string[]; steps: string[] };
export type ExercisePage = { items: readonly ExerciseRow[]; total: number };
export interface ProgramEditorSource {
  read(id: string): Promise<EditorSnapshot>;
  create(program: EditorProgram): Promise<EditorSnapshot>;
  update(program: EditorProgram, expectedUpdatedAt: string): Promise<EditorSnapshot>;
  delete(id: string): Promise<void>;
  exists(id: string): Promise<boolean>;
  templates(): Promise<readonly ProgramCard[]>;
  template(id: string): Promise<EditorProgram>;
  exercises(search: string, offset: number, limit: number, category?: string, favorites?: boolean): Promise<ExercisePage>;
  exercise(id: string): Promise<ExerciseDetails>;
  categories(favorites: boolean): Promise<ExerciseCategory[]>;
  favorite(id: string, value: boolean): Promise<ExerciseRow>;
  saveExercise(draft: ExerciseDraft, id?: string): Promise<ExerciseDetails>;
  deleteExercise(id: string): Promise<void>;
  uploadGif(id: string, file: Blob): Promise<void>;
  linkVideo(id: string, url: string): Promise<void>;
  deleteMedia(id: string, media: string): Promise<void>;
}
interface EditorLocal {
  coordinate<T>(id: string, work: () => Promise<T>): Promise<T>;
  invalidateAdmission(id: string, current: () => boolean, problem?: 'server-denied'): Promise<void>;
  refreshCatalog(id: string): Promise<RefreshResult>;
  checkSelection(): Promise<void>;
  withSelection<T>(work: () => Promise<T>): Promise<T>;
  removeConfirmedProgram(id: string, current: () => boolean): Promise<void>;
  activeDays(id: string): Promise<readonly ProgramDay[]>;
}
type Permit = { current(): boolean; source: ProgramEditorSource };
export type Pending = { attempted: EditorProgram; base?: EditorSnapshot; acknowledged?: EditorSnapshot };
export type SaveResult =
  | { kind: 'saved'; snapshot: EditorSnapshot; catalogRefreshed: boolean }
  | { kind: 'conflict'; server?: EditorSnapshot; issue?: EditorIssue }
  | { kind: 'failed'; issue: EditorIssue | 'invalid'; detail?: string; pending?: Pending };
export type SaveState = SaveResult | { kind: 'idle' | 'saving' };
export type DeleteResult = { kind: 'deleted' | 'exists' } | { kind: 'failed'; issue: EditorIssue; pending: boolean };

export const editorIssue = (error: unknown): EditorIssue => error instanceof EditorError && error.issue !== 'conflict' ? error.issue : 'request';
const failed = (issue: EditorIssue, pending?: Pending): SaveResult => ({ kind: 'failed', issue, pending });

/** Online editor; intentionally has no write queue, workout DB or retry policy. */
export class ProgramEditor {
  constructor(readonly access: LocalAccess, private readonly authorize: () => Permit | undefined,
    private readonly online: () => boolean, private readonly model: EditorLocal, readonly uuid: () => string,
    private readonly pickGif?: PhotoPicker) {}

  blank = () => emptyProgram(this.uuid());

  private permit(): Permit {
    if (!this.access.isCurrent()) throw new EditorError('owner');
    if (!this.online()) throw new EditorError('offline');
    const permit = this.authorize();
    if (!permit) throw new EditorError('session');
    return permit;
  }

  private require(permit: Permit) {
    if (!this.access.isCurrent()) throw new EditorError('owner');
    if (!this.online()) throw new EditorError('offline');
    if (!permit.current()) throw new EditorError('session');
  }

  private async check(permit: Permit) {
    await this.model.checkSelection();
    this.require(permit);
  }

  private async read<T>(work: (source: ProgramEditorSource) => Promise<T>, permit = this.permit()): Promise<T> {
    await this.check(permit);
    try { return await work(permit.source); }
    finally { await this.check(permit); }
  }

  private async readExisting(id: string, permit = this.permit()) {
    try { return await this.read((source) => source.read(id), permit); }
    catch (error) {
      if (error instanceof EditorError && (error.issue === 'missing' || error.issue === 'denied')) {
        // A definite denial learned in the editor also retires the cached
        // workout grant. Keep the downloaded tree and active draft intact.
        // Caller holds the same per-program lock as download/publication.
        try { await this.model.invalidateAdmission(id, () => this.access.isCurrent() && permit.current(), 'server-denied'); }
        catch { this.require(permit); throw new EditorError('storage'); }
      }
      throw error;
    }
  }

  load = (id: string) => this.model.coordinate(id, () => this.readExisting(id));
  search = (search: string, offset: number, category?: string, favorites?: boolean) =>
    this.read((source) => source.exercises(search.trim(), offset, 25, category, favorites));
  exercise = (id: string) => this.read((source) => source.exercise(id));
  categories = (favorites = false) => this.read((source) => source.categories(favorites));
  favorite = (id: string, value: boolean) => this.read((source) => source.favorite(id, value));
  saveExercise = (draft: ExerciseDraft, id?: string) => this.read((source) => source.saveExercise(draft, id));
  deleteExercise = (id: string) => this.read((source) => source.deleteExercise(id));
  linkVideo = (id: string, url: string) => this.read((source) => source.linkVideo(id, url));
  deleteMedia = (id: string, media: string) => this.read((source) => source.deleteMedia(id, media));
  canPickGif = () => !!this.pickGif;
  async uploadGif(id: string, signal: AbortSignal) {
    const permit = this.permit();
    const picked = await this.pickGif?.(signal);
    if (!picked) return false;
    try {
      if (signal.aborted || picked.file.type !== 'image/gif' || picked.file.size < 1) throw new EditorError('rejected');
      await this.read((source) => source.uploadGif(id, picked.file), permit);
      return true;
    } finally { picked.dispose(); }
  }
  templates = () => this.read((source) => source.templates());
  fromTemplate = (id: string) => this.read(async (source) => copyTemplate(await source.template(id), this.uuid));

  async deletePersonal(id: string): Promise<DeleteResult> {
    if (!uuidPattern.test(id)) return { kind: 'failed', issue: 'missing', pending: false };
    let needsReadback = false;
    try {
      return await this.model.coordinate(id, async () => {
        const permit = this.permit();
        // Fresh server proof of a personal program, not just a cached card or UUID.
        try { await this.readExisting(id, permit); }
        catch (error) {
          if (!(error instanceof EditorError) || error.issue !== 'missing') throw error;
          // Another device removed it between opening the editor and confirmation.
          // The fresh GET already returned 404; retire the local copy without a DELETE.
          needsReadback = true;
          return this.retireDeletedProgram(id, permit);
        }
        try { await this.model.invalidateAdmission(id, () => this.access.isCurrent() && permit.current()); }
        catch { this.require(permit); throw new EditorError('storage'); }
        const { request } = await this.model.withSelection(async () => {
          await this.check(permit);
          needsReadback = true;
          const request = permit.source.delete(id);
          void request.catch(() => undefined);
          return { request };
        });
        try { await request; }
        catch (error) {
          const issue = editorIssue(error);
          // A 404 can mean another device already removed it. Use a separate GET.
          if (issue !== 'missing') return { kind: 'failed', issue, pending: issue === 'request' };
        }
        const result = await this.checkDeletion(id, permit);
        return result.kind === 'exists' ? { kind: 'failed', issue: 'request', pending: true } : result;
      });
    } catch (error) { return { kind: 'failed', issue: editorIssue(error), pending: needsReadback }; }
  }

  /** Read-only reconciliation on the server; never replays a DELETE. */
  async reconcileDeletion(id: string): Promise<DeleteResult> {
    if (!uuidPattern.test(id)) return { kind: 'failed', issue: 'missing', pending: false };
    try { return await this.model.coordinate(id, () => this.checkDeletion(id, this.permit())); }
    catch (error) { return { kind: 'failed', issue: editorIssue(error), pending: true }; }
  }

  private async checkDeletion(id: string, permit: Permit): Promise<DeleteResult> {
    if (await this.read((source) => source.exists(id), permit)) return { kind: 'exists' };
    return this.retireDeletedProgram(id, permit);
  }

  private async retireDeletedProgram(id: string, permit: Permit): Promise<DeleteResult> {
    try { await this.model.removeConfirmedProgram(id, () => this.access.isCurrent() && permit.current()); }
    catch { this.require(permit); throw new EditorError('storage'); }
    await this.check(permit);
    return { kind: 'deleted' };
  }
  refreshCatalog = (id: string) => this.model.refreshCatalog(id).catch(() => 'storage-error' as const);

  review(base: EditorSnapshot): Promise<SaveResult | undefined> {
    const id = base.program.id;
    return this.model.coordinate(id, async () => {
      const permit = this.permit();
      const server = await this.readExisting(id, permit);
      if (!sameSnapshot(base, server)) return this.conflict(id, permit, server);
    });
  }

  async save(attempted: EditorProgram, base?: EditorSnapshot): Promise<SaveResult> {
    const detail = invalidProgram(attempted, base);
    if (detail) return { kind: 'failed', issue: 'invalid', detail };
    try {
      this.permit();
      return await this.model.coordinate(attempted.id, async () => {
        const permit = this.permit();
        if (base) {
          const server = await this.readExisting(attempted.id, permit);
          if (!sameSnapshot(base, server)) return this.conflict(attempted.id, permit, server);
        }
        // Fence starts and obsolete refresh tickets before issuing a potentially committing write.
        // A failed/uncertain response also leaves the old proof invalid. The tree is untouched.
        try {
          await this.model.invalidateAdmission(attempted.id, () => this.access.isCurrent() && permit.current());
          // After fencing new starts, read only the current local draft; never rewrite it or touch the outbox.
          const active = base ? await this.model.activeDays(attempted.id) : [];
          if (base && active.some((day) => removesActiveReferences(base.program, attempted, day))) return failed('active-draft');
        } catch { this.require(permit); return failed('storage'); }
        this.require(permit);
        let acknowledged: EditorSnapshot;
        try {
          acknowledged = base ? await permit.source.update(attempted, base.updatedAt) : await permit.source.create(attempted);
        } catch (error) {
          if (error instanceof EditorError && error.issue === 'conflict') return this.conflict(attempted.id, permit);
          const issue = editorIssue(error);
          return failed(this.access.isCurrent() ? issue : 'owner', issue === 'request' ? { attempted, base } : undefined);
        }
        return this.#reconcile({ attempted, base, acknowledged });
      });
    } catch (error) { return failed(editorIssue(error)); }
  }

  private async conflict(id: string, permit: Permit, known?: EditorSnapshot): Promise<SaveResult> {
    let issue: EditorIssue | undefined;
    let server = known;
    // Invalidate on observed mismatch even when the backend kept the same token (legacy append).
    try { await this.model.invalidateAdmission(id, () => this.access.isCurrent() && permit.current()); }
    catch { issue = 'storage'; }
    if (!server) {
      try { server = await this.readExisting(id); } catch (error) { issue ??= editorIssue(error); }
    }
    return { kind: 'conflict', server, issue };
  }

  /** User-triggered after uncertain I/O; this operation only reads, never replays a write. */
  reconcile(pending: Pending): Promise<SaveResult> {
    return this.model.coordinate(pending.attempted.id, () => this.#reconcile(pending))
      .catch((error: unknown) => failed(editorIssue(error), pending));
  }

  async #reconcile(pending: Pending): Promise<SaveResult> {
    const { attempted, base, acknowledged } = pending;
    let server: EditorSnapshot;
    try { server = await this.readExisting(attempted.id); }
    catch (error) {
      const issue = editorIssue(error);
      return failed(issue, !base && !acknowledged && issue === 'missing' ? undefined : pending);
    }
    if (sameProgram(attempted, server.program) && (!acknowledged || sameSnapshot(acknowledged, server))) {
      const refreshed = await this.refreshCatalog(attempted.id);
      if (!this.access.isCurrent()) return failed('owner');
      return { kind: 'saved', snapshot: server, catalogRefreshed: refreshed === 'saved' };
    }
    if (!acknowledged && base && sameSnapshot(base, server)) return failed('request');
    return { kind: 'conflict', server };
  }
}
