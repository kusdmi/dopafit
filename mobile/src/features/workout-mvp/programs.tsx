import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import type { ProgramQueries, RefreshResult } from '../../data/programs/queries';
import { uuidPattern } from '../../domain/identity';
import { AccountRouteContext } from '../account-settings/shared';
import { sameBooking, workoutBooking, type WorkoutBooking } from '../../domain/personal-workout';
import type { ProgramSlot, ProgramVariant } from '../../domain/program';
import { canAssign } from '../../domain/trainer-client';
import { activeDraftRoute, clientProgramsRoute, DraftProblem, trainerClientRoute, editorRoute, programRoute, programsRoute, receivedProgramRoute, useWorkout, workoutError } from './runtime';
import { Action, Card, Copy, Divider, Empty, Loading, Status, styles, usePalette } from './ui';
import { radius, space, type } from './theme';
import { ExerciseHistoryLink } from './exercise-history';
import { useFresh } from '../trainer-workspace/state';
import { HomeGlyph, HomeHeader, HomeSheet } from './home-ui';
import { programCounts, ProgramHero, ProgramsTabs, WorkoutRow } from './workout-design';

type Read<T> = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; value: T };
export function useRead<T>(load: () => Promise<T>, queries: ProgramQueries, watchAdmission = false) {
  const [read, setRead] = useState<{ load: typeof load; attempt: number; result: Read<T> }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let running = false;
    let dirty = true;
    async function refresh() {
      if (running || !live) return;
      running = true;
      try {
        while (live && dirty) {
          dirty = false;
          let result: Read<T>;
          try { result = { kind: 'ready', value: await load() }; }
          catch { result = { kind: 'error' }; }
          if (live && !dirty && queries.access.isCurrent()) setRead({ load, attempt, result });
        }
      } finally { running = false; }
    }
    const changed = () => { dirty = true; void refresh(); };
    const off = queries.subscribe(changed);
    const timer = watchAdmission ? setInterval(() => { if (!running && AppState.currentState === 'active') changed(); }, 3_000) : undefined;
    const app = watchAdmission ? AppState.addEventListener('change', (next) => { if (next === 'active') changed(); }) : undefined;
    void refresh();
    return () => { live = false; off(); clearInterval(timer); app?.remove(); };
  }, [load, queries, attempt, watchAdmission]);
  return { read: read?.load === load && read.attempt === attempt ? read.result : ({ kind: 'loading' } as const), retry: () => setAttempt((n) => n + 1) };
}

const notices: Record<Exclude<RefreshResult, 'saved'>, string> = {
  unavailable: 'Сервер не подтвердил доступ к программе.',
  'refresh-error': 'Не удалось связаться с сервером. Предыдущие данные не изменены.',
  'storage-error': 'Не удалось сохранить данные на устройстве.',
  retired: 'Действие прервано. Проверьте подключение и вход в аккаунт.',
};

export function useRefresh(queries: ProgramQueries) {
  const { authorized } = useWorkout();
  const lock = useRef(false);
  const [working, setWorking] = useState<string>();
  const [error, setError] = useState<string>();
  async function refresh(target: string, action: () => Promise<RefreshResult>, onSaved?: () => void) {
    if (lock.current || !authorized || !queries.access.isCurrent()) return;
    lock.current = true; setWorking(target); setError(undefined);
    try {
      const result = await action();
      if (!queries.access.isCurrent()) return;
      if (result === 'saved') onSaved?.();
      else setError(notices[result]);
    } catch { if (queries.access.isCurrent()) setError(notices['storage-error']); }
    finally { lock.current = false; setWorking(undefined); }
  }
  return { working, error, refresh };
}

export function ProgramsScreen() {
  const { clientId, eventId, eventVersion, list } = useLocalSearchParams<{ clientId?: string; eventId?: string; eventVersion?: string; list?: string }>();
  const booking = workoutBooking(eventId, eventVersion);
  if ((clientId !== undefined && (typeof clientId !== 'string' || !uuidPattern.test(clientId))) ||
      ((eventId !== undefined || eventVersion !== undefined) && !booking)) return <MissingProgram />;
  return <ProgramList key={(clientId ?? 'personal') + (booking?.id ?? '')} clientId={clientId} booking={booking} downloadedOnly={list === 'downloaded'} />;
}

function ProgramList({ clientId, booking, downloadedOnly }: { clientId?: string; booking?: WorkoutBooking; downloadedOnly: boolean }) {
  const { queries, received, authorized, busy, trainerWorkspace } = useWorkout();
  const account = useContext(AccountRouteContext)?.account;
  const loadSubscription = useCallback(() => authorized && account && !clientId && !booking
    ? account.read('subscription') : Promise.resolve(undefined), [authorized, account, clientId, booking]);
  const subscription = useFresh(queries.access, loadSubscription);
  const tier = authorized && subscription.state.kind === 'ready' ? subscription.state.value : undefined;
  const limit = tier?.entitlements?.limits?.own_programs;
  const used = tier?.entitlements?.usage?.own_programs;
  const limitReached = tier?.is_active === false && typeof limit === 'number' && limit > 0 && typeof used === 'number' && used >= limit;
  const loadClientPrograms = useCallback(async () => {
    if (!authorized || clientId || booking || downloadedOnly || !account) return;
    if ((await account.read('profile'))?.user.role !== 'trainer') return;
    return trainerWorkspace.clientPrograms();
  }, [authorized, clientId, booking, downloadedOnly, account, trainerWorkspace]);
  const clientPrograms = useFresh(trainerWorkspace.access, loadClientPrograms);
  const plannedForClients = authorized && !clientId && !booking && !downloadedOnly && clientPrograms.state.kind === 'ready'
    ? clientPrograms.state.value ?? [] : [];
  const { read, retry } = useRead(queries.list, queries);
  const copies = useRead(received.list, received);
  const { working, error, refresh } = useRefresh(queries);
  const { refresh: refreshCopies, working: copiesLoading, error: copiesError } = useRefresh(received);
  const refreshCatalog = () => void refresh('catalog', queries.refreshCatalog.bind(queries));
  useEffect(() => { if (authorized) refreshCatalog(); }, [queries, authorized]);
  const reloadCopies = () => void refreshCopies('catalog', () => received.refreshCatalog());
  useEffect(() => { if (authorized && !clientId && !booking) reloadCopies(); }, [received, authorized, clientId, booking]);
  const catalog = read.kind === 'ready' ? read.value : undefined;
  const own = catalog?.entries.filter((p) => !downloadedOnly || catalog.downloads[p.id] === 'available') ?? [];
  const copyCatalog = copies.read.kind === 'ready' ? copies.read.value : undefined;
  const receivedRows = (clientId || booking ? [] : copyCatalog?.entries ?? []).filter((p) =>
    !downloadedOnly || copyCatalog?.downloads[p.id] === 'available');
  return <>
    <Copy kind="title">{clientId ? 'Выберите программу для клиента' : 'Программы'}</Copy>
    {!clientId && !booking && <ProgramsTabs selected={downloadedOnly ? 'downloaded' : 'mine'} />}
    {clientId && <Action href={trainerClientRoute(clientId)} label="К карточке клиента" />}
    <DraftProblem />
    {error && <Card><Copy kind="error">{error}</Copy><Action label="Обновить каталог" onPress={refreshCatalog} disabled={!authorized || !!working} /></Card>}
    {copiesError && !clientId && !booking && <Card><Copy kind="error">{copiesError}</Copy>
      <Action label="Обновить полученные" onPress={reloadCopies} disabled={!authorized || !!copiesLoading} /></Card>}
    {(read.kind === 'loading' || !!working && !catalog) && <Loading label="Читаем программы…" />}
    {read.kind === 'error' && <Card><Copy kind="error">Не удалось прочитать программы.</Copy><Action label="Повторить" onPress={retry} /></Card>}
    {read.kind === 'ready' && <>
      {!working && !copiesLoading && !own.length && !receivedRows.length && <Empty
        title={downloadedOnly ? 'Нет скачанных программ' : 'Здесь будут ваши программы'}
        description={downloadedOnly ? 'Скачайте программу онлайн, чтобы открыть её без сети.' : 'Создайте программу или сохраните копию стандартной.'} />}
      {own.map((p) => {
        const downloaded = catalog?.downloads[p.id] === 'available';
        return <View key={p.id} testID={`mvp-program-${p.id}`}>
          <WorkoutRow title={p.name} subtitle={programCounts(p.dayCount, p.exerciseCount) + (downloaded && !downloadedOnly ? ' · На устройстве' : '')}
            href={programRoute(p.id, clientId, booking)} label={downloaded ? 'Открыть программу' : p.name}
            testID={downloaded ? `mvp-open-${p.id}` : undefined} disabled={busy} />
          {!downloaded && <Action label="Скачать" testID={`mvp-download-${p.id}`} tone="accent"
            busy={working === p.id} disabled={!authorized || !!working} onPress={() => void refresh(p.id, () => queries.download(p.id))} />}
        </View>;
      })}
    </>}
    {!!receivedRows.length && <Copy kind="heading">Программы тренера</Copy>}
    {receivedRows.map((p) => <WorkoutRow key={p.id} title={p.name} subtitle={programCounts(p.dayCount, p.exerciseCount)}
      href={receivedProgramRoute(p.id)} disabled={!authorized && copyCatalog?.downloads[p.id] !== 'available'} />)}
    {!!plannedForClients.length && <Copy kind="heading">Программы клиентов</Copy>}
    {plannedForClients.map((p) => <WorkoutRow key={p.id} title={p.name}
      subtitle={[p.clientName, programCounts(p.dayCount, p.exerciseCount)].filter(Boolean).join(' · ')}
      href={{ pathname: '/workout/program', params: { programId: p.id, clientId: p.clientId, clientCopy: '1' } }} />)}
    {!clientId && !booking && <>
      <WorkoutRow title="Все упражнения" subtitle="Каталог и избранное" kind="exercise" href="/workout/exercises" />
      {!downloadedOnly && limitReached && <Card variant="quiet">
        <Copy kind="heading">Лимит программ</Copy>
        <Copy kind="muted">Личных программ {used} из {limit}.</Copy>
        <Action label="Подробнее о Premium" href={{ pathname: '/workout/account', params: { section: 'Premium' } }} />
      </Card>}
      {!downloadedOnly && <Action label="Создать программу" displayLabel="Создать свою программу"
        href={editorRoute()} tone="primary" disabled={!authorized || limitReached} />}
    </>}
  </>;
}

export function ProgramScreen() {
  const { programId, clientId, eventId, eventVersion, templateId, clientCopy } = useLocalSearchParams<{
    programId?: string; clientId?: string; eventId?: string; eventVersion?: string; templateId?: string; clientCopy?: string;
  }>();
  if (clientCopy !== undefined) return clientCopy === '1' && typeof programId === 'string' && uuidPattern.test(programId)
    && typeof clientId === 'string' && uuidPattern.test(clientId) && eventId === undefined && eventVersion === undefined && templateId === undefined
    ? <ClientProgramDetails key={programId + clientId} id={programId} clientId={clientId} /> : <MissingProgram />;
  if (templateId !== undefined) return typeof templateId === 'string' && uuidPattern.test(templateId)
    && programId === undefined && clientId === undefined && eventId === undefined && eventVersion === undefined
    ? <StandardDetails key={templateId} id={templateId} /> : <MissingProgram />;
  const booking = workoutBooking(eventId, eventVersion);
  if ((eventId !== undefined || eventVersion !== undefined) && !booking) return <MissingProgram />;
  return typeof programId === 'string' && uuidPattern.test(programId)
    && (clientId === undefined || (typeof clientId === 'string' && uuidPattern.test(clientId)))
    ? <ProgramDetails key={(clientId ?? 'personal') + programId + (booking?.id ?? '')} id={programId} clientId={clientId} booking={booking} /> : <MissingProgram />;
}

function ClientProgramDetails({ id, clientId }: { id: string; clientId: string }) {
  const { trainerWorkspace, authorized } = useWorkout();
  const load = useCallback(() => authorized ? trainerWorkspace.clientProgram(id, clientId) : Promise.resolve(undefined),
    [authorized, id, clientId, trainerWorkspace]);
  const { state, reload } = useFresh(trainerWorkspace.access, load, authorized ? 15_000 : undefined);
  const value = authorized && state.kind === 'ready' ? state.value : undefined;
  return <>
    <HomeHeader title="Программа" />
    {!authorized ? <Empty title="Программа клиента доступна онлайн" /> : state.kind === 'loading' ? <Loading label="Проверяем доступ…" />
      : state.kind === 'error' ? <Empty title="Программа недоступна"><Action label="Повторить" onPress={reload} /></Empty> : null}
    {value && <>
      <Status tone="trainer">Для клиента{value.clientName ? ` · ${value.clientName}` : ''}</Status>
      <ProgramHero name={value.program.name} days={value.program.days.length}
        exercises={value.program.days.reduce((total, day) => total + day.slots.length, 0)} />
      {value.program.days.map((day) => <Card key={day.id}><Copy kind="heading">{day.name}</Copy>
        {day.slots.map((slot) => <Plan key={slot.id} slot={slot} />)}</Card>)}
      <Action href={trainerClientRoute(clientId)} label="Карточка клиента" />
    </>}
  </>;
}

function StandardDetails({ id }: { id: string }) {
  const { editor, authorized } = useWorkout();
  const load = useCallback(() => authorized ? editor.fromTemplate(id) : Promise.resolve(undefined), [authorized, editor, id]);
  const { state, reload } = useFresh(editor.access, load);
  const program = authorized && state.kind === 'ready' ? state.value : undefined;
  return <>
    <HomeHeader title="Программа" />
    {!authorized ? <Empty title="Шаблон доступен онлайн" /> : state.kind === 'loading' ? <Loading label="Загружаем шаблон…" />
      : state.kind === 'error' ? <Empty title="Не удалось открыть шаблон"><Action label="Повторить" onPress={reload} /></Empty> : null}
    {program && <>
      <ProgramHero name={program.name.replace(/ \(копия\)$/, '')} days={program.days.length}
        exercises={program.days.reduce((total, day) => total + day.slots.length, 0)} />
      {program.days.map((day) => <Card key={day.id}>
        <Copy kind="heading">{day.name}</Copy>
        {day.slots.map((slot) => <Plan key={slot.id} slot={{ ...slot, position: 0, variants: slot.variants.map((variant, order) => ({
          id: variant.id, exerciseId: variant.exercise?.id ?? null, name: variant.exercise?.name ?? 'Упражнение',
          order, sets: Number(variant.sets), reps: Number(variant.reps),
        })) }} />)}
      </Card>)}
      <Action label="Создать свою копию" tone="primary" href={{ pathname: '/workout/editor', params: { templateId: id } }} />
    </>}
  </>;
}

function MissingProgram() {
  return <Card><Copy kind="title">Программа недоступна</Copy><Copy>Откройте скачанную программу из списка.</Copy>
    <Action href={programsRoute} replace label="К списку программ" />
  </Card>;
}

function ProgramDetails({ id, clientId, booking }: { id: string; clientId?: string; booking?: WorkoutBooking }) {
  const { queries, flow, authorized, draft, busy, write } = useWorkout();
  const account = useContext(AccountRouteContext)?.account;
  const loadRole = useCallback(() => account && authorized ? account.read('profile') : Promise.resolve(undefined), [account, authorized]);
  const role = useFresh(queries.access, loadRole).state;
  const trainer = authorized && role.kind === 'ready' && role.value?.user.role === 'trainer';
  const router = useRouter();
  const c = usePalette();
  const [selected, setSelected] = useState<string>();
  const [menu, setMenu] = useState(false);
  const [share, setShare] = useState(false);
  const [exercise, setExercise] = useState<ProgramVariant>();
  const { working, error, refresh } = useRefresh(queries);
  const load = useCallback(async () => {
    try {
      const { download, problem } = await flow.inspect(id);
      return { download, problem };
    } catch (error) {
      return { download: await queries.getDownload(id), problem: workoutError(error, 'Не удалось проверить локальный допуск.') };
    }
  }, [queries, flow, id]);
  const { read, retry } = useRead(load, queries, true);
  const value = read.kind === 'ready' ? read.value : undefined;
  const program = value?.download;
  const day = program?.days.find((item) => item.id === selected);
  const existing = draft.kind === 'ready' && (clientId ? draft.entries?.find((row) => row.subject?.cardId === clientId) : draft.draft);
  if (read.kind === 'loading') return <Loading label="Читаем программу…" />;
  if (read.kind === 'error') return <Card><Copy kind="error">Не удалось прочитать программу.</Copy><Action label="Повторить" onPress={retry} /></Card>;
  if (!program && authorized) return <ProgramPreview id={id} download={() => void refresh(id, () => queries.download(id), retry)}
    busy={!!working || busy} error={error} editable={!clientId && !booking} />;
  if (!program) return <Card><Copy kind="title">Программа недоступна</Copy>
    <Copy>Если у вас есть доступ, скачайте программу перед тренировкой.</Copy>
    <Action href={clientId || booking ? clientProgramsRoute(clientId, booking) : programsRoute} label="К списку программ" />
    <Action label="Скачать программу" disabled={!authorized || busy || !!working}
      onPress={() => void refresh(id, () => queries.download(id), retry)} />
    {error && <Copy kind="error">{error}</Copy>}
  </Card>;
  return <>
    <HomeHeader title="Программа" trailing={<Action label="Действия с программой"
      adornment={<HomeGlyph path="M5 12h.01M12 12h.01M19 12h.01" color={c.muted} />} onPress={() => setMenu(true)} />} />
    <ProgramHero name={program.name} days={program.days.length} exercises={program.days.reduce((n, item) => n + item.slots.length, 0)} />
    {booking && <Copy kind="muted">Тренировка по календарю. Новый старт доступен онлайн в день события.</Copy>}
    {booking && existing && !sameBooking(booking, existing.booking) && <Copy>Сначала завершите или удалите другой черновик этого участника.</Copy>}
    {clientId && <Copy kind="heading">Тренировка за клиента · новый старт только онлайн</Copy>}
    <Status testID="mvp-admission" tone={value.problem ? 'warning' : 'success'}>{value.problem ? workoutError(new Error(value.problem), value.problem) : 'Локальный допуск действует'}</Status>
    {error && <Copy kind="error">{error}</Copy>}
    <DraftProblem />
    {!program.days.length && <Copy kind="muted">В программе пока нет дней.</Copy>}
    <View style={styles.stack}>
      {program.days.map((item) => <Card key={item.id} style={{ borderWidth: 0 }}>
        <Action selected={item.id === day?.id} disabled={busy} appearance="list" tone="quiet" style={{ paddingHorizontal: 0 }}
          label={`${item.name} · ${item.slots.length} упр.`} onPress={() => setSelected(item.id === day?.id ? undefined : item.id)}
          adornment={<View style={[styles.row, { width: '100%' }]}>
            <View style={{ flex: 1 }}><Copy kind="heading">{item.name}</Copy><Copy kind="muted">{item.slots.length} упр.</Copy></View>
            <HomeGlyph color={c.muted} path={item.id === day?.id ? 'm5 15 7-7 7 7' : 'm5 9 7 7 7-7'} />
          </View>} />
        {item.id === day?.id && (!item.slots.length ? <Copy kind="muted">В этом дне нет упражнений.</Copy>
          : item.slots.map((slot) => <Plan key={slot.id} slot={slot} open={setExercise} />))}
      </Card>)}
    </View>
    {!clientId && !booking && <Action href={editorRoute(id)} label="Редактировать" displayLabel="Изменить тренировку" disabled={!authorized || busy || !!working} />}
    {existing ? <Action href={activeDraftRoute(existing)} label="Продолжить активную тренировку" tone="primary" disabled={busy} /> :
      <Action label={busy ? 'Сохраняем тренировку…' : clientId ? 'Начать тренировку за клиента' : 'Начать тренировку'} tone="primary"
        disabled={busy || !!working || draft.kind !== 'ready' || (!clientId && !!value.problem) || (!!(clientId || booking) && !authorized) || !day?.slots.length}
        onPress={() => {
          if (day) void write(() => clientId ? flow.startForClient(id, day.id, clientId, program.programUpdatedAt, booking) : flow.start(id, day.id, undefined, booking), (result) => { if (result.state === 'active') router.replace(activeDraftRoute(result.draft)); }).finally(retry);
        }} />}
    {menu && <HomeSheet title="Программа" close={() => setMenu(false)} busy={!!working}>
      <Action label={working ? 'Обновляем скачивание…' : 'Обновить скачивание'} disabled={!authorized || busy || !!working}
        onPress={() => void refresh(id, () => queries.download(id), () => { setMenu(false); retry(); })} />
      {trainer && !clientId && !booking && <Action label="Передать клиенту" onPress={() => { setMenu(false); setShare(true); }} />}
    </HomeSheet>}
    {share && <ProgramShare programId={id} close={() => setShare(false)} />}
    {exercise && <HomeSheet title={exercise.name || 'Упражнение'} busy={false} close={() => setExercise(undefined)}>
      <Copy kind="muted">{exercise.sets} × {exercise.reps}</Copy>
      <ExerciseHistoryLink variant={exercise} disabled={busy} from={id} clientId={clientId} />
      {exercise.exerciseId && <Action label="Детали упражнения" href={{ pathname: '/workout/exercise', params: { exerciseId: exercise.exerciseId } }}
        onPress={() => setExercise(undefined)} />}
    </HomeSheet>}
  </>;
}

function ProgramShare({ programId, close }: { programId: string; close(): void }) {
  const { connections, authorized } = useWorkout();
  const load = useCallback(() => authorized ? connections.read() : Promise.resolve(undefined), [authorized, connections]);
  const { state, reload } = useFresh(connections.access, load);
  const snapshot = authorized && state.kind === 'ready' && state.value?.role === 'trainer' ? state.value : undefined;
  const program = snapshot?.programs.find((row) => row.id === programId);
  const clients = snapshot?.clients.filter((row) => canAssign('trainer', row)) ?? [];
  const [checked, select] = useState<string>();
  const [response, setResponse] = useState<'done' | 'error' | 'ambiguous'>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  return <HomeSheet title="Передать программу" close={close} busy={busy}>
    {!authorized ? <Copy kind="muted">Передача программы доступна онлайн.</Copy>
      : state.kind === 'loading' ? <Loading label="Проверяем список клиентов…" />
      : state.kind === 'error' ? <Action label="Повторить" onPress={reload} />
      : !program ? <Copy kind="muted">Программа больше недоступна для передачи.</Copy>
      : !clients.length ? <Copy kind="muted">Нужен клиент с активной связью и аккаунтом.</Copy>
      : <>
        <Copy kind="muted">Клиент получит отдельную копию текущей версии программы.</Copy>
        {clients.map((client) => <Action key={client.id} label={client.name || 'Клиент'} selected={checked === client.id}
          appearance="list" disabled={busy || !!response} onPress={() => select(client.id)} />)}
        <Action label="Передать копию" tone="primary" disabled={!clients.some((client) => client.id === checked) || !!response}
          busy={busy} onPress={() => {
            if (!checked || lock.current) return;
            lock.current = true; setBusy(true);
            void connections.execute({ kind: 'assign', clientId: checked, program }).then((result) => {
              if (!connections.access.isCurrent()) return;
              setResponse(result.kind === 'success' && result.copyId ? 'done' : result.kind === 'ambiguous' ? 'ambiguous' : 'error');
            }, () => { if (connections.access.isCurrent()) setResponse('ambiguous'); })
              .finally(() => { lock.current = false; if (connections.access.isCurrent()) setBusy(false); });
          }} />
      </>}
    {response && <Copy kind={response === 'done' ? 'body' : 'error'}>{response === 'done' ? 'Копия передана клиенту.'
      : response === 'ambiguous' ? 'Результат передачи не подтверждён. Проверьте список у клиента перед повтором.'
        : 'Не удалось передать программу. Проверьте состояние связи и доступ.'}</Copy>}
  </HomeSheet>;
}

function ProgramPreview({ id, busy, error, download, editable }: { id: string; busy: boolean; error?: string; download(): void; editable: boolean }) {
  const { queries } = useWorkout();
  const load = useCallback(() => queries.preview(id), [queries, id]);
  const { read, retry } = useRead(load, queries);
  const program = read.kind === 'ready' && read.value.kind === 'available' ? read.value.tree : undefined;
  return <>
    <HomeHeader title="Программа" />
    {read.kind === 'loading' ? <Loading label="Загружаем программу…" />
      : read.kind === 'error' ? <Empty title="Не удалось загрузить программу"><Action label="Повторить" onPress={retry} /></Empty>
      : !program ? <Empty title="Программа недоступна" />
      : <>
        <ProgramHero name={program.name} days={program.days.length} exercises={program.days.reduce((n, item) => n + item.slots.length, 0)} />
        {program.days.map((day) => <Card key={day.id}><Copy kind="heading">{day.name}</Copy>{day.slots.map((slot) => <Plan key={slot.id} slot={slot} />)}</Card>)}
        {editable && <Action label="Редактировать" displayLabel="Изменить тренировку" href={editorRoute(id)} />}
        <Action label="Скачать программу" tone="primary" busy={busy} onPress={download} />
      </>}
    {error && <Copy kind="error">{error}</Copy>}
  </>;
}

export function Plan({ slot, open }: { slot: ProgramSlot; open?(variant: ProgramVariant): void }) {
  const c = usePalette();
  return <View style={styles.stack}>
    <Divider />
    {slot.kind === 'drop_set' && <Status tone="warning">Дроп-сет</Status>}
    {slot.variants.map((v) => {
      const alternative = slot.kind !== 'drop_set' && v.order > 0;
      const name = (slot.kind === 'drop_set' ? `${v.order + 1}. ` : '') + (v.name || 'Упражнение');
      const content = <View style={{ flex: 1 }}>
        {alternative && <Text style={[type.caption, { color: c.accentInk }]}>Альтернатива</Text>}
        <Text style={[type.label, { color: c.text }]}>{name}</Text>
        <Copy kind="muted">{v.sets} × {v.reps}</Copy>
      </View>;
      return <View key={v.id} style={alternative && { padding: space.xs, borderRadius: radius.control, backgroundColor: c.inset }}>
        {open ? <Action label={name} tone="quiet" appearance="list" style={{ paddingHorizontal: space.xxs }} onPress={() => open(v)}
          adornment={<View style={[styles.row, { width: '100%' }]}>{content}<HomeGlyph color={alternative ? c.accentInk : c.muted} path="m9 5 6 7-6 7" /></View>} /> : content}
      </View>;
    })}
  </View>;
}
