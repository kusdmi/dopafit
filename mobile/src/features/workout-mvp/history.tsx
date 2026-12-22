import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import type { OfflineWorkoutFlow } from '../../data/offline-workout';
import type { WorkoutHistoryView } from '../../data/workout-history';
import { uuidPattern } from '../../domain/identity';
import { isMeasurementDate } from '../../domain/measurements';
import type { TrainerSubject, WorkoutReceipt } from '../../domain/personal-workout';
import type { HistoricalEdit, JournalEntry, JournalFilter, JournalPage, JournalSet } from '../../domain/workout-journal';
import { ReadStatus, useFresh, useServerAction } from '../trainer-workspace/state';
import { trainerClientRoute, trainingAnalyticsRoute, useWorkout, workoutSummaryRoute } from './runtime';
import { Action, Card, Copy, Empty, Field, formatElapsed, formatVolume, Loading, Status, styles } from './ui';

export const delivery: Record<NonNullable<WorkoutHistoryView['delivery']>, string> = {
  pending: 'Ожидает отправки', in_flight: 'Отправляется', retry_wait: 'Ожидает повторной отправки',
  needs_auth: 'Для отправки нужно войти', acked: 'Подтверждено сервером',
  workout_exists: 'Уже есть на сервере · эта отправка не подтверждена',
  conflict: 'Конфликт с сервером · отправка не подтверждена', unknown_outcome: 'Результат отправки неизвестен',
  blocked: 'Отправка заблокирована', cancelled: 'Отправка отменена',
};

export function HistoryScreen() {
  const { clientId, sessionId } = useLocalSearchParams<{ clientId?: string; sessionId?: string }>();
  const { authorized } = useWorkout();
  if (clientId === undefined) return typeof sessionId === 'string' && uuidPattern.test(sessionId) ? <>
    <Copy kind="title">Результаты тренировки</Copy>
    <Action label="Весь журнал" href="/workout/history" />
    {authorized ? <PerformedSets id={sessionId} /> : <Copy>Для загрузки результатов нужна связь и вход в аккаунт.</Copy>}
  </> : <Journal />;
  if (typeof clientId !== 'string') return <Card><Copy>Карточка недоступна.</Copy></Card>;
  return <>
    <Action href={trainerClientRoute(clientId)} label="К карточке клиента" />
    {authorized ? <ClientJournal key={clientId} id={clientId} /> : <Card><Copy>Подтвердите доступ к карточке онлайн.</Copy></Card>}
  </>;
}

function ClientJournal({ id }: { id: string }) {
  const { flow } = useWorkout();
  const load = useCallback(() => flow.trainerSubject(id), [flow, id]);
  const { state, reload } = useFresh(flow.access, load);
  return <>
    <ReadStatus state={state} label="Проверяем доступ к журналу…" />
    {state.kind === 'error' && <Action label="Проверить доступ" onPress={reload} />}
    {state.kind === 'ready' && <Journal subject={state.value} />}
  </>;
}

function Journal({ subject }: { subject?: TrainerSubject }) {
  const { flow, authorized, online } = useWorkout();
  const [filter, setFilter] = useState<JournalFilter>({});
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const valid = (!from || isMeasurementDate(from)) && (!to || isMeasurementDate(to)) && (!from || !to || from <= to);
  const load = useCallback(() => authorized ? flow.journal(filter, undefined, subject) : Promise.resolve(undefined), [flow, filter, authorized, subject]);
  const remote = useFresh(flow.access, load);
  const [rows, setRows] = useState<readonly WorkoutHistoryView[]>();
  const [failed, setFailed] = useState(false);
  const wake = useRef<() => void>(undefined);
  useEffect(() => {
    const observation = flow.observeHistory((value) => { setRows(value); setFailed(false); }, () => setFailed(true), subject);
    wake.current = observation.wake;
    const app = AppState.addEventListener('change', (next) => { if (next === 'active') observation.wake(); });
    const timer = setInterval(observation.wake, 1_000);
    observation.wake();
    return () => { observation.stop(); app.remove(); clearInterval(timer); wake.current = undefined; };
  }, [flow, subject]);
  useEffect(() => { wake.current?.(); }, [authorized]);
  const filtered = rows?.filter((row) => {
    if (!filter.from && !filter.to) return true;
    const date = row.localDate ?? row.finishedAt?.slice(0, 10);
    return !!date && (!filter.from || date >= filter.from) && (!filter.to || date <= filter.to);
  });
  const server = authorized && remote.state.kind === 'ready' ? remote.state.value : undefined;
  return <>
    <Copy kind="title">{subject ? 'Журнал тренировок клиента' : 'История тренировок'}</Copy>
    <Card>
      <Copy kind="muted">Тренировки с календарными событиями и без них. Записи, ожидающие отправки, отмечены отдельно.</Copy>
      <View style={styles.inputs}>
        <Field label="Дата с (ГГГГ-ММ-ДД)" value={from} onChangeText={setFrom} maxLength={10} invalid={!valid} />
        <Field label="Дата по (ГГГГ-ММ-ДД)" value={to} onChangeText={setTo} maxLength={10} invalid={!valid} />
      </View>
      {!valid && <Copy kind="error">Проверьте даты и порядок периода.</Copy>}
      <View style={styles.row}>
        <Action label="Применить период" disabled={!valid} onPress={() => setFilter({ from: from || undefined, to: to || undefined })} />
        <Action label="Весь журнал" onPress={() => { setFrom(''); setTo(''); setFilter({}); }} />
        {authorized && <Action label="Обновить историю сервера" onPress={remote.reload} disabled={remote.state.kind === 'loading'} />}
      </View>
      {authorized ? <ReadStatus state={remote.state} label="Загружаем историю сервера…" />
        : <Copy kind="muted">{online ? 'Подтвердите подключение для просмотра истории сервера.' : 'Без сети доступна только история устройства.'}</Copy>}
      {authorized && <Action label="Графики тренировок" href={trainingAnalyticsRoute(subject?.cardId)} />}
    </Card>
    {failed && <Card><Copy kind="error">Не удалось обновить локальную историю.</Copy><Action label="Повторить" onPress={() => wake.current?.()} /></Card>}
    {!rows && !failed && <Loading label="Читаем историю…" />}
    {filtered && !failed && (!subject || server) && <JournalPages key={JSON.stringify(filter)} first={server} filter={filter}
      local={filtered} subject={subject} reload={remote.reload} />}
  </>;
}

function JournalPages({ first, filter, local, subject, reload }: { first?: JournalPage; filter: JournalFilter;
  local: readonly WorkoutHistoryView[]; subject?: TrainerSubject; reload(): void }) {
  const { flow } = useWorkout();
  const [loaded, setLoaded] = useState<{ root: JournalPage; pages: JournalPage[] }>();
  const [busy, setBusy] = useState(false);
  const [errorOn, setErrorOn] = useState<JournalPage>();
  const lock = useRef(false);
  const pages = first && loaded?.root === first ? loaded.pages : [];
  const next = (pages.at(-1) ?? first)?.next;
  async function more() {
    if (lock.current || !first || !next) return;
    lock.current = true; setBusy(true); setErrorOn(undefined);
    try {
      const page = await flow.journal(filter, next, subject);
      if (flow.isCurrent()) setLoaded({ root: first, pages: [...pages, page] });
    } catch {
      if (flow.isCurrent()) { if (subject) reload(); else setErrorOn(first); }
    } finally { lock.current = false; if (flow.isCurrent()) setBusy(false); }
  }
  return <>
    <JournalRows local={local} server={first && [first, ...pages].flatMap((page) => page.items)} subject={subject} />
    {first && first === errorOn && <Copy kind="error">Не удалось загрузить следующую страницу.</Copy>}
    {next && <Action label="Следующая страница" onPress={() => void more()} disabled={busy} />}
  </>;
}

function JournalRows({ local, server, subject }: { local: readonly WorkoutHistoryView[]; server?: JournalEntry[]; subject?: TrainerSubject }) {
  const { authorized, flow, online, accountCalendar } = useWorkout();
  const localSummary = useCallback((id: string) => flow.serverSummary(id), [flow]);
  const rows = new Map<string, { local?: WorkoutHistoryView; server?: JournalEntry }>();
  server?.forEach((remote) => rows.set(remote.id, { server: remote }));
  local.forEach((row) => rows.set(row.sessionId, { ...rows.get(row.sessionId), local: row }));
  const date = (row: { local?: WorkoutHistoryView; server?: JournalEntry }) => row.server?.date ?? row.local?.localDate ?? '';
  return <>
    {!rows.size && (server || !authorized) && <Empty title="Нет завершённых тренировок" description="Здесь появятся завершённые тренировки за выбранный период." />}
    {[...rows].sort(([a, left], [b, right]) => date(right).localeCompare(date(left)) || b.localeCompare(a)).map(([id, { local: row, server: remote }]) =>
    <Card key={id} testID={`mvp-history-${id}`}>
      <Copy kind="heading" testID="mvp-history-date">{remote?.date ?? row?.localDate ?? 'Дата не сохранена'}</Copy>
      {remote && <Copy>{remote.programName} · {remote.dayName} · №{remote.sequence}</Copy>}
      {row?.integrity === 'ok' && <Action tone="quiet" href={workoutSummaryRoute(id, subject?.cardId)} label="Итоги тренировки" />}
      {row ? <>
        {row.totals && <>
          <Copy kind="eyebrow">ЛОКАЛЬНЫЕ ИТОГИ</Copy>
          <Copy testID="mvp-local-totals">{row.totals.sets} подх. · {row.totals.reps} повт. · {formatVolume(row.totals.volumeKg)} кг × повт.</Copy>
          <Copy>Упражнений по плану: {row.totals.completedExercises} · {formatElapsed(row.totals.durationSeconds)}</Copy>
        </>}
        <Status tone={row.delivery === 'acked' ? 'success' : row.integrity !== 'ok' || row.delivery === 'conflict' ? 'error' : 'warning'} testID="mvp-delivery">
          {row.delivery ? delivery[row.delivery] : 'Не удалось проверить целостность записи'}
          {row.delivery === 'acked' && ` · №${row.server.seqNumber}`}
        </Status>
        {row.delivery !== 'acked' && remote && <Copy kind="muted" testID="mvp-server-id-match">
          На сервере есть тренировка с тем же ID. Это не подтверждение локальной отправки.
        </Copy>}
        {row.delivery === 'acked' && (authorized ? <>
          {!subject && <OnlineSummary sessionId={id} receipt={row.server} load={localSummary} />}
          <SessionDetails id={id} subject={subject} />
        </> : <>
          <ServerStats title="Данные при подтверждении" duration={row.server.durationSeconds} rest={row.server.avgRestSeconds} exercises={row.server.exercises} />
          <Copy kind="muted">{online ? 'Для обновления сводки подтвердите вход.' : 'Без сети показана сохранённая сводка.'}</Copy>
        </>)}
      </> : <>
        <Copy testID="mvp-server-origin">Серверная запись</Copy>
        {!subject && <OnlineSummary sessionId={id} load={accountCalendar.summary} />}
        <SessionDetails id={id} subject={subject} />
      </>}
    </Card>)}
  </>;
}

function SessionDetails({ id, subject }: { id: string; subject?: TrainerSubject }) {
  const [open, setOpen] = useState(false);
  return <>
    <Action label={open ? 'Скрыть подходы' : 'Показать подходы'} onPress={() => setOpen(!open)} />
    {open && <PerformedSets id={id} subject={subject} />}
  </>;
}

function PerformedSets({ id, subject }: { id: string; subject?: TrainerSubject }) {
  const { flow } = useWorkout();
  const load = useCallback(() => flow.journalDetail(id, subject), [flow, id, subject]);
  const fresh = useFresh(flow.access, load);
  const { state, reload } = fresh;
  const { run, notice, busy } = useServerAction(fresh);
  return <>
    {notice && <Copy kind="error">{notice}</Copy>}
    <ReadStatus state={state} label="Загружаем подходы…" />
    {state.kind === 'error' && <Action label="Повторить загрузку подходов" onPress={reload} />}
    {!busy && state.kind === 'ready' && (!state.value.sets.length ? <Copy>Нет записанных подходов.</Copy>
      : state.value.sets.map((set) => <HistoricalSet key={set.id} set={set} clientId={subject?.cardId}
        save={(values) => void run(() => flow.changeHistoricalSet({ set, values }, subject))} />))}
  </>;
}

function HistoricalSet({ set, clientId, save }: { set: JournalSet; clientId?: string; save(values: HistoricalEdit['values']): void }) {
  const [mode, setMode] = useState<'edit' | 'delete'>();
  const [reps, setReps] = useState(String(set.reps));
  const [weight, setWeight] = useState(String(set.weight));
  const kg = Number(weight.replace(',', '.'));
  const valid = /^\d+$/.test(reps.trim()) && Number(reps) > 0 && Number(reps) <= 999 && /^\d+(?:[.,]\d{1,2})?$/.test(weight.trim()) && kg <= 2000;
  return <View testID={`journal-set-${set.id}`}>
    <Copy>{set.name || 'Упражнение'} · {set.reps} повт. × {set.weight} кг</Copy>
    {set.canEdit && (mode ? <>
      {mode === 'edit' ? <>
        <Field label="Повторы в истории" value={reps} onChangeText={setReps} keyboardType="number-pad" maxLength={3} />
        <Field label="Вес в истории, кг" value={weight} onChangeText={setWeight} keyboardType="decimal-pad" maxLength={7} />
        <Action label="Сохранить исторический подход" disabled={!valid} onPress={() => save({ reps: Number(reps), weight: kg })} />
      </> : <Action label="Подтвердить удаление подхода" tone="danger" onPress={() => save(null)} />}
      <Action label="Отмена" onPress={() => setMode(undefined)} />
    </> : <View style={styles.row}>
      <Action label="Изменить исторический подход" onPress={() => setMode('edit')} />
      <Action label="Удалить исторический подход" tone="danger" onPress={() => setMode('delete')} />
    </View>)}
    <Action href={{ pathname: '/workout/exercise-history', params: { kind: 'variant', id: set.variantId, from: 'history', ...(clientId && { clientId }) } }} label="История варианта" />
    {set.exerciseId && <Action href={{ pathname: '/workout/exercise-history', params: { kind: 'exercise', id: set.exerciseId, from: 'history', ...(clientId && { clientId }) } }} label="История упражнения" />}
  </View>;
}

type ConfirmedRow = Extract<WorkoutHistoryView, { delivery: 'acked' }>;
type Summary = Awaited<ReturnType<OfflineWorkoutFlow['serverSummary']>>;

function OnlineSummary({ sessionId, receipt, load }: { sessionId: string; receipt?: ConfirmedRow['server']; load: (id: string) => Promise<Summary> }) {
  const { flow } = useWorkout();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; value: Summary | 'error' }>();
  useEffect(() => {
    if (!attempt) return;
    let live = true;
    const show = (value: Summary | 'error') => { if (live && flow.isCurrent()) setResult({ attempt, value }); };
    void load(sessionId).then(show, () => show('error'));
    return () => { live = false; };
  }, [flow, load, sessionId, attempt]);
  const value = result?.attempt === attempt ? result.value : undefined;
  const current = value !== 'error' ? value : undefined;
  const loading = attempt > 0 && !value;
  return <>
    {current ? <ServerStats title="Текущая сводка сервера" duration={current.duration_seconds} rest={current.avg_rest_seconds} exercises={current.exercises} />
      : receipt && <ServerStats title="Данные при подтверждении" duration={receipt.durationSeconds} rest={receipt.avgRestSeconds} exercises={receipt.exercises} />}
    {value === 'error' && <Copy kind="error">Не удалось обновить сводку сервера.</Copy>}
    {loading && <Loading label="Загружаем сводку…" />}
    <Action label={receipt || current ? 'Обновить сводку сервера' : 'Загрузить сводку сервера'} disabled={loading} onPress={() => setAttempt((n) => n + 1)} />
  </>;
}

function ServerStats({ title, duration, rest, exercises }: {
  title: string; duration: number; rest: number | null; exercises: WorkoutReceipt['exercises'];
}) {
  const stat = ({ value, delta }: WorkoutReceipt['exercises'][number]['min']) =>
    `${value} кг${delta == null ? '' : ` (${delta > 0 ? '+' : ''}${delta})`}`;
  return <>
    <Copy kind="heading" testID="mvp-server-results">{title}</Copy>
    <Copy>Длительность: {formatElapsed(duration)}</Copy>
    <Copy>Средний отдых: {rest == null ? 'нет данных' : formatElapsed(rest)}</Copy>
    {exercises.map(({ name, min, avg, max }, i) => <Copy key={`${i}:${name}`}>
      {name} · мин. {stat(min)} · сред. {stat(avg)} · макс. {stat(max)}
    </Copy>)}
  </>;
}
