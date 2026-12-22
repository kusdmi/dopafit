import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ProgramDay } from '../../domain/program';
import type { DownloadResult } from '../../data/programs/models';
import { uuidPattern } from '../../domain/identity';
import { sameBooking, workoutBooking, type WorkoutBooking } from '../../domain/personal-workout';
import { Plan, useRead, useRefresh } from './programs';
import { activeRoute, DraftProblem, receivedProgramRoute, receivedRoute, useWorkout, workoutError } from './runtime';
import { Action, Card, Copy, Empty, Loading, Status } from './ui';
import { HomeHeader } from './home-ui';
import { programCounts, ProgramHero, WorkoutRow } from './workout-design';

export function ReceivedScreen() {
  const { received, authorized } = useWorkout();
  const { read, retry } = useRead(received.list, received);
  const { working, error, refresh } = useRefresh(received);
  const reload = () => void refresh('catalog', () => received.refreshCatalog());
  useEffect(() => { if (authorized) reload(); }, [received, authorized]);
  const catalog = read.kind === 'ready' ? read.value : undefined;
  return <>
    <HomeHeader title="Программы тренера" />
    <Copy kind="muted">Копии от тренеров. Их нельзя редактировать как свои программы.</Copy>
    {!authorized && <Copy kind="muted">Без подтверждённого входа доступны скачанные копии. Для нового старта без сети нужен действующий допуск.</Copy>}
    <Action label={working ? 'Обновляем полученные…' : 'Обновить полученные'} tone="quiet" disabled={!authorized || !!working} onPress={reload} />
    {error && <Copy kind="error">{error}</Copy>}
    {read.kind === 'loading' && <Loading label="Читаем полученные программы…" />}
    {read.kind === 'error' && <Card><Copy kind="error">Не удалось прочитать каталог.</Copy><Action label="Повторить" onPress={retry} /></Card>}
    {read.kind === 'ready' && !working && !catalog?.entries.length && <Empty title={authorized ? 'Нет полученных программ в сохранённом каталоге.' : 'Нет сохранённых полученных программ.'} />}
    {catalog?.entries.map((p) => {
      const downloaded = catalog.downloads[p.id] === 'available';
      return <Card key={p.id} testID={`received-program-${p.id}`} style={{ padding: 0, borderWidth: 0 }}>
        <WorkoutRow title={p.name} subtitle={(downloaded ? 'На устройстве · ' : '') + programCounts(p.dayCount, p.exerciseCount)}
          label="Открыть полученную программу" href={receivedProgramRoute(p.id)} disabled={!authorized && !downloaded} />
      </Card>;
    })}
  </>;
}

export function ReceivedProgramScreen() {
  const { programId, eventId, eventVersion } = useLocalSearchParams<{ programId?: string; eventId?: string; eventVersion?: string }>();
  const booking = workoutBooking(eventId, eventVersion);
  return <>
    <HomeHeader title="Программа" />
    {typeof programId === 'string' && uuidPattern.test(programId) && (booking || (eventId === undefined && eventVersion === undefined))
      ? <ReceivedDetails key={programId + (booking?.id ?? '')} id={programId} booking={booking} /> : <Copy kind="title">Программа недоступна</Copy>}
  </>;
}

function ReceivedDetails({ id, booking }: { id: string; booking?: WorkoutBooking }) {
  const { received, flow, authorized, online, draft, busy, write } = useWorkout();
  const router = useRouter();
  const load = useCallback(async () => {
    try {
      const { download, problem } = await flow.inspect(id, true);
      return { download, problem };
    } catch (error) {
      return { download: await received.getDownload(id), problem: workoutError(error, 'Не удалось проверить локальный допуск.') };
    }
  }, [flow, received, id]);
  const { read, retry } = useRead(load, received, true);
  const { working, error, refresh } = useRefresh(received);
  const value = read.kind === 'ready' ? read.value : undefined;
  const downloaded = value?.download;
  const existing = draft.kind === 'ready' && draft.draft;
  const [attempt, setAttempt] = useState(0);
  const [denied, setDenied] = useState(false);
  const download = () => void refresh(id, async () => {
    // Deep links may arrive before the cached catalog exists. Resolve current
    // membership before opening a download ticket.
    const catalog = await received.refreshCatalog();
    if (catalog !== 'saved') return catalog;
    const result = (await received.list())?.entries.some((p) => p.id === id)
      ? await received.download(id) : 'unavailable';
    // The download may fail after an online preview was already rendered.
    // A definite denial must also retire that in-memory preview.
    if (result === 'unavailable' && received.access.isCurrent()) setDenied(true);
    return result;
  }, retry);
  if (denied) return <Card><Copy kind="title">Программа недоступна</Copy><Copy>Сервер больше не подтверждает доступ к копии.</Copy></Card>;
  return <>
    {error && <Copy kind="error">{error}</Copy>}
    {booking && <Copy kind="muted">Тренировка по назначению. Новый старт доступен онлайн в день события.</Copy>}
    {booking && existing && !sameBooking(booking, existing.booking) && <Copy>Сначала завершите или удалите другой личный черновик.</Copy>}
    {read.kind === 'loading' ? <Loading label="Читаем программу…" />
      : read.kind === 'error' ? <Card><Copy kind="error">Не удалось прочитать скачивание.</Copy><Action label="Повторить" onPress={retry} /></Card>
      : downloaded ? <>
        <Status testID="received-admission" tone={value.problem ? 'warning' : 'success'}>{value.problem
          ? workoutError(new Error(value.problem), value.problem) : 'Локальный допуск действует'}</Status>
        <Action label={working ? 'Скачиваем…' : 'Обновить скачивание'} disabled={!authorized || busy || !!working} onPress={download} />
        <DraftProblem />
        {existing && <Action href={activeRoute} label="Продолжить активную тренировку" tone="primary" disabled={busy} />}
        <ProgramView program={downloaded} downloaded dayAction={(day) => !existing && <Action
          label="Начать тренировку" tone="primary" testID={`received-start-${day.id}`}
          disabled={busy || !!working || draft.kind !== 'ready' || !!value.problem || !downloaded.programUpdatedAt
            || !day.slots.length || ((online || booking) && !authorized)}
          onPress={() => {
            const receivedVersion = downloaded.programUpdatedAt;
            if (receivedVersion) void write(() => flow.start(id, day.id, { receivedVersion }, booking), () => router.replace(activeRoute)).finally(retry);
          }} />} />
      </> : authorized ? <OnlinePreview key={attempt} id={id} working={!!working} download={download} retry={() => setAttempt((n) => n + 1)} />
      : <Card><Copy>Скачанной копии нет. Для просмотра подключитесь к серверу.</Copy></Card>}
  </>;
}

function OnlinePreview({ id, working, download, retry }: { id: string; working: boolean; download(): void; retry(): void }) {
  const { received } = useWorkout();
  const [result, setResult] = useState<DownloadResult | 'error'>();
  useEffect(() => {
    let live = true;
    const show = (value: DownloadResult | 'error') => { if (live && received.access.isCurrent()) setResult(value); };
    void received.preview(id).then(show, () => show('error'));
    return () => { live = false; };
  }, [received, id]);
  if (!result) return <Loading label="Загружаем полученную программу…" />;
  if (result === 'error') return <Card><Copy kind="error">Не удалось загрузить программу.</Copy><Action label="Повторить" onPress={retry} /></Card>;
  if (result.kind === 'unavailable') return <Copy kind="title">Программа недоступна</Copy>;
  return <>
    <ProgramView program={result.tree} />
    <Action label={working ? 'Скачиваем…' : 'Скачать копию'} tone="primary" disabled={working} onPress={download} />
  </>;
}

function ProgramView({ program, downloaded, dayAction }: {
  program: Extract<DownloadResult, { kind: 'available' }>['tree']; downloaded?: boolean; dayAction?(day: ProgramDay): ReactNode;
}) {
  return <>
    <ProgramHero name={program.name} days={program.days.length} exercises={program.days.reduce((n, day) => n + day.slots.length, 0)} />
    <Card>
      <Status tone="trainer">От тренера</Status>
      {program.sourceAuthorName && <Copy>Автор исходной программы: {program.sourceAuthorName}</Copy>}
      {downloaded && <Copy testID="received-downloaded">Скачано на устройство</Copy>}
    </Card>
    {!program.days.length && <Copy kind="muted">В программе пока нет дней.</Copy>}
    {program.days.map((day) => <Card key={day.id}>
      <Copy kind="heading">{day.name}</Copy>
      {!day.slots.length && <Copy kind="muted">В этом дне нет упражнений.</Copy>}
      {day.slots.map((slot) => <Plan key={slot.id} slot={slot} />)}
      {dayAction?.(day)}
    </Card>)}
  </>;
}
