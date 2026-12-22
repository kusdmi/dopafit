import { useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { lastRestStart, type OfflineDraft } from '../../domain/offline-workout';
import { restRemaining } from '../../domain/rest-timer';
import { useWorkout } from './runtime';
import { radius, space, type } from './theme';
import { Action, Copy, formatElapsed, Status, styles, usePalette } from './ui';

export function RestTimerCard({ draft, disabled, sets, planned, reps, drop }: {
  draft: OfflineDraft; disabled: boolean; sets: number; planned: number; reps: number; drop: boolean;
}) {
  const { flow, write } = useWorkout();
  const c = usePalette();
  const hasPremium = draft.admission.rule === 'active_subscription';
  const timer = draft.restTimer;
  const [foreground, setForeground] = useState(() => AppState.currentState == null || AppState.currentState === 'active');
  const [, repaint] = useState(0);
  const seconds = Math.ceil(restRemaining(timer, Date.now()) / 1000);
  const running = timer?.kind === 'running' && seconds > 0;
  const last = lastRestStart(draft);
  const canShowElapsed = draft.admission.rule === 'active_subscription' && Date.now() < draft.admission.expiresAt;
  const latest = canShowElapsed ? last : undefined;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setForeground(state === 'active');
      if (state === 'active') repaint((n) => n + 1);
    });
    setForeground(AppState.currentState == null || AppState.currentState === 'active');
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!hasPremium || (!running && !latest) || !foreground) return;
    // Only repaint. The deadline is the source of truth even if every callback is skipped.
    const tick = setInterval(() => repaint((n) => n + 1), 250);
    return () => clearInterval(tick);
  }, [hasPremium, running, latest, foreground]);
  return <View style={local.wrapper}>
    <View style={local.metrics}>
      <View style={[local.side, { backgroundColor: c.surface, borderColor: c.divider }]}>
        <Copy kind="eyebrow">Повторы</Copy><Copy kind="heading">{reps}</Copy>
      </View>
      <View style={[local.timer, { backgroundColor: hasPremium ? c.accentSoft : c.inset, borderColor: hasPremium ? c.accentInk : c.line }]}>
        <View style={local.label}>
          {!hasPremium && <Svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke={c.muted} strokeWidth={2} aria-hidden>
            <Rect x={5} y={10} width={14} height={11} rx={2} /><Path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3" />
          </Svg>}
          <Text style={[type.caption, { color: hasPremium ? c.accentInk : c.muted }]}>Отдых</Text>
        </View>
        {hasPremium ? <Text style={[local.clock, { color: c.accentInk }]} testID="mvp-rest-time">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</Text>
          : <Status tone="info" testID="mvp-rest-locked">Доступно в Premium</Status>}
      </View>
      <View style={[local.side, { backgroundColor: c.surface, borderColor: c.divider }]}>
        <Copy kind="eyebrow">{drop ? 'Круги' : 'Подходы'}</Copy><Copy kind="heading">{sets} / {planned}</Copy>
      </View>
    </View>
    {hasPremium ? <>
      <Status tone={running ? 'warning' : timer && !seconds ? 'success' : 'neutral'} testID="mvp-rest-state">
        {!timer ? 'Готов к старту' : !seconds ? 'Отдых завершён' : running ? 'Идёт отсчёт' : 'Пауза'}
      </Status>
      {latest !== undefined && <Copy testID="mvp-rest-elapsed">С последнего подхода: {formatElapsed(Math.max(0, Math.floor((Date.now() - latest) / 1000)))}</Copy>}
      <View style={styles.row}>
        {running ? <Action label="Пауза таймера" disabled={disabled} onPress={() => void write(() => flow.restTimer(draft, 'pause'))} />
          : <Action label={timer?.kind === 'paused' && seconds ? 'Продолжить отдых' : 'Начать отдых'} tone="accent"
            disabled={disabled} onPress={() => void write(() => flow.restTimer(draft, 'start'))} />}
        <Action label="Сбросить таймер" disabled={disabled || !timer} onPress={() => void write(() => flow.restTimer(draft, 'reset'))} />
      </View>
    </> : null}
  </View>;
}

const local = StyleSheet.create({
  wrapper: { gap: space.xs },
  metrics: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  side: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: radius.control, alignItems: 'center', paddingVertical: space.xs },
  timer: { flex: 1.8, minWidth: 0, minHeight: 76, borderWidth: 1, justifyContent: 'center', alignItems: 'center', gap: space.xxs, padding: space.xs, borderRadius: radius.panel },
  label: { flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  clock: { ...type.title, fontVariant: ['tabular-nums'] },
});
