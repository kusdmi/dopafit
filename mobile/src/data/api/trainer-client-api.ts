import { uuidPattern } from '../../domain/identity';
import { isMeasurementDate } from '../../domain/measurements';
import { isAssignmentSource } from '../../domain/trainer-client';
import { ConnectionError, type ConnectionsSource } from '../trainer-client';
import type { ServerAuthorization } from '../session';
import { jsonBody } from './http';
import type { paths } from './schema';
import type { Profile, ProgramList } from './types';

type Requests = paths['/api/v1/link-requests'];
type LinkList = Requests['get']['responses'][200]['content']['application/json'];
type LinkBody = Requests['post']['requestBody']['content']['application/json'];
type Link = Requests['post']['responses'][201]['content']['application/json'];
type Decision = paths['/api/v1/link-requests/{request_id}/accept' | '/api/v1/link-requests/{request_id}/decline']['post']['responses'][200]['content']['application/json'];
type Clients = paths['/api/v1/clients']['get']['responses'][200]['content']['application/json'];
type Card = paths['/api/v1/clients/{client_id}']['get']['responses'][200]['content']['application/json'];
type Trainer = paths['/api/v1/clients/my-trainer']['get']['responses'][200]['content']['application/json'];
type Unlink = paths['/api/v1/clients/{client_id}/unlink']['post']['responses'][200]['content']['application/json'];
type Share = paths['/api/v1/programs/{program_id}/share']['post'];
type ShareBody = Share['requestBody']['content']['application/json'];
type ShareResult = Share['responses'][200]['content']['application/json'];

const malformed = (): never => { throw new ConnectionError('unavailable'); };
const writeMalformed = (): never => { throw new ConnectionError('ambiguous'); };
function failed(status: number, write = false, invite = false): never {
  throw new ConnectionError(status === 401 || status === 403 ? 'forbidden'
    : status === 409 ? 'conflict' : status === 422 || (invite && status === 404) ? 'rejected'
      : status === 404 ? 'revoked' : write ? 'ambiguous' : 'unavailable');
}

export class TrainerClientApi implements ConnectionsSource {
  constructor(private readonly auth: ServerAuthorization) {}

  protected async get<T>(path: `/api/v1/${string}`) {
    const { status, data } = await this.auth.request<T>(path, { cache: 'no-store' });
    if (status !== 200) failed(status);
    return data ?? malformed();
  }

  private async post<T>(path: `/api/v1/${string}`, expected: 200 | 201, body?: object, invite = false) {
    const { status, data, clientLimit } = await this.auth.request<T>(path, body ? jsonBody(body) : { method: 'POST' });
    if (status === 403 && clientLimit) throw new ConnectionError('client-limit');
    if (status !== expected) failed(status, true, invite);
    return data ?? writeMalformed();
  }

  async role() {
    const { user } = await this.get<Profile>('/api/v1/users/me');
    if (user?.id !== this.auth.owner.userId) throw new ConnectionError('forbidden');
    return user.role === 'trainer' || user.role === 'client' ? user.role : malformed();
  }

  async requests() {
    const rows = await this.get<LinkList>('/api/v1/link-requests');
    if (!Array.isArray(rows)) return malformed();
    return rows.map((row: LinkList[number]) => {
      const { id, direction, status } = row;
      if (!uuidPattern.test(id) || (direction !== 'incoming' && direction !== 'outgoing')
          || (status !== 'pending' && status !== 'accepted' && status !== 'declined' && status !== 'cancelled')) return malformed();
      // The recipient may see who explicitly reached out. No client directory,
      // contact exposure or historical names retained after settlement.
      const sender = direction === 'incoming' && status === 'pending' && typeof row.counterpart?.name === 'string'
        ? row.counterpart.name : undefined;
      return { id, direction, status, sender,
        createdAt: Number.isFinite(Date.parse(row.created_at)) ? row.created_at : undefined };
    });
  }

  async clients() {
    const { items } = await this.get<Clients>('/api/v1/clients');
    if (!Array.isArray(items)) return malformed();
    return items.filter((row: Clients['items'][number]) => row.client_user_id !== null || row.status === 'unlinked').map((row: Clients['items'][number]) => {
      const { id, status } = row;
      if (!uuidPattern.test(id) || (status !== 'unlinked' && (!row.client_user_id || !uuidPattern.test(row.client_user_id)))
          || (status !== 'active' && status !== 'archived' && status !== 'unlinked')) return malformed();
      return { id, status, name: status === 'active' && typeof row.display_name === 'string' ? row.display_name : undefined };
    });
  }

  async activeClient(cardId: string, allowManaged = false) {
    if (!uuidPattern.test(cardId)) throw new ConnectionError('revoked');
    const card = await this.get<Card>(`/api/v1/clients/${cardId}`);
    if (card.id !== cardId || card.status !== 'active' || !(card.client_user_id === null ? allowManaged : uuidPattern.test(card.client_user_id))) {
      throw new ConnectionError('revoked');
    }
    if (typeof card.display_name !== 'string' || !isMeasurementDate(card.start_date)
        || !Number.isSafeInteger(card.workout_count) || card.workout_count < 0) return malformed();
    const { items } = await this.get<Clients>('/api/v1/clients');
    if (!Array.isArray(items) || !items.some((row) => row.id === cardId && row.status === 'active' && row.client_user_id === card.client_user_id))
      throw new ConnectionError('revoked');
    return { cardId, accountId: card.client_user_id, name: card.display_name, since: card.start_date, workoutCount: card.workout_count };
  }

  async trainer() {
    const { trainer } = await this.get<Trainer>('/api/v1/clients/my-trainer');
    if (trainer === null) return null;
    if (!trainer || !uuidPattern.test(trainer.card_id)) return malformed();
    return { id: trainer.card_id, name: typeof trainer.full_name === 'string' && trainer.full_name.trim() || 'Тренер',
      since: isMeasurementDate(trainer.linked_since) ? trainer.linked_since : undefined,
      phone: typeof trainer.phone === 'string' ? trainer.phone : undefined };
  }

  async programs() {
    const rows = await this.get<ProgramList>('/api/v1/programs?standard=false');
    if (!Array.isArray(rows)) return malformed();
    return rows.filter((p: ProgramList[number]) => isAssignmentSource({ id: p.id, standard: p.is_standard,
      received: p.is_received, forClient: p.for_client_id, updatedAt: p.updated_at }))
      .map((p: ProgramList[number]) => ({ id: p.id, name: p.name, updatedAt: p.updated_at }));
  }

  async invite(query: string) {
    const row = await this.post<Link>('/api/v1/link-requests', 201, { query } satisfies LinkBody, true);
    if (!uuidPattern.test(row.id) || row.direction !== 'outgoing' || row.status !== 'pending') writeMalformed();
  }

  async decide(id: string, action: 'accept' | 'decline') {
    const row = await this.post<Decision>(`/api/v1/link-requests/${id}/${action}`, 200);
    if (row.id !== id || row.direction !== 'incoming' || row.status !== (action === 'accept' ? 'accepted' : 'declined')) writeMalformed();
  }

  async cancel(id: string) {
    const { status } = await this.auth.request(`/api/v1/link-requests/${id}`, { method: 'DELETE' });
    if (status !== 204) failed(status, true);
  }

  async unlink(id: string) {
    if ((await this.post<Unlink>(`/api/v1/clients/${id}/unlink`, 200)).ok !== true) writeMalformed();
  }

  async assign(programId: string, clientId: string, booking?: ShareBody['calendar_event']) {
    const copy = await this.post<ShareResult>(`/api/v1/programs/${programId}/${booking ? 'share-booking' : 'share'}`, 200, { client_id: clientId, ...(booking && { calendar_event: booking }) } satisfies ShareBody);
    if (!uuidPattern.test(copy.id) || copy.id === programId || copy.is_received !== true || copy.is_standard !== false) return writeMalformed();
    return copy.id;
  }
}
