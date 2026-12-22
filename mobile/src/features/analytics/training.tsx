import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { MeasurementClient } from '../../data/measurements';
import { localDate } from '../../domain/measurements';
import type { TrainerSubject } from '../../domain/personal-workout';
import type { JournalFilter, TrainingAnalytics, TrainingPoint, TrainingSeries } from '../../domain/workout-journal';
import { layout, ScopeTabs } from '../measurements/controls';
import { useFresh } from '../trainer-workspace/state';
import { HomeSheet } from '../workout-mvp/home-ui';
import { clientHistoryRoute, historyRoute, useWorkout } from '../workout-mvp/runtime';
import { radius, space, usePalette } from '../workout-mvp/theme';
import { Action, Card, Copy, Divider, Empty, Field, Loading, Status } from '../workout-mvp/ui';
import { analyticNumber, AnalyticsLimit, AnalyticsPeriod, AnalyticsSelector, AnalyticsToggle, AnalyticsToggles } from './analytics-ui';
import { SeriesChart } from './series-chart';

type Option = { id: string; name: string };
type Selector = 'program' | 'day' | 'exercise';
const selectorNames = { program: 'программу', day: 'день', exercise: 'упражнение' };
const all: Record<Selector, string> = { program: 'Все программы', day: 'Все дни', exercise: 'Все упражнения' };
type Metric = 'weight' | 'reps' | 'sets';
const options = [
  { key: 'weight', label: 'Вес', caption: 'Средний вес, кг', summary: 'Средний вес', unit: 'кг', tone: 'graphic' },
  { key: 'reps', label: 'Повторения', caption: 'Средние повторения за подход', summary: 'Среднее повторений', unit: '', tone: 'info' },
  { key: 'sets', label: 'Подходы', caption: 'Подходы за день', summary: 'Среднее подходов за день', unit: 'подх.', tone: 'success' },
] as const;
const defaultFrom = () => { const date = new Date(); date.setDate(date.getDate() - 29); return localDate(date); };

export function TrainingAnalyticsScreen({ client }: { client?: MeasurementClient }) {
  const { flow, authorized, online } = useWorkout();
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(localDate);
  const [mode, setMode] = useState<'program' | 'exercise'>('program');
  const [program, setProgram] = useState<Option>();
  const [day, setDay] = useState<Option>();
  const [exercise, setExercise] = useState<Option>();
  const [selector, setSelector] = useState<Selector>();
  const [metrics, setMetrics] = useState<Metric[]>(['weight']);
  const programId = mode === 'program' ? program?.id : undefined;
  const dayId = mode === 'program' ? day?.id : undefined;
  const exerciseId = mode === 'exercise' ? exercise?.id : undefined;
  const valid = from <= to;
  const clientId = client?.id;
  const accountId = client?.accountId;
  const subject: TrainerSubject | undefined = client ? { kind: 'trainer-client', cardId: client.id, accountId: client.accountId } : undefined;
  const fetch = useCallback(async () => {
    if (!authorized || !valid) return;
    const target: TrainerSubject | undefined = clientId === undefined || accountId === undefined ? undefined
      : { kind: 'trainer-client', cardId: clientId, accountId };
    return flow.trainingAnalytics({ from, to, programId, dayId, exerciseId }, target);
  }, [authorized, valid, flow, from, to, programId, dayId, exerciseId, clientId, accountId]);
  const { state, reload } = useFresh(flow.access, fetch);
  const result = authorized && valid && state.kind === 'ready' ? state.value : undefined;
  const ready = !!result && result.range.from <= result.range.to;
  const period = result?.range ?? { from, to };

  function select(kind: Selector, value?: Option) {
    if (kind === 'program') { setProgram(value); setDay(undefined); }
    else if (kind === 'day') setDay(value);
    else setExercise(value);
    setSelector(undefined);
  }
  function toggle(metric: Metric) {
    setMetrics((current) => current.includes(metric) && current.length > 1 ? current.filter((key) => key !== metric)
      : current.includes(metric) ? current : [...current, metric]);
  }

  return <>
    <ScopeTabs label="Разрез тренировок" joined options={[
      { label: 'По программе/дню', selected: mode === 'program', action: () => setMode('program') },
      { label: 'По упражнению', selected: mode === 'exercise', action: () => setMode('exercise') },
    ]} />
    <AnalyticsPeriod from={from} to={to} changeFrom={setFrom} changeTo={setTo} />
    {mode === 'program' ? <>
      <AnalyticsSelector label="Программа" value={program?.name ?? all.program} open={() => setSelector('program')} disabled={!ready} />
      {program && <AnalyticsSelector label="День" value={day?.name ?? all.day} open={() => setSelector('day')} disabled={!ready} />}
    </> : <AnalyticsSelector label="Упражнение" value={exercise?.name ?? all.exercise} open={() => setSelector('exercise')} disabled={!authorized || !valid} />}
    <AnalyticsToggles label="Значения для сравнения">{options.map(({ key, label }) =>
      <AnalyticsToggle key={key} label={label} selected={metrics.includes(key)} stretch onPress={() => toggle(key)} />)}
    </AnalyticsToggles>
    {!authorized && <Status tone="warning">{online ? 'Подтвердите вход для загрузки графиков.' : 'Графики тренировок доступны онлайн.'}</Status>}
    {authorized && valid && state.kind === 'loading' && <Loading label={client ? 'Проверяем доступ и загружаем графики…' : 'Загружаем графики…'} />}
    {authorized && valid && state.kind === 'error' && <Empty title={client ? 'Данные клиента недоступны' : 'Не удалось загрузить графики'} description={state.message}>
      <Action label="Повторить загрузку" onPress={reload} />
    </Empty>}
    {result && <>
      <AnalyticsLimit range={result.range} />
      {ready && (result.exercises.length ? result.exercises : result.points.length ? [{ ...result, id: 'all', name: exercise?.name ?? 'Нагрузка за период' }] : [])
        .map((group) => <TrainingCard key={[group.id, from, to, programId, dayId, exerciseId].join(':')} name={group.name} series={group} metrics={metrics} />)}
      {(!ready || (!result.exercises.length && !result.points.length)) && <Empty title="За период нет данных"
        description="Измените период или фильтры, чтобы посмотреть другие тренировки." />}
    </>}
    {(!client || authorized) && <Action label="История тренировок" href={client ? clientHistoryRoute(client.id) : historyRoute} tone="quiet" />}
    {authorized && selector && <Choices key={[selector, program?.id, period.from, period.to].join(':')} kind={selector}
      period={period} program={program} subject={subject} groups={result?.exercises}
      selected={selector === 'program' ? program?.id : selector === 'day' ? day?.id : exercise?.id}
      close={() => setSelector(undefined)} select={(value) => select(selector, value)} />}
  </>;
}

function TrainingCard({ name, series, metrics }: { name: string; series: TrainingSeries; metrics: Metric[] }) {
  const c = usePalette();
  const selected = options.filter(({ key }) => metrics.includes(key));
  return <Card style={styles.card}>
    <Copy kind="heading">{name}</Copy>
    {selected.map(({ key, caption, summary, unit, tone }, index) => {
      const points = series.points.flatMap((point: TrainingPoint) => point[key] === null ? [] : [{ date: point.date, value: point[key] }]);
      const mean = key === 'sets' ? points.length ? points.reduce((sum, p) => sum + p.value / points.length, 0) : null : series[key];
      return <View key={key} style={styles.group}>
        {index > 0 && <Divider />}
        <View style={layout.line}><View style={[styles.dot, { backgroundColor: c[tone] }]} /><Copy kind="muted">{caption}</Copy></View>
        {points.length ? <SeriesChart points={points} label={caption} unit={unit} color={c[tone]} testID={'training-chart-' + key} />
          : <Copy kind="muted">Нет значений для этого показателя.</Copy>}
        <View style={layout.line}>
          <View style={layout.fill}><Copy kind="muted">{summary}</Copy>
            <Copy kind="heading">{mean === null ? '—' : analyticNumber(mean) + (unit ? ' ' + unit : '')}</Copy></View>
          {index === 0 && <View style={layout.fill}><Copy kind="muted">Тренировок за период</Copy><Copy kind="heading">{series.total}</Copy></View>}
        </View>
      </View>;
    })}
  </Card>;
}

type Page = { items: Option[]; next?: number | string };
function Choices({ kind, period, program, subject, groups, selected, close, select }: {
  kind: Selector; period: JournalFilter; program?: Option; subject?: TrainerSubject;
  groups?: TrainingAnalytics['exercises']; selected?: string; close(): void; select(value?: Option): void;
}) {
  const { flow, editor } = useWorkout();
  const [input, setInput] = useState('');
  const [more, setMore] = useState<{ root: Page; page: Page }>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const query = input.trim();
  const search = kind === 'exercise';
  const clientId = subject?.cardId;
  const accountId = subject?.accountId;
  const fetch = useCallback(async (cursor?: Page['next']): Promise<Page> => {
    if (search) {
      const start = typeof cursor === 'number' ? cursor : 0;
      const page = await editor.search(query, start);
      const next = start + page.items.length;
      return { items: page.items.map(({ id, name }) => ({ id, name })), next: page.items.length && next < page.total ? next : undefined };
    }
    const target: TrainerSubject | undefined = clientId === undefined || accountId === undefined ? undefined
      : { kind: 'trainer-client', cardId: clientId, accountId };
    const page = await flow.journal({ from: period.from, to: period.to }, typeof cursor === 'string' ? cursor : undefined, target);
    return { items: page.items.flatMap((row) => kind === 'program' ? [{ id: row.programId, name: row.programName }]
      : row.programId === program?.id ? [{ id: row.dayId, name: row.dayName }] : []), next: page.next ?? undefined };
  }, [editor, flow, kind, search, query, period.from, period.to, program?.id, clientId, accountId]);
  const load = useCallback(() => fetch(), [fetch]);
  const fresh = useFresh(flow.access, load);
  const root = fresh.state.kind === 'ready' ? fresh.state.value : undefined;
  const current = more?.root === root ? more?.page ?? root : root;
  const recorded = search ? groups?.filter((item) => item.name.toLocaleLowerCase('ru').includes(query.toLocaleLowerCase('ru'))) ?? [] : [];
  const items = [...new Map([...recorded, ...(current?.items ?? [])].map((item) => [item.id, item])).values()];

  async function next() {
    if (!root || current?.next === undefined || busy) return;
    setBusy(true); setFailed(false);
    try {
      const page = await fetch(current.next);
      if (fresh.current()) setMore({ root, page: { items: [...current.items, ...page.items], next: page.next } });
    } catch { if (fresh.current()) setFailed(true); }
    finally { if (fresh.current()) setBusy(false); }
  }
  return <HomeSheet title={'Выберите ' + selectorNames[kind]} close={close} busy={false}>
    {search && <Field label="Поиск упражнения" value={input} onChangeText={(text) => { setInput(text); setFailed(false); }}
      placeholder="Название упражнения" maxLength={100} />}
    <Action label={all[kind]} selected={!selected} appearance="list" onPress={() => select()} />
    {fresh.state.kind === 'loading' && <Loading label={search ? 'Загружаем упражнения…' : 'Загружаем историю…'} />}
    {fresh.state.kind === 'error' && <Action label="Повторить загрузку списка" onPress={fresh.reload} />}
    {items.map((item) => <Action key={item.id} label={item.name} selected={item.id === selected} appearance="list" onPress={() => select(item)} />)}
    {!!root && !items.length && current?.next === undefined && <Copy kind="muted">{search ? 'Упражнения не найдены.' : 'За период нет подходящих записей.'}</Copy>}
    {current?.next !== undefined && <Action label={failed ? 'Повторить загрузку' : 'Показать ещё'} busy={busy} onPress={() => void next()} />}
  </HomeSheet>;
}

const styles = StyleSheet.create({
  card: { borderWidth: 0 },
  group: { gap: space.xs },
  dot: { width: 7, height: 7, borderRadius: radius.full },
});
