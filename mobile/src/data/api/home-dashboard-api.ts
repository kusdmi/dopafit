import type { HomeSelection, HomeSource } from '../home-dashboard';
import { uuidPattern } from '../../domain/identity';
import type { ServerAuthorization } from '../session';
import type { components, paths } from './schema';

type Summary = paths['/api/v1/analytics/dashboard']['get'];

export class HomeDashboardApi implements HomeSource {
  constructor(private readonly auth: ServerAuthorization) {}

  private async get<T>(path: `/api/v1/${string}`) {
    const { status, data } = await this.auth.request<T>(path);
    if (status !== 200 || data == null) throw new Error('home-read-unavailable');
    return data;
  }

  async summary({ metric, recordId, strengthId }: HomeSelection) {
    const query = {
      period: '1m', measurement_parameter: metric,
      ...(recordId && { record_exercise_id: recordId }),
      ...(strengthId && { strength_exercise_id: strengthId }),
    } satisfies NonNullable<Summary['parameters']['query']>;
    const summary = (parameters: typeof query) => this.get<Summary['responses'][200]['content']['application/json']>(
      `/api/v1/analytics/dashboard?${new URLSearchParams(parameters)}`);
    const [selected, defaults] = await Promise.all([
      summary(query),
      recordId && !strengthId ? summary({ period: '1m', measurement_parameter: metric }) : undefined,
    ]);
    // The API uses the record's exercise for an implicit chart. Keep the chart
    // on the overall best exercise when only the record selector changes.
    return { ...selected, strength_chart: defaults?.strength_chart ?? selected.strength_chart,
      defaultStrengthName: (defaults ?? selected).personal_record?.exercise_name };
  }

  async exercises() {
    return (await this.get<components['schemas']['StrengthExercisesOut']>('/api/v1/analytics/strength-exercises')).items;
  }

  async notifications(offset: number) {
    const page = await this.get<components['schemas']['NotificationPage']>(`/api/v1/notifications?limit=30&offset=${offset}`);
    return { ...page, items: page.items.map(({ payload, ...item }) => ({
      ...item, requestId: item.type === 'link_request' && typeof payload?.request_id === 'string'
        && uuidPattern.test(payload.request_id) ? payload.request_id : undefined,
    })) };
  }

  async markRead(id?: string) {
    const payload = id ? { notification_ids: [id] } satisfies components['schemas']['MarkReadRequest'] : undefined;
    const { status } = await this.auth.request(id ? '/api/v1/notifications/read' : '/api/v1/notifications/read-all', {
      method: 'POST',
      ...(payload && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
    });
    if (status !== 200) throw new Error('home-write-unavailable');
  }
}
