import { useNetworkState } from 'expo-network';
import { StatusBar } from 'expo-status-bar';
import { Link, useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { AccountCalendar } from '../../data/account-calendar';
import type { HomeDashboard } from '../../data/home-dashboard';
import type { AccountSettings, SettingsDevice } from '../../data/account-settings';
import type { Measurements } from '../../data/measurements';
import type { OfflineWorkoutFlow } from '../../data/offline-workout';
import type { ProgramQueries } from '../../data/programs/queries';
import type { ProgramEditor } from '../../data/programs/editor';
import type { LocalAccess, Session } from '../../data/session';
import type { TrainerClientFlow } from '../../data/trainer-client';
import type { TrainerWorkspace } from '../../data/trainer-workspace';
import type { WorkoutSummaryExport } from '../../data/workout-history';
import type { OfflineDraft } from '../../domain/offline-workout';
import type { WorkoutBooking } from '../../domain/personal-workout';
import { invitationCode } from '../../domain/invitation';
import { AccountRouteContext } from '../account-settings/shared';
import { EmailReminder } from '../account-settings/email-reminder';
import { AccountFlow, type AccountCooldowns, type AccountMode } from './account-flow';
import { FirstLaunch } from './first-launch';
import { Onboarding } from './onboarding';
import { SignIn } from './sign-in';
import { WorkoutNavigation, WorkoutShortcuts } from './navigation';
import { WorkoutHost } from './workout-router';
import { GlassSurface } from './glass';
import { radius, space, type, usePalette } from './theme';
import { AccountThemeContext, Action, Brand, Card, Copy, Frame, FrameAccessory, Loading, Status, styles, useThemeMode, useWideRail } from './ui';

export const programsRoute = '/workout/programs' as const;
export const homeRoute = '/workout/home' as const;
export const notificationsRoute = '/workout/notifications' as const;
const accountRoute = '/workout/account' as const;
export const activeRoute = '/workout/active' as const;
export const activeDraftRoute = (draft: OfflineDraft) => draft.subject
  ? { pathname: activeRoute, params: { draftId: draft.id } } : activeRoute;
export const historyRoute = '/workout/history' as const;
export const trainingAnalyticsRoute = (clientId?: string) => ({
  pathname: '/workout/analytics' as const, params: clientId === undefined ? {} : { clientId },
});
export const workoutSummaryRoute = (sessionId: string, clientId?: string) => ({ pathname: '/workout/workout-summary' as const,
  params: { sessionId, ...(clientId && { clientId }) } });
export const clientHistoryRoute = (clientId: string) => ({ pathname: historyRoute, params: { clientId } });
const bookingParams = (booking?: WorkoutBooking) => booking ? { eventId: booking.id, eventVersion: booking.expected_updated_at } : {};
export const clientProgramsRoute = (clientId?: string, booking?: WorkoutBooking) => ({ pathname: programsRoute,
  params: { ...bookingParams(booking), ...(clientId && { clientId }) } });
export const clientCalendarRoute = '/workout/client-calendar' as const;
export const templatesRoute = '/workout/templates' as const;
export const measurementsRoute = (clientId?: string) => ({ pathname: '/workout/measurements' as const, params: clientId === undefined ? {} : { clientId } });
export const progressRoute = (clientId?: string) => ({ pathname: '/workout/progress' as const, params: clientId === undefined ? {} : { clientId } });
export const connectionsRoute = '/workout/connections' as const;
export const trainerRoute = '/workout/trainer' as const;
export const trainerCalendarRoute = '/workout/trainer-calendar' as const;
export const trainerClientRoute = (clientId: string) => ({ pathname: '/workout/trainer-client' as const, params: { clientId } });
export const assignmentRoute = (clientId: string, programId?: string, booking?: WorkoutBooking) => ({ pathname: connectionsRoute,
  params: { clientId, ...(programId && { programId }), ...bookingParams(booking) } });
export const receivedRoute = '/workout/received' as const;
export const receivedProgramRoute = (programId: string, booking?: WorkoutBooking) => ({ pathname: '/workout/received-program' as const,
  params: { programId, ...bookingParams(booking) } });
export const programRoute = (programId: string, clientId?: string, booking?: WorkoutBooking) => ({ pathname: '/workout/program' as const,
  params: { programId, ...(clientId && { clientId }), ...bookingParams(booking) } });
export const editorRoute = (programId?: string) => ({ pathname: '/workout/editor' as const, params: programId ? { programId } : {} });

const messages: Record<string, string> = {
  'program-changed': 'Программа могла измениться. Скачайте актуальную версию для нового старта.',
  'no-admission': 'Нет подтверждённого допуска. Обновите скачивание онлайн.',
  'admission-refresh-required': 'Не удалось подтвердить допуск. Проверьте подключение и вход в аккаунт.',
  expired: 'Допуск истёк. Обновите скачивание онлайн.',
  'clock-rollback': 'Часы устройства переведены назад. Обновите скачивание онлайн.',
  'download-unavailable': 'Скачивание недоступно. Выберите программу и скачайте её снова.',
  'server-denied': 'Сервер не разрешил старт. Проверьте доступ и обновите скачивание онлайн.',
  'stale-revision': 'Тренировка изменилась в другой вкладке. Проверьте актуальные подходы перед повтором.',
  'different-active-workout': 'Уже начата тренировка другого дня. Продолжите её или удалите черновик.',
  'legacy-active-workout': 'На устройстве есть незавершённая тренировка старого формата. Сохранённые данные не изменены.',
  'invalid-set': 'Подход не записан. Проверьте повторы (1–999), вес (0–2000 кг) и часы устройства.',
  'missing-set': 'Подход уже отсутствует. Проверьте актуальную тренировку.',
  'invalid-timer': 'Не удалось сохранить таймер. Проверьте часы устройства.',
  'choice-locked': 'Этот вариант недоступен для выбранного упражнения.',
  'no-performed-sets': 'Для завершения запишите хотя бы один подход.',
  'calendar-changed': 'Событие изменилось или недоступно. Откройте календарь и проверьте назначение.',
  'day-unavailable': 'В этом дне нет доступных упражнений.',
  'coordination-unavailable': 'В этом браузере недоступна безопасная запись. Попробуйте другой браузер.',
  'local-access-closed': 'Локальный доступ закрыт. Откройте сохранённые данные снова.',
};
export const workoutError = (error: unknown, fallback: string) => (error instanceof Error && messages[error.message]) || fallback;

export type Wiring = {
  session: Session;
  settingsDevice: SettingsDevice;
  firstLaunch: { seen(): Promise<boolean>; finish(): Promise<void> };
  exportWorkoutSummary?: WorkoutSummaryExport;
  openAccountCalendar(access: LocalAccess): AccountCalendar;
  openHomeDashboard(access: LocalAccess): HomeDashboard;
  openAccountSettings(access: LocalAccess): AccountSettings;
  openPrograms(access: LocalAccess): ProgramQueries;
  openReceived(access: LocalAccess): ProgramQueries;
  openConnections(access: LocalAccess): TrainerClientFlow;
  openTrainerWorkspace(access: LocalAccess): TrainerWorkspace;
  openMeasurements(access: LocalAccess): Measurements;
  openEditor(access: LocalAccess, queries: ProgramQueries, flow: OfflineWorkoutFlow): ProgramEditor;
  openWorkout(access: LocalAccess): Promise<OfflineWorkoutFlow>;
};
type Outcome = Awaited<ReturnType<OfflineWorkoutFlow['start']>>;
type DraftRead = { kind: 'loading' | 'error' | 'ready'; draft?: OfflineDraft; entries?: readonly OfflineDraft[] };
type Resources = {
  accountCalendar: AccountCalendar;
  homeDashboard: HomeDashboard;
  queries: ProgramQueries;
  received: ProgramQueries;
  connections: TrainerClientFlow;
  trainerWorkspace: TrainerWorkspace;
  measurements: Measurements;
  editor: ProgramEditor;
  flow: OfflineWorkoutFlow;
  exportWorkoutSummary?: WorkoutSummaryExport;
};
type Runtime = Resources & {
  online: boolean;
  draft: DraftRead;
  readDraft(): Promise<void>;
  write(command: () => Promise<Outcome>, onCommit?: (result: Outcome) => void, finishedId?: string): Promise<void>;
  writeError?: string;
  busy: boolean;
  authorized: boolean;
};
const Context = createContext<Runtime | null>(null);
export function useWorkout() {
  const value = useContext(Context);
  if (!value) throw new Error('Workout route must be mounted under its owner scope');
  return value;
}

export function WorkoutSession({ wiring }: { wiring: Wiring }) {
  const { settingsDevice } = wiring;
  const install = useSyncExternalStore(settingsDevice.subscribeInstall, settingsDevice.installSnapshot, settingsDevice.initialInstallSnapshot);
  const { session } = wiring;
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const network = useNetworkState();
  const online = network.isConnected === true && network.isInternetReachable !== false;
  const sessionAuthorized = state.online && state.server === 'authorized';
  const authorized = sessionAuthorized && !state.onboardingPending;
  const router = useRouter();
  const pathname = usePathname();
  const wide = useWideRail();
  const systemTheme = useThemeMode();
  const params = useGlobalSearchParams();
  const invite = invitationCode(params.invite);
  const entry = pathname === homeRoute && params.entry === '1';
  const offered = useRef<string>(undefined);
  const [ownerAttempt, setOwnerAttempt] = useState(0);
  const [connect, setConnect] = useState(false);
  const [accountMode, setAccountMode] = useState<AccountMode>();
  const [signInSeed, setSignInSeed] = useState<{ email?: string; byCode?: boolean }>();
  const [firstSeen, setFirstSeen] = useState<boolean>();
  const [entrySignIn, setEntrySignIn] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [signInNotice, setSignInNotice] = useState<string>();
  const cooldowns = useRef<AccountCooldowns>(new Map());
  const retiring = useRef(false);
  const local = state.local?.isCurrent() ? state.local : undefined;
  const account = useMemo(() => local ? wiring.openAccountSettings(local) : undefined, [local, wiring]);
  const [theme, setTheme] = useState<{ account: AccountSettings; value: string }>();
  const [offlineTheme, setOfflineTheme] = useState<{ account: AccountSettings; value: string }>();
  const themeRevision = useRef(0);
  useEffect(() => {
    let live = true;
    if (!account) { setTheme(undefined); setOfflineTheme(undefined); return; }
    if (!authorized) return;
    setOfflineTheme(undefined);
    const revision = themeRevision.current;
    void account.read('preferences').then((prefs) => {
      if (live && prefs && account.access.isCurrent() && revision === themeRevision.current) {
        setTheme({ account, value: prefs.theme });
      }
    });
    return () => { live = false; };
  }, [account, authorized]);
  const onTheme = useCallback((value: string) => {
    if (!account?.access.isCurrent()) return;
    themeRevision.current++;
    setTheme((previous) => previous?.account === account && previous.value === value ? previous : { account, value });
  }, [account]);
  useEffect(() => {
    void session.bootstrap(false);
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') void session.revalidate(); });
    return () => sub.remove();
  }, [session]);
  useEffect(() => { session.setOnline(online); }, [online, session]);
  useEffect(() => {
    if (!state.online || !state.identity || state.server !== 'unconfirmed' || state.phase !== 'idle') return;
    const timer = setTimeout(() => void session.revalidate(), 15_000);
    return () => clearTimeout(timer);
  }, [session, state.online, state.identity, state.server, state.phase]);
  useEffect(() => {
    if (!entry || firstSeen !== undefined) return;
    let live = true;
    void wiring.firstLaunch.seen().then((seen) => { if (live) setFirstSeen(seen); })
      .catch(() => { if (live) setFirstSeen(false); });
    return () => { live = false; };
  }, [entry, firstSeen, wiring]);
  useEffect(() => {
    if (sessionAuthorized) { setAccountMode(undefined); setSignInSeed(undefined); }
    if (sessionAuthorized || !state.online) setConnect(false);
  }, [sessionAuthorized, state.online]);
  useEffect(() => {
    if (state.accountExit === 'deleted') setEntrySignIn(false);
  }, [state.accountExit]);
  const busy = state.phase !== 'idle';
  const guest = !sessionAuthorized && (state.phase === 'idle' || state.phase === 'login') && (!local || connect);
  useEffect(() => {
    if (!invite || offered.current === invite || sessionAuthorized || state.identity || !guest || state.phase !== 'idle') return;
    offered.current = invite;
    setAccountMode('register');
  }, [invite, sessionAuthorized, state.identity, guest, state.phase]);
  useEffect(() => {
    // An existing account is never a referral recipient through sign-in. Once
    // a user is verified, neither logout nor navigation should carry the link forward.
    if (invite && sessionAuthorized) router.replace(programsRoute);
  }, [invite, sessionAuthorized, router]);
  const showOnboarding = state.onboarding && (!state.online || state.server !== 'needs_auth');
  const showWelcome = guest && !accountMode && !showOnboarding && (welcomeOpen || !entrySignIn &&
    (state.accountExit === 'deleted' || entry && !state.identity));
  function openAccount(mode: AccountMode) { session.cancelSignIn(); setAccountMode(mode); }
  function leaveSession() {
    if (retiring.current) return;
    retiring.current = true;
    setConnect(false);
    setAccountMode(undefined);
    setSignInSeed(undefined);
    setSignInNotice(undefined);
    setWelcomeOpen(false);
    setEntrySignIn(false);
    void session.logout().finally(() => { retiring.current = false; });
    router.replace(entry ? { pathname: homeRoute, params: { entry: '1' } } : programsRoute);
  }

  const workspace = !!local && !state.onboardingPending && !accountMode && (!connect || authorized);
  const { resources, failed: ownerFailed } = useOwnerResources(state.onboardingPending ? undefined : local, wiring, ownerAttempt);
  const runtime = useOwnerRuntime(resources, state.online, authorized);
  const navLocked = !!runtime?.busy;
  const accessForm = !workspace && (guest || !!accountMode || !!showOnboarding);
  const rail = workspace && wide;
  const homeSection = workspace && [homeRoute, clientCalendarRoute, trainerCalendarRoute, notificationsRoute].some((route) => route === pathname);
  const workoutSection = workspace && !wide && ['programs', 'program', 'templates', 'received', 'received-program', 'editor',
    'active', 'exercises', 'exercise', 'exercise-history', 'workout-summary'].some((route) => pathname === `/workout/${route}`);
  const measurementSection = pathname === '/workout/measurements' || pathname === '/workout/progress' || pathname === '/workout/analytics';
  const connectionSection = [connectionsRoute, trainerRoute, '/workout/trainer-client'].some((route) => route === pathname);
  const settingsSection = workspace && pathname === accountRoute;
  const compactSection = homeSection || workoutSection || settingsSection || (workspace && (measurementSection || connectionSection));
  const preference = !state.online && offlineTheme?.account === account ? offlineTheme?.value : theme?.account === account ? theme?.value : undefined;
  const status = <Status testID="mvp-network" announce tone={!state.online && network.isConnected != null ? 'warning' : 'neutral'}>
    {network.isConnected == null ? 'Проверяем сеть…' : !state.online
      ? 'Без сети' : authorized ? 'В сети' : sessionAuthorized ? 'Требуется настройка профиля' : state.phase === 'checking' ? 'Восстанавливаем вход…'
        : state.identity && state.server === 'unconfirmed' ? 'Не удалось восстановить вход' : 'Войдите для отправки сохранённых данных'}
  </Status>;
  const renderFrame = (children: ReactNode, nativeTabs = false) => <Frame scrollKey={`${pathname}:${settingsSection ? params.section ?? '' : accountMode ?? (showOnboarding ? 'onboarding' : 'session')}`}
    form={!workspace || measurementSection || connectionSection || settingsSection} guest={accessForm}
    navigation={workspace && !nativeTabs ? <WorkoutNavigation disabled={navLocked} matte={(homeSection || connectionSection || settingsSection) && !state.online} /> : undefined}>
    {!compactSection && !accessForm && <View style={styles.stack}>
      <View style={rail ? styles.header : styles.row}>
        {rail ? status : <Brand />}
        {state.identity && <Action label="Выйти" tone="quiet" onPress={leaveSession} />}
      </View>
      {!rail && status}
    </View>}
    {compactSection && !settingsSection && (!state.online || !authorized) && status}
    {accessForm && !showWelcome && state.identity && !state.onboardingPending && status}
    {!compactSection && !accessForm && !state.online && network.isConnected != null && <Copy kind="muted">Для входа, скачивания и отправки нужна связь.</Copy>}
    {workspace && !compactSection && <WorkoutShortcuts disabled={navLocked} />}
    {state.notice === 'revoke_unconfirmed' && <Copy kind="error">Выход на устройстве выполнен; отзыв сессии на сервере не подтверждён.</Copy>}
    {state.notice === 'storage_failed' && <Copy kind="error">Не удалось прочитать или сохранить данные аккаунта.</Copy>}
    {state.accountExit === 'deleted' && <Copy testID="account-deleted">Аккаунт удалён. Локальная сессия закрыта.</Copy>}
    {state.accountExit === 'deletion_uncertain' && <Copy kind="error">Удаление не подтверждено. Локальная сессия закрыта; автоматического повтора не будет.</Copy>}
    {state.accountExit === 'email_changed' && <Copy>Почта изменена. Войдите с новым адресом.</Copy>}
    {state.accountExit === 'email_change_uncertain' && <Copy kind="error">Смена почты не подтверждена. Войдите снова после проверки адреса.</Copy>}
    {state.passwordChange === 'changed' && <Copy>Пароль изменён. Войдите снова выбранным способом.</Copy>}
    {state.passwordChange === 'uncertain' && <Copy kind="error">Не удалось подтвердить смену пароля. Выход выполнен. Войдите снова или воспользуйтесь восстановлением пароля.</Copy>}
    {!local && (state.phase === 'loading' || state.phase === 'checking') && <Loading label="Проверяем аккаунт…" />}
    {!showWelcome && !local && state.identity && !state.onboardingPending && !accountMode && !busy && !state.signIn?.step && <Card>
      <Copy kind="heading">Сохранённые данные</Copy>
      <Copy>Откройте данные последнего аккаунта только на личном устройстве. Это не вход на сервер.</Copy>
      <Action label="Открыть сохранённые данные" onPress={() => { if (session.openLocal()) setConnect(false); }} />
    </Card>}
    {local && state.online && state.server === 'needs_auth' && !connect && !accountMode && !busy && <Action label="Войти снова" onPress={() => setConnect(true)} />}
    {showOnboarding && state.onboarding && <Onboarding key={state.identity?.userId} session={session} profile={state.onboarding}
      canSend={sessionAuthorized && !busy} canCheck={state.online && !busy} uncertain={!!state.onboardingUncertain} back={leaveSession} />}
    {!showOnboarding && state.onboardingPending && !accountMode && !busy && <Card>
      <Copy>Настройка профиля не подтверждена. Подключитесь к сети и войдите, чтобы проверить сессию.</Copy>
    </Card>}
    {!sessionAuthorized && accountMode && <AccountFlow key={accountMode + (accountMode === 'register' ? invite ?? '' : '')} session={session} mode={accountMode} online={state.online}
      inviteCode={invite}
      cooldowns={cooldowns.current} onBack={(email, byCode, notice) => {
        setSignInSeed(email ? { email, byCode } : entry ? { byCode: true } : undefined);
        setSignInNotice(notice);
        if (notice) { setEntrySignIn(true); setWelcomeOpen(false); }
        setAccountMode(undefined);
      }} />}
    {showWelcome && (entry && firstSeen === undefined ? <Loading label="Открываем DopaFit…" /> : <FirstLaunch intro={entry && !firstSeen}
      next={() => { setFirstSeen(true); void wiring.firstLaunch.finish().catch(() => undefined); }}
      signIn={() => { setSignInSeed({ byCode: true }); setSignInNotice(undefined); setEntrySignIn(true); setWelcomeOpen(false); }}
      register={() => openAccount('register')} />)}
    {guest && !showWelcome && !accountMode && !showOnboarding && <>
      <SignIn session={session} state={state} seed={signInSeed} notice={signInNotice}
        back={local && connect ? () => setConnect(false) : () => setWelcomeOpen(true)}
        recover={() => openAccount('recover')} />
      {state.identity && <Action label="Выйти" tone="quiet" onPress={leaveSession} />}
    </>}
    {workspace && <>
      {runtime && <OwnerNotices runtime={runtime} pathname={pathname} />}
      {settingsSection && account ? <AccountRouteContext.Provider value={{ account, online: state.online, authorized, onTheme, settingsDevice, install,
        preference, onLogout: leaveSession, onLocalTheme: (value) => {
          if (!state.online && account.access.isCurrent()) setOfflineTheme({ account, value });
        } }}>
        {children}
      </AccountRouteContext.Provider> : runtime ? <Context.Provider value={runtime}>
        {account && (pathname === homeRoute || pathname === programsRoute || pathname === '/workout/program' || pathname === '/workout/workout-summary'
          || measurementSection) ? <AccountRouteContext.Provider value={{ account, online: state.online, authorized, onTheme }}>
          {children}
        </AccountRouteContext.Provider> : children}
      </Context.Provider> : ownerFailed ? <Card>
        <Copy kind="error">Не удалось открыть локальное хранилище.</Copy>
        <Action label="Повторить" onPress={() => setOwnerAttempt((n) => n + 1)} />
      </Card> : <Loading label="Открываем локальное хранилище…" />}
    </>}
  </Frame>;
  const effectiveTheme = preference === 'dark' || preference === 'light' ? preference : systemTheme;
  return <AccountThemeContext.Provider value={effectiveTheme}>
    <AccountStatusBar />
    <WorkoutHost hidden={!workspace} disabled={!workspace || navLocked} renderFrame={renderFrame} />
    {account && <EmailReminder key={account.access.owner.userId} account={account} available={workspace && pathname === homeRoute && authorized} />}
  </AccountThemeContext.Provider>;
}

function AccountStatusBar() {
  return <StatusBar style={useThemeMode() === 'dark' ? 'light' : 'dark'} />;
}

function useOwnerResources(access: LocalAccess | undefined, wiring: Wiring, attempt: number) {
  const [opened, setOpened] = useState<{ attempt: number; resources: Resources }>();
  const [failed, setFailed] = useState<{ attempt: number; access: LocalAccess }>();
  useEffect(() => {
    if (!access) return;
    let live = true;
    let flow: OfflineWorkoutFlow | undefined;
    void (async () => {
      const queries = wiring.openPrograms(access);
      flow = await wiring.openWorkout(access);
      if (!live || !flow.isCurrent()) { await flow.close(); return; }
      setOpened({ attempt, resources: { queries, flow, editor: wiring.openEditor(access, queries, flow),
        received: wiring.openReceived(access), connections: wiring.openConnections(access), measurements: wiring.openMeasurements(access),
        trainerWorkspace: wiring.openTrainerWorkspace(access), accountCalendar: wiring.openAccountCalendar(access),
        homeDashboard: wiring.openHomeDashboard(access), exportWorkoutSummary: wiring.exportWorkoutSummary } });
    })().catch(() => { if (live && access.isCurrent()) setFailed({ attempt, access }); });
    return () => { live = false; void flow?.close().catch(() => undefined); };
  }, [access, wiring, attempt]);
  const resources = opened?.attempt === attempt && opened.resources.flow.access === access && opened.resources.flow.isCurrent()
    ? opened.resources : undefined;
  const flow = resources?.flow;
  const dashboard = resources?.homeDashboard;
  useEffect(() => {
    if (!access || !dashboard) return;
    const drain = dashboard.startReadDrain(() => !!wiring.session.authorization(access.owner)?.canSend()
      && (AppState.currentState === 'active' || (Platform.OS === 'web' && AppState.currentState == null)));
    const session = wiring.session.subscribe(() => void drain.wake());
    const app = AppState.addEventListener('change', (next) => { if (next === 'active') void drain.wake(); });
    return () => { drain.stop(); session(); app.remove(); };
  }, [access, dashboard, wiring]);
  useEffect(() => {
    if (!flow?.isCurrent()) return;
    const foreground = () => AppState.currentState === 'active' || (Platform.OS === 'web' && AppState.currentState == null);
    const drain = flow.startDrain(foreground);
    const app = AppState.addEventListener('change', (next) => { if (next === 'active') drain.wake(); });
    const timer = setInterval(drain.wake, 2_000); // Backoff, expired leases and work enqueued by another tab.
    return () => { drain.stop(); app.remove(); clearInterval(timer); };
  }, [flow]);
  return { resources, failed: failed?.attempt === attempt && failed.access === access };
}

type OwnerState = { draft: DraftRead; writeError?: string; busy: boolean };
const initialOwnerState: OwnerState = { draft: { kind: 'loading' }, busy: false };

function useOwnerRuntime(resources: Resources | undefined, online: boolean, authorized: boolean): Runtime | undefined {
  const flow = resources?.flow;
  const lock = useMemo(() => ({ current: false }), [flow]);
  const [snapshot, setSnapshot] = useState<{ flow: OfflineWorkoutFlow; state: OwnerState }>();
  const router = useRouter();
  function update(patch: (state: OwnerState) => Partial<OwnerState>) {
    if (!flow?.isCurrent()) return;
    setSnapshot((previous) => {
      if (!flow.isCurrent()) return previous;
      const state = previous?.flow === flow ? previous.state : initialOwnerState;
      return { flow, state: { ...state, ...patch(state) } };
    });
  }

  // The only draft shown here is a snapshot returned by the Application API.
  async function load() {
    try {
      const entries = await flow?.drafts();
      if (entries) update(() => ({ draft: { kind: 'ready', entries, draft: entries.find((row) => !row.subject) } }));
    } catch { update(({ draft }) => ({ draft: { ...draft, kind: 'error' } })); }
  }
  async function readDraft() {
    if (lock.current || !flow?.isCurrent()) return;
    lock.current = true;
    update(({ draft }) => ({ draft: { ...draft, kind: 'loading' } }));
    try { await load(); } finally { lock.current = false; }
  }
  useEffect(() => { void readDraft(); }, [flow]);

  async function write(command: () => Promise<Outcome>, onCommit?: (result: Outcome) => void, finishedId?: string) {
    if (lock.current || !flow?.isCurrent()) return;
    lock.current = true;
    update(() => ({ busy: true, writeError: undefined }));
    try {
      let result: Outcome;
      try { result = await command(); }
      catch (error) {
        if (!flow.isCurrent()) return;
        update(() => ({ writeError: workoutError(error, 'Не удалось записать изменения. Проверьте сохранённые данные перед повтором.') }));
        await load(); // Reconcile CAS/uncertain I/O without retrying or clearing input.
        return;
      }
      if (!flow.isCurrent()) return;
      await load();
      if (!flow.isCurrent()) return;
      onCommit?.(result);
      if (result.state === 'finished') router.replace(finishedId ? workoutSummaryRoute(finishedId, result.subject?.cardId)
        : result.subject ? clientHistoryRoute(result.subject.cardId) : historyRoute);
      if (result.state === 'discarded') router.replace(programsRoute);
    } finally {
      lock.current = false;
      update(() => ({ busy: false }));
    }
  }
  if (!resources) return undefined;
  const state = snapshot?.flow === resources.flow ? snapshot.state : initialOwnerState;
  return { ...resources, ...state, readDraft, write, authorized, online };
}

function OwnerNotices({ runtime: { draft, writeError, busy, online }, pathname }: { runtime: Runtime; pathname: string }) {
  const entries = draft.kind === 'ready' ? draft.entries ?? [] : [];
  const resumable = draft.draft ?? entries[0];
  return <>
    {pathname !== activeRoute && entries.length > 0 && resumable && <FrameAccessory>
      <ReturnToWorkout draft={resumable} count={entries.length} busy={busy} onHome={pathname === homeRoute} online={online} />
    </FrameAccessory>}
    {writeError && <Copy kind="error" testID="mvp-write-error">{writeError}</Copy>}
  </>;
}

function ReturnToWorkout({ draft, count, busy, onHome, online }: { draft: OfflineDraft; count: number; busy: boolean; onHome: boolean; online: boolean }) {
  const c = usePalette();
  const [now, setNow] = useState(Date.now);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - Date.parse(draft.startedAt)) / 1000));
  const clock = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;
  const href = count > 1 ? activeRoute : activeDraftRoute(draft);
  if (onHome) {
    const button = <Pressable accessibilityRole={busy ? 'button' : 'link'} accessibilityLabel="Продолжить"
      disabled={busy} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={StyleSheet.flatten([local.homeReturn, { borderColor: focused ? c.focus : 'transparent' }])}>
      <View style={[local.clock, { backgroundColor: c.accentSoft }]}>
        <Svg viewBox="0 0 24 24" width={20} height={20} aria-hidden>
          <Path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l3 2" stroke={c.accentInk} strokeWidth={1.8}
            fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </View>
      <View style={local.homeReturnText}>
        <Text style={[type.label, { color: c.text }]}>Активная тренировка</Text>
        <Text style={[type.muted, { color: c.muted }]}>{draft.subject ? 'За клиента' : 'Вернуться к тренировке'}
          {count > 1 ? ` · ещё ${count - 1}` : ''}</Text>
      </View>
      <Text style={[type.label, local.returnTime, { color: c.text }]}>{clock}</Text>
      <Svg viewBox="0 0 24 24" width={20} height={20} aria-hidden>
        <Path d="m9 4 7 8-7 8" stroke={c.muted} strokeWidth={1.7} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>;
    return <GlassSurface matte={!online} style={[local.returnPanel, local.homeReturnPanel]}>
      {busy ? button : <Link href={href} asChild>{button}</Link>}
    </GlassSurface>;
  }
  return <GlassSurface style={local.returnPanel}>
    <View style={styles.header}>
      <View style={local.returnText}>
        <Copy kind="heading">Активная тренировка</Copy>
        <Text style={[type.muted, { color: c.text }]}>
          {draft.subject ? 'За клиента · ' : ''}{draft.day.name}{count > 1 ? ` · ещё ${count - 1}` : ''}
        </Text>
      </View>
      <Text style={[type.caption, local.returnTime, { color: c.text }]} accessibilityLabel={`Прошло ${Math.floor(elapsed / 60)} мин.`}>
        {clock}
      </Text>
      <Action href={href} label="Продолжить" disabled={busy} tone="quiet" />
    </View>
  </GlassSurface>;
}

const local = StyleSheet.create({
  returnPanel: { alignSelf: 'center', width: '100%', maxWidth: 420, borderRadius: radius.panel, padding: space.sm },
  returnText: { flex: 1, minWidth: 144 },
  returnTime: { fontVariant: ['tabular-nums'] },
  homeReturnPanel: { padding: 0 },
  homeReturn: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 68, padding: space.xs,
    borderWidth: 2, borderRadius: radius.panel },
  clock: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  homeReturnText: { flex: 1, minWidth: 0 },
});

export function DraftProblem() {
  const { draft, readDraft } = useWorkout();
  return draft.kind === 'loading' ? <Loading label="Проверяем черновик…" /> : draft.kind === 'error' ? <Card>
    <Copy kind="error">Не удалось прочитать черновик.</Copy><Action label="Перечитать черновик" onPress={() => void readDraft()} />
  </Card> : null;
}
