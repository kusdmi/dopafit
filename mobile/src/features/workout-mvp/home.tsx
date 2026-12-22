import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { AccountProfile } from '../../data/account-settings';
import type { HomeExercise, HomeFeed, HomeMetric, HomeSelection, HomeSummary } from '../../data/home-dashboard';
import { localDate } from '../../domain/measurements';
import { AccountRouteContext } from '../account-settings/shared';
import { formatHomeValue, HomeChart } from './home-chart';
import { HomeGlyph, HomeSheet } from './home-ui';
import { clientCalendarRoute, DraftProblem, historyRoute, notificationsRoute, programsRoute, trainerCalendarRoute, useWorkout } from './runtime';
import { control, radius, space, type, usePalette } from './theme';
import { Action, Card, Copy } from './ui';

const metrics: Record<HomeMetric, string> = {
  weight: 'Вес', waist: 'Талия', chest: 'Грудь', hips: 'Бёдра', biceps: 'Бицепс', thigh: 'Бедро',
};
const glyphs = {
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M9.5 20a2.5 2.5 0 0 0 5 0',
  calendar: 'M8 3v4m8-4v4M4 6h16v15H4zM4 10h16m-12 4h5',
  next: 'm9 5 6 7-6 7',
  down: 'm5 9 7 7 7-7',
};
const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'long' });
const fullDay = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
const rangeDay = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const initialSelection: HomeSelection = { metric: 'weight' };
type Panel = 'metric' | 'record' | 'strength';
type Read = { selection: HomeSelection; data?: HomeSummary };

function greeting(hour: number) {
  if (hour < 6) return 'Доброй ночи';
  if (hour < 12) return 'Доброе утро';
  if (hour < 18) return 'Добрый день';
  return 'Добрый вечер';
}

function Icon({ name, color, size = 22 }: { name: keyof typeof glyphs; color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <Path d={glyphs[name]} stroke={color} strokeWidth={1.7} fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

function TileButton({ label, onPress, children, disabled, compact }: {
  label: string; onPress(): void; disabled?: boolean; compact?: boolean; children: ReactNode;
}) {
  const c = usePalette();
  const [focus, setFocus] = useState(false);
  return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
    onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} onPress={onPress}
    style={({ pressed }) => [local.target, compact && local.compactTarget, {
      borderColor: focus ? c.focus : 'transparent', opacity: pressed ? 0.7 : 1,
    }]}>
    {children}
  </Pressable>;
}

function Week({ now, summary, open, disabled }: {
  now: Date; summary?: HomeSummary; open(date?: string, personal?: boolean): void; disabled: boolean;
}) {
  const c = usePalette();
  const monday = now.getDate() - (now.getDay() + 6) % 7;
  const days = weekdays.map((_, index) => new Date(now.getFullYear(), now.getMonth(), monday + index, 12));
  const start = days[0]!;
  const end = days[6]!;
  const title = start.getMonth() === end.getMonth()
    ? start.getDate() + '–' + rangeDay.format(end) : rangeDay.format(start) + ' — ' + rangeDay.format(end);
  const markers = new Map(summary?.week.map((day) => [day.date, day]));
  return <View style={[local.tile, local.week, { backgroundColor: c.surface }]}>
    <TileButton label={'Открыть календарь, ' + title} onPress={() => open()} disabled={disabled}>
      <View style={[local.row, local.weekHeader]}>
        <Text style={[type.label, { color: c.text }]}>{title}</Text>
        <Icon name="next" color={c.muted} />
      </View>
    </TileButton>
    <View style={local.weekDays}>
      {days.map((day, index) => {
        const date = localDate(day);
        const today = date === localDate(now);
        const personal = markers.get(date)?.has_personal_workout;
        const client = markers.get(date)?.has_client_workout;
        const label = [fullDay.format(day), today && 'сегодня', personal && 'личная тренировка', client && 'тренировка с клиентами или тренером']
          .filter(Boolean).join(', ');
        return <View key={date} style={local.daySlot}>
          <TileButton label={label} disabled={disabled} compact onPress={() => open(date, personal && !client)}>
            <View style={[local.day, { backgroundColor: today ? c.accentSoft : 'transparent' }]}>
              <Text style={[local.weekday, { color: today ? c.accentInk : c.muted }]}>{weekdays[index]}</Text>
              <Text style={[type.label, { color: today ? c.accentInk : c.text }]}>{day.getDate()}</Text>
              <View style={local.dots}>
                {personal && <View style={[local.dot, { backgroundColor: c.graphic }]} />}
                {client && <View style={[local.dot, { backgroundColor: c.trainer }]} />}
              </View>
            </View>
          </TileButton>
        </View>;
      })}
    </View>
  </View>;
}

export function HomeScreen() {
  const route = useContext(AccountRouteContext);
  const account = route?.account;
  const { authorized, online, busy, draft, homeDashboard } = useWorkout();
  const router = useRouter();
  const c = usePalette();
  const [now, setNow] = useState(() => new Date());
  const [refresh, setRefresh] = useState(0);
  const [profile, setProfile] = useState<AccountProfile>();
  const [selection, setSelection] = useState(initialSelection);
  const [read, setRead] = useState<Read>();
  const [exercises, setExercises] = useState<HomeExercise[]>();
  const [feed, setFeed] = useState<HomeFeed | undefined>(() => homeDashboard.cachedFeed());
  const [panel, setPanel] = useState<Panel>();
  const [exerciseError, setExerciseError] = useState(false);
  const canRead = authorized && online;
  const today = localDate(now);

  useFocusEffect(useCallback(() => {
    setNow(new Date());
    setRefresh((value) => value + 1);
  }, []));
  useEffect(() => {
    if (!canRead || !account) return;
    let live = true;
    void account.read('profile').then((value) => { if (live && value) setProfile(value); }).catch(() => {});
    return () => { live = false; };
  }, [account, canRead, refresh]);
  useEffect(() => {
    if (!canRead) return;
    let live = true;
    void homeDashboard.summary(selection).then((data) => { if (live) setRead({ selection, data }); })
      .catch(() => { if (live) setRead((previous) => previous?.selection === selection && previous.data ? previous : { selection }); });
    return () => { live = false; };
  }, [canRead, homeDashboard, refresh, selection, today]);
  useEffect(() => {
    if (!canRead) return;
    let live = true;
    setFeed(homeDashboard.cachedFeed());
    void homeDashboard.notifications().then((data) => { if (live) setFeed(data); }).catch(() => {});
    return () => { live = false; };
  }, [canRead, homeDashboard, refresh]);
  useEffect(() => {
    if (!canRead || (panel !== 'record' && panel !== 'strength')) return;
    let live = true;
    setExerciseError(false);
    void homeDashboard.exercises().then((data) => { if (live) setExercises(data); })
      .catch(() => { if (live) setExerciseError(true); });
    return () => { live = false; };
  }, [canRead, homeDashboard, panel]);

  const summary = read?.selection === selection ? read.data : undefined;
  const pending = canRead && read?.selection !== selection;
  const record = summary?.personal_record;
  const metricPoints = summary?.measurement_chart.points ?? [];
  const first = metricPoints[0];
  const last = metricPoints.at(-1);
  const difference = first && last && metricPoints.length > 1 ? last.value - first.value : undefined;
  const unit = selection.metric === 'weight' ? 'кг' : 'см';
  const month = monthName.format(now);
  const strengthName = selection.strengthId
    ? exercises?.find((exercise) => exercise.exercise_id === selection.strengthId)?.exercise_name
    : summary?.defaultStrengthName;
  const strengthPoints = summary?.strength_chart.points;
  const calendar = profile?.user.role === 'trainer' ? trainerCalendarRoute : clientCalendarRoute;
  const title = [greeting(now.getHours()), profile?.profile.first_name].filter(Boolean).join(', ');
  const unavailable = !canRead ? 'Доступно онлайн' : pending ? 'Загрузка…' : 'Данные недоступны';

  function openCalendar(date?: string, personal?: boolean) {
    router.push({ pathname: calendar, params: date ? { date, ...(personal && { personal: '1' }) } : {} });
  }

  const exerciseField = panel === 'record' ? 'recordId' : 'strengthId';
  function selectExercise(id?: string) {
    if (selection[exerciseField] !== id) setSelection({ ...selection, [exerciseField]: id });
    setPanel(undefined);
  }

  return <View style={local.dashboard}>
    <View style={local.row}>
      <Text accessibilityRole="header" aria-level={1} style={[local.greeting, { color: c.text }]}>{title}</Text>
      <View style={[local.bell, { backgroundColor: c.surface }]}>
        <TileButton label={feed?.unread ? 'Уведомления, непрочитанных: ' + feed.unread : 'Уведомления'}
          compact onPress={() => router.push(notificationsRoute)}>
          <View style={local.center}><Icon name="bell" color={c.text} size={24} /></View>
        </TileButton>
        {!!feed?.unread && <View pointerEvents="none" style={[local.badge, { backgroundColor: c.accent }]}>
          <Text style={[local.badgeText, { color: c.onAccent }]}>{feed.unread > 99 ? '99+' : feed.unread}</Text>
        </View>}
      </View>
    </View>
    {draft.kind === 'error' && <DraftProblem />}
    <Week now={now} summary={summary} open={openCalendar} disabled={busy} />
    {draft.kind === 'ready' && !draft.draft && <Action label="Начать тренировку" tone="primary" href={programsRoute} disabled={busy} />}
    <View style={local.stats}>
      <View style={[local.tile, local.stat, { backgroundColor: c.surface }]}>
        <TileButton label="Тренировки за месяц, открыть историю" onPress={() => router.push(historyRoute)} disabled={busy}>
          <View style={local.row}><Text style={[local.small, { color: c.muted }]}>Тренировки</Text>
            <Icon name="calendar" color={c.muted} size={18} /></View>
          <Text style={[local.number, { color: c.text }]}>{summary ? formatHomeValue(summary.month_workout_count) : '—'}</Text>
          <Text style={[local.caption, { color: c.muted }]}>{summary ? 'За ' + month : unavailable}</Text>
        </TileButton>
      </View>
      <View style={[local.tile, local.stat, { backgroundColor: c.accentSoft }]}>
        <TileButton label="Выбрать упражнение для личного рекорда" onPress={() => setPanel('record')}>
          <View style={local.row}><Text style={[local.small, { color: c.accentInk }]}>Личный рекорд</Text>
            <Icon name="down" color={c.accentInk} size={17} /></View>
          <View style={local.numberRow}>
            <Text style={[local.number, { color: c.text }]}>{record ? formatHomeValue(record.weight) : '—'}</Text>
            {!!record && <Text style={[local.unit, { color: c.accentInk }]}>кг</Text>}
          </View>
          <Text numberOfLines={1} style={[local.caption, { color: c.muted }]}>
            {record?.exercise_name ?? (summary ? 'Нет записей с весом' : unavailable)}
          </Text>
        </TileButton>
      </View>
    </View>
    <View style={[local.tile, local.metric, { backgroundColor: c.surface }]}>
      <TileButton label={'Выбрать параметр замеров, ' + metrics[selection.metric]} onPress={() => setPanel('metric')}>
        <View style={local.row}><Text style={[type.label, { color: c.text }]}>{metrics[selection.metric]}</Text>
          <Icon name="down" color={c.muted} /></View>
        <View style={[local.row, local.metricValue]}>
          <Text style={[local.measurement, { color: c.text }]}>{last ? formatHomeValue(last.value) + ' ' + unit : '—'}</Text>
          <Text style={[local.small, local.delta, { color: c.muted }]}>
            {difference !== undefined
              ? (difference < 0 ? '−' : difference > 0 ? '+' : '') + formatHomeValue(Math.abs(difference)) + ' ' + unit + ' за месяц'
              : last ? 'Один замер за месяц' : summary ? 'Нет записей за месяц' : unavailable}
          </Text>
        </View>
      </TileButton>
    </View>
    <View style={[local.tile, local.strength, strengthPoints?.length ? local.filledChart : null, { backgroundColor: c.surface }]}>
      <TileButton label="Выбрать упражнение для силового прогресса" onPress={() => setPanel('strength')}>
        <View style={local.row}><Text style={[type.heading, { color: c.text }]}>Силовой прогресс</Text>
          <Icon name="down" color={c.muted} /></View>
        <Text style={[local.small, local.chartHint, { color: c.muted }]}>
          {strengthName ? strengthName + ' · рабочий вес за месяц' : summary ? 'Добавьте упражнение с весом' : unavailable}
        </Text>
      </TileButton>
      <HomeChart points={strengthPoints ?? []} emptyLabel={summary ? undefined : unavailable} />
    </View>
    {!summary && !pending && canRead && <Action label="Обновить сводку" onPress={() => setRefresh((value) => value + 1)} />}
    {panel && <HomeSheet close={() => setPanel(undefined)} busy={false}
      title={panel === 'metric' ? 'Замер' : panel === 'record' ? 'Упражнение рекорда' : 'Упражнение'}>
      {panel === 'metric' ? <Card style={local.options}>
        {Object.entries(metrics).map(([key, label]) => <HomeOption key={key} label={label} selected={selection.metric === key}
          disabled={!canRead} onPress={() => { if (key !== selection.metric) setSelection({ ...selection, metric: key as HomeMetric }); setPanel(undefined); }} />)}
      </Card> : <>
        <Copy kind="muted">Упражнения с записанным весом</Copy>
        {exerciseError && <Copy kind="error">Не удалось загрузить упражнения.</Copy>}
        {canRead && !exercises && !exerciseError && <Copy kind="muted">Загружаем упражнения…</Copy>}
        {exercises?.length === 0 && <Copy kind="muted">Упражнения с рабочим весом появятся после завершения тренировки.</Copy>}
        {!!exercises?.length && <Card style={local.options}>
          {exercises.map((exercise) => <HomeOption key={exercise.exercise_id} label={exercise.exercise_name}
            selected={panel === 'record' ? record?.exercise_id === exercise.exercise_id
              : selection.strengthId ? selection.strengthId === exercise.exercise_id : strengthName === exercise.exercise_name}
            disabled={!canRead} onPress={() => selectExercise(exercise.exercise_id)} />)}
        </Card>}
      </>}
    </HomeSheet>}
  </View>;
}

function HomeOption({ label, selected, disabled, onPress }: { label: string; selected: boolean; disabled: boolean; onPress(): void }) {
  const c = usePalette();
  const color = disabled ? c.onDisabled : selected ? c.accentInk : c.text;
  return <Action label={label} selected={selected} disabled={disabled} onPress={onPress} appearance="list"
    adornment={<View style={[local.row, { width: '100%' }]}>
      <Text style={[type.label, { flex: 1, color }]}>{label}</Text>
      {selected && <HomeGlyph path="m5 12 4 4L19 6" color={color} />}
    </View>} />;
}

const local = StyleSheet.create({
  dashboard: { gap: 14 },
  options: { padding: space.xxs, borderWidth: 0, gap: space.xxs },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.xxs },
  greeting: { ...type.title, fontFamily: 'Manrope800', flex: 1, minWidth: 0 },
  bell: { width: control.touch, height: control.touch, borderRadius: radius.control },
  center: { alignItems: 'center' },
  badge: { position: 'absolute', right: 0, top: 2, minWidth: 18, height: 18, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  badgeText: { ...type.caption, fontFamily: 'Manrope800', fontSize: 10, lineHeight: 13 },
  tile: { borderRadius: radius.panel, borderCurve: 'continuous' },
  target: { minHeight: control.touch, borderWidth: control.focusRing, borderRadius: radius.panel, justifyContent: 'center' },
  compactTarget: { borderRadius: radius.control },
  week: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8 },
  weekHeader: { paddingRight: 12 },
  weekDays: { flexDirection: 'row', justifyContent: 'space-between', marginHorizontal: -2 },
  daySlot: { flex: 1, minWidth: 0 },
  day: { minHeight: 62, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control },
  weekday: { ...type.caption, fontFamily: 'Manrope800' },
  dots: { height: 7, flexDirection: 'row', alignItems: 'center', gap: 3 },
  dot: { width: 5, height: 5, borderRadius: radius.full },
  stats: { flexDirection: 'row', alignItems: 'stretch', gap: 10 },
  stat: { flex: 1, minWidth: 0, minHeight: 105, paddingHorizontal: 10, paddingVertical: 10, justifyContent: 'center' },
  small: { ...type.caption, fontFamily: 'Manrope800', fontSize: 13, lineHeight: 18, flexShrink: 1 },
  caption: { ...type.caption, fontFamily: 'Manrope700' },
  numberRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.xxs, flexWrap: 'wrap' },
  number: { ...type.display, fontSize: 34, lineHeight: 41, fontVariant: ['tabular-nums'] },
  unit: { ...type.label, fontFamily: 'Manrope800' },
  metric: { minHeight: 84, paddingHorizontal: 12, paddingVertical: 12 },
  metricValue: { flexWrap: 'wrap', gap: space.xs, marginTop: space.xxs, alignItems: 'baseline' },
  measurement: { ...type.section, fontSize: 24, fontFamily: 'Manrope800', fontVariant: ['tabular-nums'] },
  delta: { textAlign: 'right', marginLeft: 'auto' },
  strength: { minHeight: 177, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 18 },
  filledChart: { minHeight: 185 },
  chartHint: { marginTop: space.xxs },
});
