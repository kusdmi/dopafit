import { useNetworkState } from 'expo-network';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Button, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { usePalette } from '../../../../src/features/workout-mvp/theme';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { LocalAccess, Session } from '../../../../src/data/session';
import type { WorkoutFinishFlow } from '../../data/workout-finish';
import type { LoadWorkoutHistory } from '../../../../src/data/workout-history';
import WorkoutHistorySection from './history';

const messages = {
  storage_failed: 'Не удалось обновить локальную сессию. Повторите действие.',
  revoke_unconfirmed: 'Выход на устройстве выполнен; отзыв на сервере не подтверждён.',
};

export default function WorkoutFinishTestScreen({ session, openWorkout, loadHistory }: {
  session: Session;
  openWorkout(access: LocalAccess): Promise<WorkoutFinishFlow>;
  loadHistory: LoadWorkoutHistory;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const [flow, setFlow] = useState<WorkoutFinishFlow>();
  const [historyOnly, setHistoryOnly] = useState(false);
  const [contact, setContact] = useState('');
  const [password, setPassword] = useState('');
  const [storageFailed, setStorageFailed] = useState(false);
  const network = useNetworkState();
  const online = network.isConnected === true && network.isInternetReachable !== false;
  const { text: color, bg: backgroundColor } = usePalette();
  const inputStyle = [styles.input, { color, borderColor: color }];

  useEffect(() => {
    void session.bootstrap(false);
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') void session.revalidate();
    });
    return () => { session.dispose(); appState.remove(); };
  }, [session]);
  useEffect(() => { session.setOnline(online); }, [session, online]);
  useEffect(() => {
    const access = state.local;
    if (!access || historyOnly) return;
    let live = true;
    let mounted: WorkoutFinishFlow | undefined;
    setStorageFailed(false);
    void openWorkout(access).then(async (opened) => {
      if (!live || !access.isCurrent()) { await opened.close(); return; }
      mounted = opened;
      setFlow(opened);
    }).catch(() => { if (live && access.isCurrent()) setStorageFailed(true); });
    return () => { live = false; void mounted?.close().catch(() => undefined); setFlow(undefined); };
  }, [openWorkout, state.local, historyOnly]);

  const connected = !historyOnly && flow && flow.access === state.local && flow.access.isCurrent();
  const busy = state.phase !== 'idle';
  const authorized = state.server === 'authorized' && state.online;
  const serverStatus = !state.online ? 'Офлайн: серверная сессия не подтверждена'
    : authorized ? 'Онлайн: серверная сессия подтверждена'
    : state.server === 'needs_auth' ? 'Ожидание авторизации'
    : 'Серверная сессия не подтверждена';

  function signIn() {
    void session.login({ contact: contact.trim(), password });
    setPassword('');
  }
  function signOut() {
    void session.logout();
    setContact('');
    setPassword('');
  }

  return <SafeAreaView style={{ flex: 1, backgroundColor }}>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" style={{ color, fontSize: 24 }}>Offline workout finish (dev)</Text>
      <Text style={{ color }}>Диагностика сессии. Только для тестовых аккаунтов локального API.</Text>
      <Text style={{ color }} testID="workout-network">{state.online ? 'Network: available' : 'Network: offline'}</Text>
      <Text style={{ color }} testID="server-auth" accessibilityLiveRegion="polite">{serverStatus}</Text>
      <Text style={{ color }} testID="local-access">{(historyOnly ? state.local?.isCurrent() : connected)
        ? 'Локальные данные открыты' : 'Локальные данные закрыты'}</Text>
      <Button title={historyOnly ? 'Workout finish controls' : 'Local workout history (dev)'}
        onPress={() => setHistoryOnly((value) => !value)} />
      {(state.identity || state.phase === 'login') && <Button title="Sign out" onPress={signOut} />}
      {state.identity && state.online && !authorized && <Button title="Revalidate online" disabled={busy}
        onPress={() => void session.revalidate()} />}
      {state.identity && !state.local && <>
        <Text style={{ color }}>Только на личном устройстве. Открытие сохранённых данных не подтверждает личность и не отправляет очередь.</Text>
        <Button title="Open saved local data" onPress={() => session.openLocal()} />
      </>}
      {historyOnly && <WorkoutHistorySection access={state.local} loadHistory={loadHistory} color={color} />}
      {connected && <Connected flow={flow} color={color} online={state.online} authorized={authorized} />}
      {!authorized && <>
        <TextInput style={inputStyle} accessibilityLabel="Test account" placeholder="Test account" placeholderTextColor={color}
          value={contact} onChangeText={setContact} autoCapitalize="none" autoComplete="off" editable={!busy} />
        <TextInput style={inputStyle} accessibilityLabel="Test password" placeholder="Test password" placeholderTextColor={color}
          value={password} onChangeText={setPassword} secureTextEntry autoComplete="off" editable={!busy} />
        <Button title="Sign in" disabled={busy || !state.online || !contact.trim() || !password} onPress={signIn} />
      </>}
      {state.notice && <Text accessibilityLiveRegion="polite" style={{ color }}>{messages[state.notice]}</Text>}
      {state.signIn?.step && <Text style={{ color }}>Для второго фактора используйте Тренировки (dev).</Text>}
      {state.signIn?.error && <Text accessibilityLiveRegion="polite" style={{ color }}>Не удалось войти в тестовый контур.</Text>}
      {!historyOnly && !connected && storageFailed && state.local && <Text style={{ color }}>Локальное хранилище недоступно.</Text>}
    </ScrollView>
  </SafeAreaView>;
}

type Row = Awaited<ReturnType<WorkoutFinishFlow['list']>>[number];

function deliveryLabel({ workout, delivery }: Row) {
  if (workout.state === 'active') return 'active';
  if (delivery?.state === 'blocked') return `blocked: ${delivery.reason}`;
  if (delivery?.state === 'acked' && 'seq_number' in delivery.receipt) return `acked #${delivery.receipt.seq_number}`;
  if (delivery?.state === 'workout_exists') {
    return `workout_exists #${delivery.summary.seq_number}: сервер нашёл тренировку, совпадение данных не подтверждено`;
  }
  if (delivery?.state === 'retry_wait') return 'retry_wait: not confirmed';
  return delivery?.state ?? 'not confirmed';
}

function Connected({ flow, color, online, authorized }: {
  flow: WorkoutFinishFlow; color: string; online: boolean; authorized: boolean;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [programId, setProgramId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const wake = useRef<() => void>(() => undefined);

  useEffect(() => {
    const observation = flow.observe(setRows, () => setNotice('Не удалось прочитать или обновить очередь.'),
      () => AppState.currentState !== 'background');
    wake.current = observation.wake;
    const timer = setInterval(observation.wake, 1_000);
    const subscription = AppState.addEventListener('change', (next) => { if (next === 'active') observation.wake(); });
    observation.wake();
    return () => { observation.stop(); wake.current = () => undefined; clearInterval(timer); subscription.remove(); };
  }, [flow]);
  useEffect(() => { wake.current(); }, [online, authorized]);

  async function perform(task: () => Promise<unknown>, failure: string) {
    setBusy(true);
    setNotice('');
    try { await task(); }
    catch { setNotice(failure); }
    finally { setBusy(false); wake.current(); }
  }

  return <>
    <Text style={{ color }} testID="pending-outbox">Pending outbox: {rows.filter(({ delivery }) =>
      delivery && !['acked', 'workout_exists', 'cancelled'].includes(delivery.state)).length}</Text>
    <TextInput style={[styles.input, { color, borderColor: color }]} accessibilityLabel="Personal program UUID"
      placeholder="Personal program UUID" placeholderTextColor={color} autoCapitalize="none" autoComplete="off"
      value={programId} onChangeText={setProgramId} />
    <Button title="Start test workout" disabled={!authorized || busy || !programId.trim()}
      onPress={() => void perform(() => flow.start(programId.trim()), 'Личная программа недоступна или не подходит.')} />
    {rows.map((row) => {
      const id = row.workout.draft.id;
      return <View key={id} testID={`workout-${id}`} style={styles.row}>
        <Text style={{ color }}>{id}</Text>
        <Text style={{ color }} accessibilityLiveRegion="polite">{deliveryLabel(row)}</Text>
        {row.workout.state === 'active' && <Button title="Finish locally" disabled={busy}
          onPress={() => void perform(() => flow.finish(id), 'Не удалось сохранить завершение на устройстве.')} />}
      </View>;
    })}
    {!!notice && <Text style={{ color }} accessibilityLiveRegion="polite">{notice}</Text>}
  </>;
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 12, width: '100%', maxWidth: 560, alignSelf: 'center' },
  input: { borderWidth: 1, borderRadius: 6, padding: 10 },
  row: { gap: 4, paddingVertical: 6 },
});
