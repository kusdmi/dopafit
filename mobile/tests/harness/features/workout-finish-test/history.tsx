import { useEffect, useState } from 'react';
import { Button, Text, View } from 'react-native';
import type { LocalAccess } from '../../../../src/data/session';
import type { LoadWorkoutHistory, WorkoutHistoryView } from '../../../../src/data/workout-history';

type Loaded = { access: LocalAccess; refresh: number; rows?: readonly WorkoutHistoryView[]; failed?: boolean };

type Summary = NonNullable<WorkoutHistoryView['server']>;
function weight(stat: Summary['exercises'][number]['min']) {
  return `${stat.value} кг${stat.delta == null ? '' : ` (Δ ${stat.delta > 0 ? '+' : ''}${stat.delta})`}`;
}

function ConfirmedSummary({ summary, color }: { summary: Summary; color: string }) {
  return <View style={{ gap: 4 }}>
    <Text style={{ color }}>На момент подтверждения: {summary.finishedAt} · {summary.durationSeconds} с</Text>
    <Text style={{ color }}>Средний отдых: {summary.avgRestSeconds === null ? 'нет данных' : `${summary.avgRestSeconds} с`}</Text>
    {summary.exercises.map((exercise, index) => <Text key={index} style={{ color }}>
      {exercise.name}: мин. {weight(exercise.min)} · сред. {weight(exercise.avg)} · макс. {weight(exercise.max)}
    </Text>)}
  </View>;
}

export default function WorkoutHistorySection({ access, loadHistory, color }: {
  access?: LocalAccess; loadHistory: LoadWorkoutHistory; color: string;
}) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!access?.isCurrent()) { setLoaded(undefined); return; }
    let live = true;
    void loadHistory(access).then(async (result) => {
      if (!live || !access.isCurrent() || !result) return;
      setLoaded({ access, refresh, rows: result.rows });
      const enriched = await result.withCatalog;
      if (live && access.isCurrent() && enriched) setLoaded({ access, refresh, rows: enriched });
    }, () => {
      if (live && access.isCurrent()) setLoaded((previous) => ({ access, refresh, failed: true,
        rows: previous?.access === access ? previous.rows : undefined }));
    });
    return () => { live = false; };
  }, [access, loadHistory, refresh]);

  const opened = access?.isCurrent();
  const result = opened && loaded?.access === access ? loaded : undefined;
  const rows = result?.rows;
  const status = !opened ? 'Локальная история закрыта.'
    : result?.refresh !== refresh ? 'Читаем локальную историю…'
    : result.failed || !rows ? (rows?.length ? 'Не удалось обновить историю. Показан предыдущий снимок.' : 'Не удалось прочитать локальную историю.')
    : rows.length === 0 ? 'Нет локально завершённых тренировок.' : null;
  return <View style={{ gap: 6 }}>
    <Text accessibilityRole="header" style={{ color, fontSize: 20 }}>Локально завершённые тренировки</Text>
    {opened && <>
      <Text style={{ color }}>Только личные тренировки, завершённые здесь. Серверные итоги — только подтверждённые на этом устройстве.</Text>
      <Button title="Refresh local history" onPress={() => setRefresh((value) => value + 1)} />
    </>}
    {status && <Text style={{ color }} testID="workout-history-status" accessibilityLiveRegion="polite">{status}</Text>}
    {rows?.map((row) => <View key={row.sessionId} testID={`history-${row.sessionId}`} style={{ gap: 4, paddingVertical: 6 }}>
      <Text style={{ color }}>{row.sessionId}</Text>
      <Text style={{ color }}>{row.localDate ?? 'Локальная дата не сохранена'}{row.finishedAt ? ` · ${row.finishedAt}` : ''}</Text>
      {row.totals && <Text style={{ color }}>Локально: {row.totals.completedExercises} упр. · {row.totals.sets} подх. · {row.totals.reps} повт. · {row.totals.durationSeconds} с</Text>}
      <Text style={{ color }} accessibilityLiveRegion="polite">{row.integrity !== 'ok' ? `Integrity error: ${row.integrity}`
        : row.delivery === 'acked' ? `acked #${row.server.seqNumber}`
        : row.delivery === 'workout_exists' ? 'workout_exists: UUID найден, приём данных не подтверждён' : row.delivery}</Text>
      {row.delivery === 'acked' && <ConfirmedSummary summary={row.server} color={color} />}
      {row.programInLocalCatalog === 'missing' && <Text style={{ color }}>Нет в доступном локальном каталоге</Text>}
      {row.programId && row.programInLocalCatalog === 'unknown' && <Text style={{ color }}>Локальный каталог недоступен</Text>}
    </View>)}
  </View>;
}
