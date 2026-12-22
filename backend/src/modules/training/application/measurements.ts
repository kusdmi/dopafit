import * as M from "../domain/models/index.js";
import type { FileStorage, Repositories, TrainingUnitOfWork } from "../domain/ports.js";
import { fail, requireCard, requireTrainer } from "../domain/rules.js";
import { privatePhotoUrl } from "./photo-url.js";

async function owned(r: Repositories, actor: M.Actor, id: string) {
  const m = await r.measurements.get(id);
  if (!m || m.user_id !== actor.id) return fail("not_found", "Measurement not found");
  return m;
}
async function subject(r: Repositories, actor: M.Actor, client: string | null) {
  if (!client) return { user: actor.id, key: actor.id };
  requireTrainer(actor);
  const card = requireCard(actor, await r.clients.get(client), true);
  return { user: card.user_id, key: card.user_id ?? card.id };
}
export class MeasurementApplication {
  constructor(
    private readonly uow: TrainingUnitOfWork,
    private readonly storage: FileStorage,
    private readonly uuid: () => string,
    private readonly maxBytes: number,
  ) {}
  private async write<T>(
    actor: M.Actor,
    client: string | null,
    id: string,
    work: (r: Repositories, target: { user: string | null; key: string }) => Promise<T>,
  ) {
    const initial = await this.uow.run([], (r) => subject(r, actor, client));
    return this.uow.run(
      [`measurement:${id}`, `measurements:${initial.key}`, ...(client ? [`card:${client}`] : [])],
      async (r) => {
        const target = await subject(r, actor, client);
        if (target.key !== initial.key)
          fail("conflict", "Client account changed; retry the request");
        return work(r, target);
      },
    );
  }
  private async view(r: Repositories, actor: M.Actor, m: M.Measurement) {
    const { user_id, trainer_client_id: _card, ...value } = m;
    void _card;
    const photos =
      user_id === actor.id
        ? (await r.measurements.photos(m.id)).map((p) => ({
            kind: p.kind,
            url: privatePhotoUrl(m.id, p.kind),
          }))
        : [];
    return { ...value, photos };
  }
  list(actor: M.Actor, client: string | null, limit: number, offset: number) {
    return this.uow.run([], async (r) => {
      const { key: user } = await subject(r, actor, client);
      const result = await r.measurements.list(user, client, limit, offset);
      return {
        items: await Promise.all(result.items.map((m) => this.view(r, actor, m))),
        total: result.total,
      };
    });
  }
  get(actor: M.Actor, id: string) {
    return this.uow.run([], async (r) => this.view(r, actor, await owned(r, actor, id)));
  }
  create(actor: M.Actor, input: M.MeasurementDraft, client: string | null = null) {
    if (!M.measurementFields.some((f) => input[f] !== null) && !input.custom_values.length)
      fail("validation_error", "At least one measurement field is required");
    const id = input.id ?? this.uuid();
    return this.write(actor, client, id, async (r, target) => {
      const existing = await r.measurements.get(id);
      if (existing) {
        if (
          existing.user_id !== target.user ||
          (!target.user && existing.trainer_client_id !== client)
        )
          fail("forbidden", "Measurement belongs to another user");
        return { value: await this.view(r, actor, existing), created: false };
      }
      const clash = await r.measurements.byDate(target.key, input.date);
      if (clash)
        fail("measurement_date_conflict", "A measurement for this date already exists", {
          existing_id: clash.id,
          date: input.date,
        });
      await r.measurements.create(
        target.user,
        { ...input, id },
        actor.id,
        target.user ? undefined : (client ?? undefined),
      );
      return { value: await this.view(r, actor, (await r.measurements.get(id))!), created: true };
    });
  }
  update(actor: M.Actor, id: string, input: M.MeasurementDraft, client: string | null = null) {
    return this.write(actor, client, id, async (r, target) => {
      const record = await r.measurements.get(id);
      if (
        !record ||
        record.user_id !== target.user ||
        (!target.user && record.trainer_client_id !== client)
      )
        fail("not_found", "Measurement not found");
      const clash = await r.measurements.byDate(target.key, input.date);
      if (clash && clash.id !== id)
        fail("measurement_date_conflict", "A measurement for this date already exists", {
          existing_id: clash.id,
          date: input.date,
        });
      await r.measurements.update(id, input);
      return this.view(r, actor, (await r.measurements.get(id))!);
    });
  }
  async remove(actor: M.Actor, id: string) {
    const keys = await this.uow.run(
      [`measurement:${id}`, `measurements:${actor.id}`],
      async (r) => {
        await owned(r, actor, id);
        const photos = await r.measurements.photos(id);
        await r.measurements.remove(id);
        return photos.map((p) => p.object_key);
      },
    );
    await Promise.allSettled(keys.map((key) => this.storage.delete(key)));
  }
  fields(actor: M.Actor, client: string | null) {
    return this.uow.run([], async (r) => {
      const target = await subject(r, actor, client);
      return r.measurements.fields(target.key);
    });
  }
  setField(actor: M.Actor, input: M.CustomField) {
    if (input.slot < 1 || input.slot > 3) fail("validation_error", "Slot must be between 1 and 3");
    return this.uow.run([`measurements:${actor.id}`], async (r) => {
      await r.measurements.setField(actor.id, input);
      return input;
    });
  }
  upload(actor: M.Actor, id: string, kind: M.PhotoKind, raw: Uint8Array, contentType: string) {
    return this.uow.run([`measurement:${id}`], async (r) => {
      await owned(r, actor, id);
      if (!["image/jpeg", "image/png", "image/webp"].includes(contentType))
        fail("validation_error", `Unsupported content type: ${contentType}`);
      if (raw.length > this.maxBytes) fail("validation_error", "File too large");
      const optimized = await this.storage.optimizeImage(raw, contentType);
      const key = `measurements/${id}/${kind}.${optimized.extension}`;
      await this.storage.putObject(key, optimized.data, optimized.contentType);
      await r.measurements.setPhoto(id, kind, key);
      return { kind, url: privatePhotoUrl(id, kind) };
    });
  }
  async photo(actor: M.Actor, id: string, kind: M.PhotoKind) {
    const key = await this.uow.run([], async (r) => {
      await owned(r, actor, id);
      const photo = (await r.measurements.photos(id)).find((p) => p.kind === kind);
      if (!photo) return fail("not_found", "Photo not found");
      return photo.object_key;
    });
    const object = await this.storage.getObject(key);
    if (!["image/jpeg", "image/png", "image/webp"].includes(object.contentType))
      return fail("not_found", "Photo not found");
    return object;
  }
  async removePhoto(actor: M.Actor, id: string, kind: M.PhotoKind) {
    const key = await this.uow.run([`measurement:${id}`], async (r) => {
      await owned(r, actor, id);
      const photo = (await r.measurements.photos(id)).find((p) => p.kind === kind);
      if (!photo) return fail("not_found", "Photo not found");
      await r.measurements.removePhoto(id, kind);
      return photo.object_key;
    });
    await this.storage.delete(key);
  }
}
