import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import type { HomePoint } from '../../data/home-dashboard';
import { space, type, usePalette } from './theme';

export const formatHomeValue = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format;
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const label = (point: HomePoint) => shortDate.format(new Date(`${point.date}T12:00:00`)).replace('.', '');
const timestamp = (point: HomePoint) => Date.parse(point.date);
const grid = [8, 34, 60];

export function HomeChart({ points, emptyLabel = 'Данных для графика пока нет' }: { points: HomePoint[]; emptyLabel?: string }) {
  const c = usePalette();
  const [first] = points;
  const last = points.at(-1);
  if (!first || !last) return <View style={styles.empty}>
    <Text style={[styles.caption, { color: c.muted }]}>{emptyLabel}</Text>
  </View>;

  const minimum = Math.min(...points.map(({ value }) => value));
  const maximum = Math.max(...points.map(({ value }) => value));
  const step = (maximum - minimum) / 2 || Math.max(maximum / 20, 0.5);
  const low = maximum === minimum ? minimum - step : minimum;
  const high = low + step * 2;
  const start = timestamp(first);
  const duration = timestamp(last) - start;
  const plot = points.map((point) => ({
    x: duration ? `${2 + (timestamp(point) - start) / duration * 96}%` : '50%',
    y: grid[0]! + (high - point.value) / (high - low) * (grid[2]! - grid[0]!),
  }));
  const end = plot.at(-1)!;
  return <View accessible accessibilityRole="image"
    accessibilityLabel={`Рабочий вес: ${formatHomeValue(first.value)} кг, ${label(first)}. ${formatHomeValue(last.value)} кг, ${label(last)}.`}>
    <View style={styles.plot}>
      <View style={styles.labels}>{[high, high - step, low].map((value) =>
        <Text key={value} style={[styles.axis, { color: c.muted }]}>{formatHomeValue(value)}</Text>)}</View>
      <View style={styles.graph}>
        <Svg height={68} width="100%" aria-hidden>
          {grid.map((y) => <Line key={y} x1="2%" x2="98%" y1={y} y2={y} stroke={c.divider} strokeWidth={1} />)}
          {plot.slice(1).map(({ x, y }, index) => <Line key={index}
            x1={plot[index]!.x} y1={plot[index]!.y} x2={x} y2={y}
            stroke={c.graphic} strokeWidth={3} strokeLinecap="round" />)}
          <Circle cx={end.x} cy={end.y} r={4} fill={c.graphic} />
        </Svg>
        <View style={[styles.dates, !duration && styles.onlyDate]}>
          <Text style={[styles.axis, { color: c.muted }]}>{label(first)}</Text>
          {duration > 0 && <Text style={[styles.axis, { color: c.muted }]}>{label(last)}</Text>}
        </View>
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  plot: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
  labels: { minWidth: space.lg, height: 68, justifyContent: 'space-between' },
  graph: { flex: 1, minWidth: 0 },
  dates: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xs, paddingHorizontal: space.xxs },
  onlyDate: { justifyContent: 'center' },
  axis: { ...type.caption, fontFamily: 'Manrope700', fontVariant: ['tabular-nums'] },
  caption: { ...type.muted, fontFamily: 'Manrope700', textAlign: 'center' },
  empty: { minHeight: 94, justifyContent: 'center', alignItems: 'center' },
});
