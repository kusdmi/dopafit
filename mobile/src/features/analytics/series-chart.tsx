import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import { chartPoints, dateLabel } from '../../domain/measurements';
import { layout } from '../measurements/controls';
import { radius, space, type, usePalette } from '../workout-mvp/theme';
import { analyticNumber } from './analytics-ui';

type Point = { date: string; value: number };
const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const labelDate = (date: string) => shortDate.format(new Date(date + 'T12:00:00'));
const grid = [10, 52, 94];

export function SeriesChart({ points, label, unit, color, testID }: {
  points: Point[]; label: string; unit: string; color: string; testID?: string;
}) {
  const c = usePalette();
  const [picked, setPicked] = useState<number>();
  const [width, setWidth] = useState(0);
  const position = chartPoints(points);
  if (!points.length) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const { value } of points) { min = Math.min(min, value); max = Math.max(max, value); }
  const ticks = min === max ? [undefined, min, undefined] : [max, min / 2 + max / 2, min];
  const plot = position.map(({ x, y }) => ({ x: (2 + 96 * x) + '%', y: 10 + y * 84 }));
  const point = picked === undefined ? undefined : points[picked];
  const focus = picked === undefined ? undefined : plot[picked];
  function select(index: number) {
    setPicked(index === picked ? undefined : index);
  }
  return <View style={styles.chart} testID={testID}>
    <View style={styles.plot}>
      <View style={styles.axis} aria-hidden>{ticks.map((tick, index) =>
        <Text key={index} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} style={[type.caption, { color: c.muted }]}>
          {tick === undefined ? ' ' : analyticNumber(tick)}
        </Text>)}</View>
      <View style={layout.fill}>
        <Pressable accessibilityRole="button" accessibilityLabel={label + '. Точек: ' + points.length}
          accessibilityHint="Нажимайте, чтобы просмотреть точки по датам" onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          onPress={(e) => {
            const location = e.nativeEvent.locationX;
            if (!width || !Number.isFinite(location) || location <= 0) { setPicked(((picked ?? -1) + 1) % points.length); return; }
            const x = location / width;
            let nearest = 0;
            position.forEach((value, i) => { if (Math.abs(0.02 + 0.96 * value.x - x) <
              Math.abs(0.02 + 0.96 * position[nearest]!.x - x)) nearest = i; });
            select(nearest);
          }}>
          <View pointerEvents="none">
            <Svg height={104} width="100%" aria-hidden>
              {grid.map((y) => <Line key={y} x1="2%" x2="98%" y1={y} y2={y} stroke={c.divider} strokeWidth={1} />)}
              {focus && <Line x1={focus.x} x2={focus.x} y1={0} y2={104} stroke={c.line} strokeWidth={1} strokeDasharray="3,3" />}
              {plot.slice(1).map(({ x, y }, i) => <Line key={i} x1={plot[i]!.x} y1={plot[i]!.y} x2={x} y2={y}
                stroke={color} strokeWidth={2} strokeLinecap="round" />)}
              {plot.map(({ x, y }, i) => <Circle key={i} cx={x} cy={y} r={i === picked || points.length === 1 ? 4 : 2}
                stroke={color} strokeWidth={1.6} fill={c.surface} />)}
            </Svg>
          </View>
        </Pressable>
        <View style={[layout.line, points.length > 1 ? styles.ends : styles.center]} aria-hidden>
          <Text style={[type.caption, { color: c.muted }]}>{labelDate(points[0]!.date)}</Text>
          {points.length > 3 && <Text style={[type.caption, { color: c.muted }]}>{labelDate(points[Math.floor((points.length - 1) / 2)]!.date)}</Text>}
          {points.length > 1 && <Text style={[type.caption, { color: c.muted }]}>{labelDate(points.at(-1)!.date)}</Text>}
        </View>
      </View>
    </View>
    {point && <Text aria-live="polite" testID={testID ? testID + '-point' : undefined}
      style={[styles.point, type.caption, { color: c.text, backgroundColor: c.inset }]}>
      {dateLabel(point.date)} · {analyticNumber(point.value)}{unit ? ' ' + unit : ''}
    </Text>}
  </View>;
}

const styles = StyleSheet.create({
  chart: { gap: space.xs },
  plot: { flexDirection: 'row', gap: space.xs },
  axis: { width: 36, height: 102, paddingTop: 2, justifyContent: 'space-between' },
  ends: { justifyContent: 'space-between' },
  center: { justifyContent: 'center' },
  point: { alignSelf: 'flex-end', paddingVertical: space.xxs, paddingHorizontal: space.xs, borderRadius: radius.chip },
});
