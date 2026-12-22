import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import type { OfflineWorkoutFlow } from '../../data/offline-workout';
import { uuidPattern } from '../../domain/identity';
import type { ProgramVariant } from '../../domain/program';
import type { ExerciseHistorySet } from '../../domain/workout-journal';
import { ReadStatus, useFresh } from '../trainer-workspace/state';
import { activeRoute, clientHistoryRoute, historyRoute, programRoute, programsRoute, useWorkout } from './runtime';
import { Action, Card, Copy } from './ui';

export function ExerciseHistoryLink({ variant, from, disabled, clientId, draftId, displayLabel }: {
  variant: ProgramVariant; from: string; disabled?: boolean; clientId?: string; draftId?: string; displayLabel?: string;
}) {
  return <Action label={`История: ${variant.name || 'упражнение'}`} displayLabel={displayLabel} disabled={disabled} href={{ pathname: '/workout/exercise-history',
    params: { kind: variant.exerciseId ? 'exercise' : 'variant', id: variant.exerciseId ?? variant.id, from, ...(clientId && { clientId }), ...(draftId && { draftId }) } }} />;
}

type Target = Parameters<OfflineWorkoutFlow['exerciseHistory']>[0];

export function ExerciseHistoryScreen() {
  const { id, kind, from, clientId, draftId } = useLocalSearchParams<{ id?: string; kind?: string; from?: string; clientId?: string; draftId?: string }>();
  const target = typeof id === 'string' && uuidPattern.test(id) && (kind === 'variant' || kind === 'exercise') ? { id, kind } as const : undefined;
  const client = typeof clientId === 'string' && uuidPattern.test(clientId) ? clientId : undefined;
  const scopedDraft = typeof draftId === 'string' && uuidPattern.test(draftId) ? draftId : undefined;
  const back = from === 'active' ? scopedDraft ? { pathname: activeRoute, params: { draftId: scopedDraft } } : activeRoute : from === 'history' ? client ? clientHistoryRoute(client) : historyRoute
    : typeof from === 'string' && uuidPattern.test(from) ? programRoute(from, client) : programsRoute;
  return <>
    <Copy kind="title">История упражнения</Copy>
    <Action label={from === 'active' ? 'К тренировке' : from === 'history' ? 'К журналу' : 'К программе'} href={back} replace />
    {!target || (clientId !== undefined && !client) ? <Card><Copy kind="error">Упражнение недоступно.</Copy></Card>
      : <ExerciseHistory key={`${target.kind}:${target.id}:${client ?? ''}`} target={target} client={client} draftId={from === 'active' ? scopedDraft : undefined} />}
  </>;
}

export function ExerciseHistory({ target, client, draftId }: { target: Target; client?: string; draftId?: string }) {
  const { flow, authorized, online, draft } = useWorkout();
  const draftSubject = draft.entries?.find((row) => row.id === draftId)?.subject;
  const { id, kind } = target;
  const load = useCallback(async () => {
    if (!authorized) return;
    const subject = client ? draftSubject?.cardId === client ? draftSubject : await flow.trainerSubject(client) : undefined;
    return flow.exerciseHistory({ id, kind }, subject);
  }, [flow, authorized, id, kind, client, draftSubject]);
  const { state, reload } = useFresh(flow.access, load);
  const [local, setLocal] = useState<ExerciseHistorySet[]>();
  useEffect(() => {
    if (client) return;
    let live = true;
    void flow.localExerciseHistory({ id, kind }).then((sets) => {
      if (live && flow.isCurrent()) setLocal(sets);
    }, () => undefined);
    return () => { live = false; };
  }, [flow, id, kind, client]);
  const result = authorized && state.kind === 'ready' ? state.value : undefined;
  const days = [...result?.days ?? []].filter(({ entries }) => entries.length > 0).sort((a, b) => b.date.localeCompare(a.date));
  const serverIds = new Set(days.flatMap(({ entries }) => entries.map((set) => set.set_id)));
  const retained = local?.filter((entry) => !result || (!entry.acknowledged && !serverIds.has(entry.id)));
  return <>
    {!authorized ? <Card><Copy>{!online ? 'Серверная история упражнений доступна только с сетью.' : 'Для чтения серверной истории подтвердите вход.'}</Copy></Card>
      : state.kind === 'error' ? <Card><Copy kind="error">Не удалось загрузить историю упражнения.</Copy>
        <Action label="Повторить" onPress={reload} /></Card> : <ReadStatus state={state} label="Загружаем историю…" />}
    {result && <Copy kind="heading">{result.name || 'Упражнение'}</Copy>}
    {result && !days.length && <Card><Copy>Нет записанных подходов на сервере.</Copy></Card>}
    {days.map(({ date, entries }) => <Card key={date}>
      <Copy kind="heading">{date}</Copy>
      {entries.map((set) => <Copy key={set.set_id} testID="mvp-exercise-history-set">{set.reps} повт. × {set.weight} кг</Copy>)}
    </Card>)}
    {!!retained?.length && <Card>
      <Copy kind="heading">Локальные записи</Copy>
      <Copy kind="muted">Локальные результаты не заменяют данные сервера и не подтверждают отправку.</Copy>
      {retained.map((entry) => <Copy key={entry.id} testID="mvp-local-exercise-history-set">{entry.date} · {entry.reps} повт. × {entry.weight} кг</Copy>)}
    </Card>}
  </>;
}
