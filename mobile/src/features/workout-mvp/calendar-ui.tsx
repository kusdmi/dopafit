import { StyleSheet, Text, View } from 'react-native';
import { localDate } from '../../domain/measurements';
import { inCalendar, shiftMonth, type Month } from '../../domain/trainer-workspace';
import { HomeGlyph } from './home-ui';
import { control, radius, space, type, usePalette } from './theme';
import { Action, Card, Copy, Divider } from './ui';

type CalendarEntry = { date: string; type: 'personal' | 'with_clients'; status: 'planned' | 'completed' | 'cancelled' };
const monthTitle = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });
const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'long' });
const dateTitle = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export const calendarDayTitle = (day: string) =>
  new Date(day + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

export function CalendarMonth({ period, events, selectMonth, selectDay, selected, trainer, busy, loading, latest }: {
  period: Month; events?: CalendarEntry[]; selectMonth(period: Month): void; selectDay(day: string): void;
  selected?: string; trainer: boolean; busy: boolean; loading: boolean; latest?: string;
}) {
  const c = usePalette();
  const first = new Date(period.year, period.month - 1, 1, 12);
  const month = monthTitle.format(first).replace(/\s*г\.$/, '');
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(period.year, period.month, 0).getDate();
  const today = localDate();
  const previous = shiftMonth(period, -1);
  const next = shiftMonth(period, 1);
  const linked = trainer ? 'С клиентами' : 'С тренером';
  const counted = events?.filter((event) => event.status !== 'cancelled');
  const marks = new Map<string, Set<CalendarEntry['type']>>();
  for (const event of counted ?? []) {
    const day = marks.get(event.date) ?? new Set();
    day.add(event.type);
    marks.set(event.date, day);
  }

  return <>
    <Card style={styles.surface}>
      <View style={styles.row}>
        <View style={styles.flex}><Copy kind="heading" testID={trainer ? 'trainer-calendar-month' : 'account-month'}>{month[0]?.toUpperCase()}{month.slice(1)}</Copy></View>
        <Action label="Предыдущий месяц" tone="quiet" adornment={<HomeGlyph path="m15 5-6 7 6 7" color={c.muted} />}
          style={styles.square} disabled={busy || !inCalendar(previous)} onPress={() => selectMonth(previous)} />
        <Action label="Следующий месяц" tone="quiet" adornment={<HomeGlyph path="m9 5 6 7-6 7" color={c.muted} />}
          style={styles.square} disabled={busy || !inCalendar(next) || (!!latest && localDate(new Date(next.year, next.month - 1, 1)) > latest)}
          onPress={() => selectMonth(next)} />
      </View>
      {loading ? <View accessibilityLabel="Загружаем календарь…" accessibilityState={{ busy: true }} style={styles.calendarSkeleton}>
        {Array.from({ length: 6 }, (_, row) => <View key={row} style={[styles.skeletonLine, { backgroundColor: c.inset }]} />)}
      </View> : <>
      <View style={styles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {weekdays.map((weekday) => <Text key={weekday} style={[styles.weekday, { color: c.muted }]}>{weekday}</Text>)}
      </View>
      {Array.from({ length: Math.ceil((offset + days) / 7) }, (_, row) => <View key={row} style={styles.row}>
        {weekdays.map((_, col) => {
          const day = row * 7 + col - offset + 1;
          if (day < 1 || day > days) return <View key={col} style={styles.flex} />;
          const raw = new Date(period.year, period.month - 1, day, 12);
          const iso = localDate(raw);
          const personal = marks.get(iso)?.has('personal');
          const withClients = marks.get(iso)?.has('with_clients');
          const active = iso === (selected ?? today);
          const label = [dateTitle.format(raw), iso === today && 'сегодня', personal && 'личная тренировка',
            withClients && linked.toLowerCase()].filter(Boolean).join(', ');
          return <Action key={col} label={label} displayLabel={String(day)} selected={selected === iso || undefined}
            testID={`calendar-day-${iso}`} appearance="list" tone={active ? 'accent' : 'quiet'}
            disabled={busy || (!!latest && iso > latest)} style={[styles.cell, { backgroundColor: active ? c.accentSoft : 'transparent' }]}
            adornment={<View style={styles.dayContent}>
              <Text style={[type.muted, { color: latest && iso > latest ? c.onDisabled : active ? c.accentInk : c.text }]}>{day}</Text>
              <View style={styles.markers}>
                {personal && <View style={[styles.dot, { backgroundColor: c.graphic }]} />}
                {withClients && <View style={[styles.dot, { backgroundColor: c.trainer }]} />}
              </View>
            </View>}
            onPress={() => selectDay(iso)} />;
        })}
      </View>)}</>}
    </Card>
    {loading && <Card style={styles.surface}>
      <View style={[styles.skeletonLine, { backgroundColor: c.inset, width: '45%' }]} />
      <View style={[styles.skeletonLine, { backgroundColor: c.inset, width: '75%' }]} />
    </Card>}
    {counted && <>
      <View style={styles.legend}>
        <View style={[styles.dot, { backgroundColor: c.graphic }]} /><Copy kind="muted">Личная</Copy>
        <View style={[styles.dot, { backgroundColor: c.trainer }]} /><Copy kind="muted">{linked}</Copy>
      </View>
      <Card style={styles.surface}>
        <Copy kind="heading">Статистика за {monthName.format(first)}</Copy>
        <View style={styles.row}>
          {[
            [counted.filter((event) => event.type === 'personal').length, 'Личные'],
            [counted.filter((event) => event.type === 'with_clients').length, linked],
            [counted.filter((event) => event.status === 'completed').length, 'Проведено'],
          ].map(([value, label]) => <View key={label} style={styles.flex}>
            <Text style={[type.section, { color: c.text, fontVariant: ['tabular-nums'] }]}>{value}</Text>
            <Copy kind="muted">{label}</Copy>
          </View>)}
        </View>
        <Divider />
        <Copy kind="muted">Запланировано ещё {counted.filter((event) => event.status === 'planned').length}</Copy>
      </Card>
    </>}
  </>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  surface: { borderWidth: 0, gap: 0 },
  weekday: { ...type.caption, flex: 1, textAlign: 'center', marginBottom: space.xxs },
  cell: { flex: 1, minWidth: 0, minHeight: 36, paddingHorizontal: 0, paddingVertical: 0, alignItems: 'center', borderRadius: radius.chip },
  dayContent: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  square: { width: control.touch, paddingHorizontal: 0 },
  markers: { flexDirection: 'row', gap: 3, height: 6, alignItems: 'center' },
  calendarSkeleton: { gap: space.md, paddingVertical: space.sm },
  skeletonLine: { height: 16, borderRadius: radius.chip },
  dot: { width: 5, height: 5, borderRadius: radius.full },
  legend: { flexDirection: 'row', gap: space.xs, alignItems: 'center' },
});
