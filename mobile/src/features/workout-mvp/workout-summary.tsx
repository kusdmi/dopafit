import { useLocalSearchParams } from 'expo-router';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import type { WorkoutHistoryView } from '../../data/workout-history';
import { uuidPattern } from '../../domain/identity';
import type { TrainerSubject, WorkoutReceipt } from '../../domain/personal-workout';
import { dateLabel } from '../../domain/measurements';
import { AccountRouteContext } from '../account-settings/shared';
import { useFresh } from '../trainer-workspace/state';
import { delivery } from './history';
import { HomeHeader } from './home-ui';
import { clientHistoryRoute, historyRoute, homeRoute, measurementsRoute, useWorkout } from './runtime';
import { space, type, usePalette } from './theme';
import { Action, Card, Copy, Empty, Loading, Status, styles } from './ui';

const duration = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

export function WorkoutSummaryScreen() {
  const { sessionId, clientId } = useLocalSearchParams<{ sessionId?: string; clientId?: string }>();
  return <>
    <HomeHeader title="Итоги тренировки" />
    {typeof sessionId !== 'string' || !uuidPattern.test(sessionId) || clientId !== undefined && (typeof clientId !== 'string' || !uuidPattern.test(clientId))
      ? <Empty title="Итоги недоступны" /> : clientId ? <ClientSummary key={clientId + sessionId} clientId={clientId} id={sessionId} />
        : <Summary key={sessionId} id={sessionId} />}
  </>;
}

function ClientSummary({ clientId, id }: { clientId: string; id: string }) {
  const { flow, authorized } = useWorkout();
  const load = useCallback(() => authorized ? flow.trainerSubject(clientId) : Promise.resolve(undefined), [authorized, flow, clientId]);
  const { state, reload } = useFresh(flow.access, load);
  if (!authorized) return <LocalClientCompletion id={id} clientId={clientId} />;
  if (state.kind === 'error') return <Empty title="Не удалось проверить доступ к итогам"><Action label="Повторить" onPress={reload} /></Empty>;
  return state.kind === 'ready' && state.value ? <Summary id={id} subject={state.value} /> : <Loading label="Проверяем доступ к итогам…" />;
}

function LocalClientCompletion({ id, clientId }: { id: string; clientId: string }) {
  const { flow, online } = useWorkout();
  const load = useCallback(() => flow.localClientCompletion(id, clientId), [flow, id, clientId]);
  const { state, reload } = useFresh(flow.access, load);
  if (state.kind === 'loading') return <Loading label="Проверяем сохранение…" />;
  if (state.kind === 'error') return <Empty title="Не удалось проверить сохранение"><Action label="Повторить" onPress={reload} /></Empty>;
  const status = state.kind === 'ready' ? state.value?.delivery : undefined;
  const pending = status === 'pending' || status === 'in_flight' || status === 'retry_wait' || status === 'needs_auth';
  return <Card testID="client-finish-confirmation">
    {status && <>
      <Copy kind="heading">Сохранено на устройстве</Copy>
      <Status testID="mvp-delivery">{delivery[status]}</Status>
    </>}
    {!online && pending && <Copy>Отправка продолжится после восстановления связи и входа.</Copy>}
    <Copy kind="muted">Итоги клиента доступны после проверки доступа онлайн.</Copy>
    <Action label="На главную" href={homeRoute} />
  </Card>;
}

function Summary({ id, subject }: { id: string; subject?: TrainerSubject }) {
  const { flow, authorized, online, exportWorkoutSummary } = useWorkout();
  const context = useContext(AccountRouteContext);
  const account = context?.account;
  const c = usePalette();
  const [row, setRow] = useState<WorkoutHistoryView | null>();
  const [invalid, setInvalid] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [exportNotice, setExportNotice] = useState<string>();
  const exportLock = useRef(false);
  const wake = useRef<() => void>(undefined);
  const subscription = useCallback(() => authorized && account ? account.read('subscription') : Promise.resolve(undefined), [authorized, account]);
  const { state: entitlement } = useFresh(flow.access, subscription);
  const subscriptionStatus = authorized && entitlement.kind === 'ready' ? entitlement.value : undefined;
  const averageRest = subscriptionStatus?.entitlements?.features?.average_rest ?? subscriptionStatus?.is_active;
  const canShare = subscriptionStatus?.entitlements?.features?.share_results ?? subscriptionStatus?.is_active;
  useEffect(() => {
    const reader = flow.observeHistory((rows) => { setRow(rows.find((item) => item.sessionId === id) ?? null); setInvalid(false); },
      () => setInvalid(true), subject);
    wake.current = reader.wake;
    const active = AppState.addEventListener('change', (status) => { if (status === 'active') reader.wake(); });
    const tick = setInterval(reader.wake, 1_000);
    reader.wake();
    return () => { reader.stop(); active.remove(); clearInterval(tick); wake.current = undefined; };
  }, [flow, id, subject]);
  useEffect(() => { wake.current?.(); }, [authorized]);
  const server = row?.delivery === 'acked' ? row.server : undefined;
  const journal = subject ? clientHistoryRoute(subject.cardId) : historyRoute;
  if (invalid) return <Empty title="Не удалось прочитать итоги"><Action label="Повторить" onPress={() => wake.current?.()} /></Empty>;
  if (row === undefined) return <Loading label="Читаем итоги…" />;
  if (!row?.totals) return <Empty title="Итоги недоступны"><Action label="Открыть журнал" href={journal} /></Empty>;
  return <>
    <Card testID={`mvp-history-${id}`}>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Copy kind="heading">{server ? `Тренировка № ${server.seqNumber}` : 'Тренировка сохранена'}</Copy>
        <Status tone={server ? 'success' : row.delivery ? 'warning' : 'error'} testID="mvp-delivery">
          {row.delivery ? delivery[row.delivery] : 'Не удалось проверить запись'}
        </Status>
      </View>
      {row.localDate && <Copy kind="muted" testID="mvp-history-date">{dateLabel(row.localDate)}</Copy>}
      {!online && <Copy kind="muted">Показаны итоги, сохранённые на устройстве.</Copy>}
      <Copy kind="muted" testID="mvp-local-totals">{row.totals.sets} подх. · {row.totals.reps} повт. · {row.totals.volumeKg} кг × повт.</Copy>
    </Card>
    <View style={[styles.row, { flexWrap: 'nowrap' }]}>
      <Card style={{ flex: 1, minWidth: 0 }}><Copy kind="muted">Длительность</Copy>
        <Copy kind="heading">{duration(server?.durationSeconds ?? row.totals.durationSeconds)}</Copy></Card>
      <Card style={{ flex: 1, minWidth: 0 }}><Copy kind="muted">Средний отдых</Copy>
        {averageRest ? <Copy kind="heading">{server?.avgRestSeconds == null ? '—' : duration(server.avgRestSeconds)}</Copy>
          : <Copy kind="muted">{authorized && entitlement.kind === 'loading' ? 'Проверяем доступ…' : !authorized || entitlement.kind === 'error'
            ? 'Доступ не подтверждён' : 'Доступно в Premium'}</Copy>}
      </Card>
    </View>
    {!!server?.exercises.length && <>
      <Copy kind="heading">Статистика упражнений</Copy>
      {server.exercises.map((exercise, index) => <Card key={index}>
        <Copy kind="heading">{exercise.name}</Copy>
        <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'nowrap', gap: space.sm }]}>
          {(['max', 'avg', 'min'] as const).map((kind) => <View key={kind} style={{ flex: 1 }}>
            <Copy kind="eyebrow">{kind.toUpperCase()}</Copy>
            <Copy>{exercise[kind].value} кг</Copy>
            {exercise[kind].delta != null && <Text style={[type.caption, { color: (exercise[kind].delta ?? 0) < 0 ? c.danger : c.success }]}>
              {deltaLabel(exercise[kind])}
            </Text>}
          </View>)}
        </View>
      </Card>)}
    </>}
    {!server && (row.delivery === 'pending' || row.delivery === 'in_flight' || row.delivery === 'retry_wait') &&
      <Copy kind="muted">Серверная статистика появится после подтверждения отправки.</Copy>}
    {exportNotice && <Copy kind="muted">{exportNotice}</Copy>}
    <View style={styles.row}>
      {!subject && <Action label="Сделать замеры" href={measurementsRoute()} />}
      {!subject && exportWorkoutSummary && <Action label="Поделиться" busy={sharing} disabled={!server || !canShare}
        onPress={() => {
          if (!server || !canShare || exportLock.current || !flow.isCurrent()) return;
          exportLock.current = true;
          setSharing(true); setExportNotice(undefined);
          const lines = [`Длительность · ${duration(server.durationSeconds)}`,
            ...(!averageRest || server.avgRestSeconds == null ? [] : [`Средний отдых · ${duration(server.avgRestSeconds)}`]),
            ...server.exercises.map((item) => `${item.name} · max ${item.max.value} кг · avg ${item.avg.value} кг · min ${item.min.value} кг`)];
          void exportWorkoutSummary({ title: 'Итоги тренировки', caption: `Тренировка № ${server.seqNumber}`, lines }, flow.isCurrent)
            .then((result) => { if (flow.isCurrent() && result === 'saved') setExportNotice('PNG сохранён в загрузки.'); },
              () => { if (flow.isCurrent()) setExportNotice('Не удалось подготовить PNG. Попробуйте ещё раз.'); })
            .finally(() => { exportLock.current = false; if (flow.isCurrent()) setSharing(false); });
        }} />}
      <Action label="Открыть журнал" href={journal} />
    </View>
    <Action label="На главную" tone="primary" href={homeRoute} replace />
  </>;
}

function deltaLabel(stat: WorkoutReceipt['exercises'][number]['min']) {
  return (stat.delta != null && stat.delta > 0 ? '+' : '') + stat.delta + ' кг';
}
