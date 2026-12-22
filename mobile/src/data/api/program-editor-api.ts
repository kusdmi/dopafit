import { uuidPattern } from '../../domain/identity';
import type { EditorProgram, EditorSnapshot } from '../../domain/program-editor';
import { EditorError, type ExerciseDraft, type ProgramEditorSource } from '../programs/editor';
import type { ServerAuthorization } from '../session';
import { jsonBody } from './http';
import { editorSnapshot, ProgramsApi, standardCards, standardTree } from './programs-api';
import type { ExerciseList, Program, ProgramCreate, ProgramList, ProgramUpdate } from './types';
import type { components } from './schema';

const exercisePath = (id: string) => {
  if (!uuidPattern.test(id)) throw new EditorError('missing');
  return `/api/v1/exercises/${id}` as const;
};

function bodyFor(program: EditorProgram): ProgramCreate {
  return { id: program.id, name: program.name, kind: program.kind, days: program.days.map((day, position) => ({
    id: day.id, name: day.name, position, slots: day.slots.map((slot, position) => ({
      id: slot.id, kind: slot.kind, position, exercises: slot.variants.map((variant, variant_order) => ({
        id: variant.id, exercise_id: variant.exercise?.id ?? null,
        custom_name: variant.exercise?.id === null ? variant.exercise.name : null,
        sets: Number(variant.sets), reps: Number(variant.reps), variant_order,
      })),
    })),
  })) };
}

function failure(status: number): never {
  switch (status) {
    case 401: throw new EditorError('session');
    case 403: throw new EditorError('denied');
    case 404: throw new EditorError('missing');
    case 409: throw new EditorError('conflict');
    case 400: case 422: throw new EditorError('rejected');
    default: throw new EditorError('request');
  }
}

function acknowledgedWrite(body: unknown, programId: string): EditorSnapshot {
  try { return editorSnapshot(body, programId); }
  catch {
    // An unusable 2xx body is not a rejection: the server may already have committed.
    throw new EditorError('request');
  }
}

export class ProgramEditorApi implements ProgramEditorSource {
  constructor(private readonly auth: ServerAuthorization, private readonly clock: { now(): number; randomUUID(): string }) {}

  read = (id: string) => new ProgramsApi(this.auth, this.clock).loadEditable(id);

  async create(program: EditorProgram) {
    const response = await this.auth.request<Program>('/api/v1/programs', jsonBody(bodyFor(program)));
    if (response.status !== 201 && response.status !== 200) failure(response.status);
    return acknowledgedWrite(response.data, program.id);
  }

  async update(program: EditorProgram, expectedUpdatedAt: string) {
    const body: ProgramUpdate = { ...bodyFor(program), expected_updated_at: expectedUpdatedAt };
    const response = await this.auth.request<Program>(`/api/v1/programs/${program.id}`, { ...jsonBody(body), method: 'PUT' });
    if (response.status !== 200) failure(response.status);
    return acknowledgedWrite(response.data, program.id);
  }

  async delete(id: string) {
    const { status } = await this.auth.request(
      `/api/v1/programs/${id}`, { method: 'DELETE' });
    if (status !== 204) failure(status);
  }

  async exists(id: string) {
    const { status, data } = await this.auth.request<Program>(
      `/api/v1/programs/${id}`);
    if (status === 404) return false;
    if (status !== 200 || data?.id !== id) failure(status);
    return true;
  }

  async templates() {
    const { status, data } = await this.auth.request<ProgramList>('/api/v1/programs?standard=true');
    if (status !== 200) failure(status);
    return standardCards(data);
  }

  async template(id: string) {
    if (!uuidPattern.test(id)) throw new EditorError('missing');
    const { status, data } = await this.auth.request<Program>(`/api/v1/programs/${id}`);
    if (status !== 200) failure(status);
    return standardTree(data, id);
  }

  async exercises(search: string, offset: number, limit: number, category?: string, favorites?: boolean) {
    const query = new URLSearchParams({ offset: String(offset), limit: String(limit), ...(search && { search }),
      ...(category && { category_id: category }), ...(favorites && { favorites_only: 'true' }) });
    const response = await this.auth.request<ExerciseList>(`/api/v1/exercises?${query}`);
    if (response.status !== 200) failure(response.status);
    const page = response.data;
    if (!page || !Number.isSafeInteger(page.total) || page.total < 0 || !Array.isArray(page.items) || page.items.length > limit) {
      throw new EditorError('request');
    }
    const seen = new Set<string>();
    const items = page.items.map((item) => {
      if (typeof item?.id !== 'string' || !uuidPattern.test(item.id) || typeof item.name !== 'string'
          || !item.name.trim() || seen.has(item.id)) throw new EditorError('request');
      seen.add(item.id);
      return { id: item.id, name: item.name, category_id: item.category_id, difficulty: item.difficulty,
        is_favorite: item.is_favorite, ownership: item.ownership };
    });
    return { items, total: page.total };
  }

  async categories(favorites: boolean) {
    const { status, data } = await this.auth.request<components['schemas']['CategoryOut'][]>(
      `/api/v1/exercises/categories?favorites_only=${favorites}`);
    if (status !== 200 || !Array.isArray(data)) return failure(status);
    return data;
  }

  async exercise(id: string) {
    const { status, data } = await this.auth.request<components['schemas']['ExerciseOut']>(exercisePath(id));
    if (status !== 200 || data?.id !== id || !Array.isArray(data.media)) return failure(status);
    return data;
  }

  async favorite(id: string, value: boolean) {
    const { status, data } = await this.auth.request<components['schemas']['ExerciseListItem']>(
      `${exercisePath(id)}/favorite?is_favorite=${value}`, { method: 'PUT' });
    if (status !== 200 || data?.id !== id || data.is_favorite !== value) return failure(status);
    return data;
  }

  async saveExercise(draft: ExerciseDraft, id?: string) {
    const body: components['schemas']['ExerciseCreateRequest'] = draft;
    const { status, data } = await this.auth.request<components['schemas']['ExerciseOut']>(
      id ? exercisePath(id) : '/api/v1/exercises', { ...jsonBody(body), method: id ? 'PATCH' : 'POST' });
    if (status !== (id ? 200 : 201) || !data || (id ? data.id !== id : !uuidPattern.test(data.id))) return failure(status);
    return data;
  }

  async deleteExercise(id: string) {
    const { status } = await this.auth.request(exercisePath(id), { method: 'DELETE' });
    if (status !== 204) failure(status);
  }

  async uploadGif(id: string, file: Blob) {
    const body = new FormData();
    body.append('kind', 'gif');
    body.append('file', file, 'exercise.gif');
    const { status } = await this.auth.request(`${exercisePath(id)}/media`, { method: 'POST', body });
    if (status !== 201) failure(status);
  }

  async linkVideo(id: string, url: string) {
    const body: components['schemas']['ExerciseMediaLinkRequest'] = { kind: 'video', url, position: 0 };
    const { status } = await this.auth.request(`${exercisePath(id)}/media/link`, jsonBody(body));
    if (status !== 201) failure(status);
  }

  async deleteMedia(id: string, media: string) {
    if (!uuidPattern.test(media)) throw new EditorError('missing');
    const { status } = await this.auth.request(`${exercisePath(id)}/media/${media}`, { method: 'DELETE' });
    if (status !== 204) failure(status);
  }
}
