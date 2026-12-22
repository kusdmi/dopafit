import { uuidPattern } from '../../domain/identity';
import { isMeasurementDate, isPhotoMime, metricKeys, photoKinds, photoLimit, sameMeasurementValues,
  type Angle, type CustomField, type CustomValue, type Measurement, type MeasurementDraft } from '../../domain/measurements';
import { privatePreview } from '../../platform/progress-photo';
import { MeasurementError, type MeasurementClient, type MeasurementsSource } from '../measurements';
import type { ServerAuthorization } from '../session';
import { jsonBody } from './http';
import type { paths } from './schema';
import { TrainerClientApi } from './trainer-client-api';
import { ConnectionError } from '../trainer-client';
import { analyticsRange } from './workout-reads';

type List = paths['/api/v1/measurements']['get'];
type Page = List['responses'][200]['content']['application/json'];
type Item = Page['items'][number];
type Create = paths['/api/v1/measurements']['post'];
type Draft = Create['requestBody']['content']['application/json'];
type Update = paths['/api/v1/measurements/{measurement_id}']['put']['requestBody']['content']['application/json'];
type FieldList = paths['/api/v1/measurements/custom-fields']['get'];
type Fields = FieldList['responses'][200]['content']['application/json'];
type Upload = paths['/api/v1/measurements/{measurement_id}/photos']['post'];
type Slot = Upload['requestBody']['content']['multipart/form-data']['kind'];
type Photo = Upload['responses'][201]['content']['application/json'];

const fail = (kind: ConstructorParameters<typeof MeasurementError>[0]): never => { throw new MeasurementError(kind); };
function failed(status: number, write = false): never {
  return fail(status === 401 || status === 403 || status === 404 ? 'forbidden'
    : status === 409 ? (write ? 'date-conflict' : 'unavailable')
      : status === 413 ? 'size' : status === 422 || status === 415 ? 'invalid' : write ? 'ambiguous' : 'unavailable');
}
function field(row: CustomField) {
  return row && Number.isInteger(row.slot) && row.slot >= 1 && row.slot <= 3 && typeof row.name === 'string' && typeof row.unit === 'string';
}
function measurement(row: Item | undefined, own: boolean): Measurement {
  if (!row || !uuidPattern.test(row.id) || !isMeasurementDate(row.date) || typeof row.updated_at !== 'string'
      || !Number.isFinite(Date.parse(row.updated_at))) return fail('unavailable');
  const values = {} as Pick<Measurement, typeof metricKeys[number]>;
  for (const key of metricKeys) {
    const value = row[key];
    if (value != null && (!Number.isFinite(value) || value < 0)) return fail('unavailable');
    values[key] = value ?? null;
  }
  const customs = row.custom_values ?? [];
  if (!Array.isArray(customs) || !customs.every((v: CustomValue) => field(v) && Number.isFinite(v.value))) return fail('unavailable');
  const photos = own ? row.photos ?? [] : [];
  if (!Array.isArray(photos) || !photos.every((p) => p && photoKinds.includes(p.kind))) return fail('unavailable');
  // Discard URLs. The binary route is built from the checked ID and angle only.
  return { ...values, id: row.id, date: row.date, updatedAt: row.updated_at,
    custom: customs.map(({ name, unit, slot, value }) => ({ name, unit, slot, value })), photos: photos.map((p) => p.kind).sort() };
}
function payload({ custom, ...draft }: MeasurementDraft): Draft & Update { return { ...draft, custom_values: custom }; }
function confirmWrite(row: Item | undefined, id: string, draft: MeasurementDraft) {
  let saved: Measurement;
  try { saved = measurement(row, true); } catch { return fail('ambiguous'); }
  // POST can return an existing record for the supplied UUID. A matching ID/date
  // alone is not proof that the submitted values were saved.
  if (saved.id !== id || !sameMeasurementValues(saved, draft)) fail('ambiguous');
}
const pathFor = (id: string) => {
  if (!uuidPattern.test(id)) return fail('invalid');
  return `/api/v1/measurements/${id}` as const;
};
const slotFor = (id: string, angle: Angle) => {
  if (!photoKinds.includes(angle)) return fail('invalid');
  return `${pathFor(id)}/photos/${angle}` as const;
};

export class MeasurementsApi implements MeasurementsSource {
  constructor(private readonly auth: ServerAuthorization) {}

  private async linkedAccount(clientId: string) {
    try { return (await new TrainerClientApi(this.auth).activeClient(clientId, true)).accountId; }
    catch (error) {
      if (error instanceof ConnectionError && (error.kind === 'revoked' || error.kind === 'forbidden')) return fail('forbidden');
      throw error;
    }
  }

  private async checkClient(client: MeasurementClient) {
    if (await this.linkedAccount(client.id) !== client.accountId) fail('forbidden');
  }

  async list(offset: number, clientId?: string, expected?: MeasurementClient) {
    const linked = clientId === undefined ? undefined : await this.linkedAccount(clientId);
    if (expected && (expected.id !== clientId || expected.accountId !== linked)) return fail('forbidden');
    const filters = { limit: 20, offset, ...(clientId && { client_id: clientId }) } satisfies NonNullable<List['parameters']['query']>;
    const params = new URLSearchParams(Object.entries(filters).map(([key, value]) => [key, String(value)]));
    const { status, data } = await this.auth.request<Page>(`/api/v1/measurements?${params}`, { cache: 'no-store' });
    if (status !== 200) failed(status);
    if (!data || !Number.isSafeInteger(data.total) || data.total < 0 || !Array.isArray(data.items) || data.items.length > filters.limit) return fail('unavailable');
    // A response produced before unlink can arrive after unlink. Recheck the
    // relationship before publishing any client page, including pagination.
    if (clientId !== undefined && linked !== await this.linkedAccount(clientId)) return fail('forbidden');
    return { total: data.total, items: data.items.map((r) => measurement(r, clientId === undefined)) };
  }

  async fields(client?: MeasurementClient) {
    if (client) await this.checkClient(client);
    const query = client ? { client_id: client.id } satisfies NonNullable<FieldList['parameters']['query']> : undefined;
    const { status, data } = await this.auth.request<Fields>(
      `/api/v1/measurements/custom-fields${query ? `?${new URLSearchParams(query)}` : ''}`, { cache: 'no-store' });
    if (status !== 200) failed(status);
    if (client) await this.checkClient(client);
    if (!Array.isArray(data) || !data.every(field)) return fail('unavailable');
    return data.map(({ slot, name, unit }) => ({ slot, name, unit }));
  }

  async get(id: string) {
    const { status, data } = await this.auth.request<Item>(pathFor(id), { cache: 'no-store' });
    if (status !== 200) failed(status);
    if (data?.id !== id) return fail('unavailable');
    return measurement(data, true);
  }

  async analyticsRange(from: string, to: string, client?: MeasurementClient) {
    type Read = paths['/api/v1/analytics/anthropometry/series']['get'];
    if (client) await this.checkClient(client);
    const query = { date_from: from, date_to: to, ...(client && { client_id: client.id }) } satisfies Read['parameters']['query'];
    const { status, data } = await this.auth.request<Read['responses'][200]['content']['application/json']>(
      `/api/v1/analytics/anthropometry/series?${new URLSearchParams(query)}`, { cache: 'no-store' });
    if (status !== 200 || !data) return failed(status);
    if (client) await this.checkClient(client);
    return analyticsRange(data.range, from, to);
  }

  async photoDates(angle: Angle) {
    type Read = paths['/api/v1/analytics/photos/dates']['get'];
    const query = { kind: angle } satisfies Read['parameters']['query'];
    const { status, data } = await this.auth.request<Read['responses'][200]['content']['application/json']>(
      `/api/v1/analytics/photos/dates?${new URLSearchParams(query)}`, { cache: 'no-store' });
    if (status !== 200 || !data) return failed(status);
    if (!Array.isArray(data.dates) || !data.dates.every(isMeasurementDate)) return fail('unavailable');
    return [...new Set(data.dates)].sort((a, b) => b.localeCompare(a));
  }

  async comparePhotos(angle: Angle, first: string, second: string) {
    type Read = paths['/api/v1/analytics/photos/compare']['get'];
    const query = { kind: angle, first_date: first, second_date: second } satisfies Read['parameters']['query'];
    const { status, data } = await this.auth.request<Read['responses'][200]['content']['application/json']>(
      `/api/v1/analytics/photos/compare?${new URLSearchParams(query)}`, { cache: 'no-store' });
    if (status !== 200 || !data) return failed(status);
    const id = (photo: typeof data.first, date: string) => {
      const candidate = typeof photo?.url === 'string' ? photo.url.split('/')[4] : undefined;
      if (photo?.date !== date || !candidate || !uuidPattern.test(candidate) ||
          photo.url !== `${slotFor(candidate, angle)}/content`) return fail('unavailable');
      return candidate;
    };
    return { firstId: id(data.first, first), secondId: id(data.second, second) };
  }

  async findByDate(date: string, client?: MeasurementClient) {
    for (let offset = 0;;) {
      const page = await this.list(offset, client?.id, client);
      const found = page.items.find((item) => item.date === date);
      offset += page.items.length;
      if (found || !page.items.length || offset >= page.total || page.items.at(-1)!.date < date) return found;
    }
  }

  async create(id: string, draft: MeasurementDraft, client?: MeasurementClient) {
    if (client) await this.checkClient(client);
    const query = client ? { client_id: client.id } satisfies NonNullable<Create['parameters']['query']> : undefined;
    const { status, data } = await this.auth.request<Item>(`/api/v1/measurements${query ? `?${new URLSearchParams(query)}` : ''}`,
      jsonBody({ ...payload(draft), id } satisfies Draft));
    if (status !== 201 && status !== 200) failed(status, true);
    confirmWrite(data, id, draft);
    if (client) await this.confirmClient(client);
  }

  async update(id: string, draft: MeasurementDraft, client?: MeasurementClient) {
    if (client) await this.checkClient(client);
    const query = client ? { client_id: client.id } satisfies NonNullable<paths['/api/v1/measurements/{measurement_id}']['put']['parameters']['query']> : undefined;
    const { status, data } = await this.auth.request<Item>(`${pathFor(id)}${query ? `?${new URLSearchParams(query)}` : ''}`,
      { ...jsonBody(payload(draft)), method: 'PUT' });
    if (status !== 200) failed(status, true);
    confirmWrite(data, id, draft);
    if (client) await this.confirmClient(client);
  }

  private async confirmClient(client: MeasurementClient) {
    try { await this.checkClient(client); } catch { fail('ambiguous'); }
  }

  async delete(id: string) {
    const { status } = await this.auth.request(pathFor(id), { method: 'DELETE' });
    if (status !== 204) failed(status, true);
  }

  async upload(id: string, kind: Slot, file: Blob) {
    const body = new FormData();
    body.append('kind', kind);
    body.append('file', file, `progress.${file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : 'webp'}`);
    const { status, data } = await this.auth.request<Photo>(`${pathFor(id)}/photos`, { method: 'POST', body });
    if (status !== 201) failed(status, true);
    if (data?.kind !== kind) fail('ambiguous');
  }

  async photo(id: string, angle: Angle) {
    const { status, data } = await this.auth.request(`${slotFor(id, angle)}/content`, {}, async (response) => {
      const mime = response.headers.get('Content-Type');
      if (!isPhotoMime(mime) || Number(response.headers.get('Content-Length')) > photoLimit) return fail('unavailable');
      const bytes = await response.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > photoLimit) return fail('unavailable');
      return { mime, bytes };
    });
    if (status !== 200) failed(status);
    if (!data) return fail('unavailable');
    return privatePreview(data.mime, data.bytes);
  }

  async deletePhoto(id: string, angle: Angle) {
    const { status } = await this.auth.request(slotFor(id, angle), { method: 'DELETE' });
    if (status !== 204) failed(status, true);
  }
}
