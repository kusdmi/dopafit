import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { MeasurementClient } from '../../data/measurements';
import { dateLabel, localDate, measurementSeries, type Measurement, type Series } from '../../domain/measurements';
import { AnalyticsLimit, AnalyticsToggle, AnalyticsToggles } from '../analytics/analytics-ui';
import { SeriesChart } from '../analytics/series-chart';
import { useFresh } from '../trainer-workspace/state';
import { useWorkout } from '../workout-mvp/runtime';
import { radius, space, type, usePalette } from '../workout-mvp/theme';
import { Action, Card, Copy, Empty, Loading } from '../workout-mvp/ui';
import { layout, MeasurementDate } from './controls';
import { PhotoComparison } from './photo-comparison';

const displayNumber = (value: number) => String(Number(value.toPrecision(12))).replace('.', ',');
export const quantity = (value: number, unit: string) => [displayNumber(value), unit].filter(Boolean).join(' ');

export function Progress({ history, partial, client }: { history: Measurement[]; partial: boolean; client?: MeasurementClient }) {
  const { measurements } = useWorkout();
  const [chosen, choose] = useState<string[]>();
  const [from, setFrom] = useState<string>();
  const [to, setTo] = useState<string>();
  const lower = from ?? history.at(-1)?.date ?? localDate();
  const upper = to ?? history[0]?.date ?? localDate();
  const earliest = history.at(-1)?.date ?? lower;
  const requestFrom = earliest < lower ? earliest : lower;
  const valid = lower <= upper;
  const clientId = client?.id;
  const accountId = client?.accountId;
  const load = useCallback(() => valid
    ? measurements.analyticsRange(requestFrom, upper, clientId !== undefined && accountId !== undefined ? { id: clientId, accountId } : undefined)
    : Promise.resolve(undefined), [measurements, valid, requestFrom, upper, clientId, accountId]);
  const { state, reload } = useFresh(measurements.access, load);
  const range = valid && state.kind === 'ready' ? state.value : undefined;
  const accessible = range ? history.filter(({ date }) => date >= range.from) : [];
  const available = measurementSeries(accessible);
  const series = range ? measurementSeries(accessible.filter(({ date }) => date >= lower && date <= range.to)) : [];
  const active = chosen ?? (series[0] ? [series[0].id] : available[0] ? [available[0].id] : []);
  const selected = series.filter(({ id }) => active.includes(id));
  function toggle(id: string) {
    if (active.includes(id)) {
      if (active.length > 1) choose(active.filter((value) => value !== id));
    } else choose([...active, id]);
  }
  return <>
    <View style={layout.smallGap}>
      <Copy kind="heading">Период анализа</Copy>
      <View style={layout.line}>
        <MeasurementDate label="Начало" value={lower} onChange={setFrom} />
        <MeasurementDate label="Конец" value={upper} onChange={setTo} />
      </View>
      {!valid && <Copy kind="error">Начало периода не может быть позже окончания.</Copy>}
      {(from || to) && <Action label="Сбросить период" tone="quiet" onPress={() => { setFrom(undefined); setTo(undefined); }} />}
    </View>
    {valid && state.kind === 'loading' && <Loading label="Проверяем доступный период…" />}
    {valid && state.kind === 'error' && <Empty title="Не удалось проверить доступный период">
      <Action label="Повторить загрузку" onPress={reload} />
    </Empty>}
    {range && <>
      {available.length > 0 && <AnalyticsToggles label="Показатели">{available.map((item) =>
        <AnalyticsToggle key={item.id} label={item.label} selected={active.includes(item.id)} onPress={() => toggle(item.id)} />)}
      </AnalyticsToggles>}
      {range.from > lower && <AnalyticsLimit range={range} />}
      {partial && earliest >= range.from && earliest >= lower &&
        <Copy kind="muted">Загрузите более ранние замеры, чтобы включить их в график.</Copy>}
      {!selected.length && <Empty title="Пока нет данных для графика." description={history.length ? 'Выберите другой показатель или период.' : undefined} />}
      {selected.map((item) => <ParameterCard key={[item.id, lower, range.from, range.to].join(':')} series={item} />)}
    </>}
    {!client && <PhotoComparison measurements={measurements} />}
  </>;
}

function ParameterCard({ series }: { series: Series }) {
  const c = usePalette();
  const [details, setDetails] = useState(false);
  const { label, unit, points } = series;
  const latest = series.latest!;
  const first = points[0]!;
  const delta = points.length > 1 ? latest.value - first.value : undefined;
  const percent = delta === undefined || !first.value ? undefined : delta / Math.abs(first.value) * 100;
  const direction = Number.isFinite(delta) ? delta : undefined;
  const sign = (value: number) => value > 0 ? '+' : '';
  let min = Infinity;
  let max = -Infinity;
  let mean = 0;
  for (const { value } of points) {
    min = Math.min(min, value);
    max = Math.max(max, value);
    mean += value / points.length;
  }
  const stats = [
    { label: 'Минимум', value: quantity(min, unit) },
    { label: 'Среднее', value: quantity(Math.max(min, Math.min(mean, max)), unit) },
    { label: 'Максимум', value: quantity(max, unit) },
    ...(percent !== undefined && Number.isFinite(percent)
      ? [{ label: 'Изменение', value: sign(percent) + displayNumber(Number(percent.toFixed(1))) + '%' }] : []),
  ];
  return <Card style={{ borderWidth: 0 }} testID={'measurement-series-' + series.id}>
    <View style={[layout.line, local.ends]}>
      <View style={layout.fill}><Copy kind="heading">{[label, unit].filter(Boolean).join(', ')}</Copy></View>
      {direction !== undefined && <Text testID="measurement-delta" style={[local.delta, { color: c.accentInk, backgroundColor: c.accentSoft }]}>
        {sign(direction)}{quantity(direction, unit)}
      </Text>}
    </View>
    <SeriesChart points={points} label={'График ' + label} unit={unit} color={c.graphic} testID="measurement-chart" />
    <View style={local.stats}>{stats.map((item) =>
      <View key={item.label} style={local.stat}>
        <Text style={[type.caption, { color: c.muted }]}>{item.label}</Text>
        <Text style={[type.muted, layout.strong, { color: c.text }]}>{item.value}</Text>
      </View>)}
    </View>
    <Copy kind="muted" testID="measurement-latest">Последнее: {quantity(latest.value, unit)} · {dateLabel(latest.date)}</Copy>
    <Action label={details ? 'Скрыть значения по датам' : 'Значения по датам'} tone="quiet" onPress={() => setDetails(!details)} />
    {details && <View testID="measurement-series-values" style={layout.smallGap}>
      {[...points].reverse().map((p) => <View key={p.date} style={[layout.line, local.ends]}>
        <Copy>{dateLabel(p.date)}</Copy><Copy>{quantity(p.value, unit)}</Copy>
      </View>)}
    </View>}
  </Card>;
}

const local = StyleSheet.create({
  ends: { justifyContent: 'space-between' },
  delta: { ...type.caption, fontFamily: 'Manrope700', paddingHorizontal: space.xs, paddingVertical: space.xxs, borderRadius: radius.chip },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  stat: { flexGrow: 1, minWidth: 65, gap: space.xxs },
});
