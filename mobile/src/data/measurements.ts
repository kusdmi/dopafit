import { uuidPattern } from '../domain/identity';
import { isPhotoMime, photoLimit, sameMeasurement, type Angle, type CustomField, type Measurement, type MeasurementDraft } from '../domain/measurements';
import type { LocalAccess } from './session';
import type { AnalyticsRange } from '../domain/workout-journal';

export type MeasurementErrorKind = 'unavailable' | 'forbidden' | 'invalid' | 'ambiguous' | 'date-conflict' | 'changed'
  | 'busy' | 'offline' | 'retired' | 'format' | 'size' | 'photo-unconfirmed' | 'picker';
export class MeasurementError extends Error {
  constructor(readonly kind: MeasurementErrorKind) { super(kind); }
}

export type MeasurementsPage = { items: Measurement[]; total: number };
export type PrivatePhoto = { uri: string; dispose(): void };
export type PickedPhoto = { file: Blob; dispose(): void };
export type PhotoPicker = (signal: AbortSignal) => Promise<PickedPhoto | undefined>;
export type MeasurementClient = { id: string; accountId: string | null };
export interface MeasurementsSource {
  list(offset: number, clientId?: string, expected?: MeasurementClient): Promise<MeasurementsPage>;
  fields(client?: MeasurementClient): Promise<CustomField[]>;
  analyticsRange(from: string, to: string, client?: MeasurementClient): Promise<AnalyticsRange>;
  photoDates(angle: Angle): Promise<string[]>;
  comparePhotos(angle: Angle, first: string, second: string): Promise<{ firstId: string; secondId: string }>;
  get(id: string): Promise<Measurement>;
  findByDate(date: string, client?: MeasurementClient): Promise<Measurement | undefined>;
  create(id: string, draft: MeasurementDraft, client?: MeasurementClient): Promise<void>;
  update(id: string, draft: MeasurementDraft, client?: MeasurementClient): Promise<void>;
  delete(id: string): Promise<void>;
  upload(id: string, angle: Angle, file: Blob): Promise<void>;
  photo(id: string, angle: Angle): Promise<PrivatePhoto>;
  deletePhoto(id: string, angle: Angle): Promise<void>;
}
type Connection = { source: MeasurementsSource; current(): boolean };
export type MeasurementCommand = { kind: 'create'; draft: MeasurementDraft; client?: MeasurementClient }
  | { kind: 'update'; record: Measurement; draft: MeasurementDraft; client?: MeasurementClient }
  | { kind: 'delete'; record: Measurement }
  | { kind: 'delete-photo'; record: Measurement; angle: Angle };

export class Measurements {
  #writing = false;
  #uncertainSlots = new Set<string>();
  constructor(readonly access: LocalAccess, private readonly connect: () => Connection | undefined,
    private readonly checkSelection: () => Promise<void>, private readonly pick: PhotoPicker, private readonly uuid: () => string) {}

  #connect() {
    if (!this.access.isCurrent()) throw new MeasurementError('retired');
    const connection = this.connect();
    if (!connection?.current()) throw new MeasurementError('offline');
    return connection;
  }

  #assert(connection: Connection) {
    if (!this.access.isCurrent() || !connection.current()) throw new MeasurementError('retired');
  }

  async #check(connection: Connection) {
    this.#assert(connection);
    // The durable selector also catches account switches whose tab notification is delayed.
    await this.checkSelection();
    this.#assert(connection);
  }

  async #read<T>(read: (source: MeasurementsSource) => Promise<T>, dispose?: (value: T) => void): Promise<T> {
    const connection = this.#connect();
    await this.#check(connection);
    const value = await read(connection.source);
    try { await this.#check(connection); } catch (error) { dispose?.(value); throw error; }
    return value;
  }

  async list(offset: number, clientId?: string, expected?: MeasurementClient) {
    if (clientId !== undefined && !uuidPattern.test(clientId)) throw new MeasurementError('forbidden');
    return this.#read((source) => source.list(offset, clientId, expected));
  }
  fields(client?: MeasurementClient) { return this.#read((source) => source.fields(client)); }
  photo(id: string, angle: Angle) { return this.#read((source) => source.photo(id, angle), (photo) => photo.dispose()); }
  analyticsRange(from: string, to: string, client?: MeasurementClient) {
    return this.#read((source) => source.analyticsRange(from, to, client));
  }
  photoDates(angle: Angle) { return this.#read((source) => source.photoDates(angle)); }
  comparePhotos(angle: Angle, first: string, second: string) {
    return this.#read((source) => source.comparePhotos(angle, first, second));
  }

  async pickPhoto(signal: AbortSignal) {
    this.#connect();
    const photo = await this.pick(signal);
    if (!photo) return;
    try {
      if (signal.aborted || !this.access.isCurrent()) { photo.dispose(); return; }
      if (!isPhotoMime(photo.file.type)) throw new MeasurementError('format');
      if (!photo.file.size || photo.file.size > photoLimit) throw new MeasurementError('size');
      await this.checkSelection();
      if (signal.aborted || !this.access.isCurrent()) { photo.dispose(); return; }
      return photo;
    } catch (error) { photo.dispose(); throw error; }
  }

  findByDate(date: string, client?: MeasurementClient) { return this.#read((source) => source.findByDate(date, client)); }

  async #write<T>(write: () => Promise<T>): Promise<T> {
    if (this.#writing) throw new MeasurementError('busy');
    this.#writing = true;
    try { return await write(); } finally { this.#writing = false; }
  }

  async #preflight(connection: Connection, record: Measurement, client?: MeasurementClient) {
    const current = client ? await connection.source.findByDate(record.date, client) : await connection.source.get(record.id);
    await this.#check(connection);
    if (!current || !sameMeasurement(current, record)) throw new MeasurementError('changed');
    return current;
  }

  async #dispatch(connection: Connection, send: () => Promise<void>) {
    this.#assert(connection);
    try { await send(); await this.#check(connection); }
    catch (error) {
      if (error instanceof MeasurementError && error.kind !== 'retired') throw error;
      throw new MeasurementError('ambiguous');
    }
  }

  execute(command: MeasurementCommand) {
    return this.#write(async () => {
      const connection = this.#connect();
      await this.#check(connection);
      const { source } = connection;
      if (command.kind === 'create') {
        const id = this.uuid();
        await this.#dispatch(connection, () => source.create(id, command.draft, command.client));
        return id;
      }
      const { record } = command;
      const current = await this.#preflight(connection, record, command.kind === 'update' ? command.client : undefined);
      // No If-Match/version precondition on the server. This detects observed changes,
      // not writers racing between GET and PUT/DELETE. Never replay a mutation here.
      if (command.kind === 'update') {
        await this.#dispatch(connection, () => source.update(record.id, command.draft, command.client));
        return record.id;
      }
      if (command.kind === 'delete') {
        if (current.photos.join() !== record.photos.join()) throw new MeasurementError('changed');
        return this.#dispatch(connection, () => source.delete(record.id));
      }
      if (!current.photos.includes(command.angle)) throw new MeasurementError('changed');
      return this.#dispatch(connection, () => source.deletePhoto(record.id, command.angle));
    });
  }

  selectAndUpload(record: Measurement, angle: Angle, signal: AbortSignal, onUpload: () => void) {
    if (this.#uncertainSlots.has(`${record.id}:${angle}`)) return Promise.reject(new MeasurementError('photo-unconfirmed'));
    // The Web picker must open synchronously from the gesture.
    return this.#write(async () => {
      const photo = await this.pickPhoto(signal);
      if (!photo) return false;
      try { return await this.#uploadPicked(record.id, angle, photo, signal, onUpload); }
      finally { photo.dispose(); }
    });
  }

  uploadPicked(id: string, angle: Angle, photo: PickedPhoto, signal: AbortSignal) {
    return this.#write(() => this.#uploadPicked(id, angle, photo, signal));
  }

  async #uploadPicked(id: string, angle: Angle, photo: PickedPhoto, signal: AbortSignal, onUpload?: () => void) {
    const slot = `${id}:${angle}`;
    if (this.#uncertainSlots.has(slot)) throw new MeasurementError('photo-unconfirmed');
    const connection = this.#connect();
    const current = await connection.source.get(id);
    await this.#check(connection);
    if (signal.aborted) return false;
    if (current.photos.includes(angle)) throw new MeasurementError('changed');
    onUpload?.();
    try { await this.#dispatch(connection, () => connection.source.upload(id, angle, photo.file)); }
    catch (error) {
      if (error instanceof MeasurementError && error.kind === 'ambiguous') this.#uncertainSlots.add(slot);
      throw error;
    }
    return true;
  }
}
