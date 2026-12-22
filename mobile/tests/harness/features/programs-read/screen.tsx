import { useNetworkState } from 'expo-network';
import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { AppState, Button, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { usePalette } from '../../../../src/features/workout-mvp/theme';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { CatalogView, ProgramDownload } from '../../../../src/data/programs/models';
import { isCatalogStale, type ProgramQueries, type RefreshResult } from '../../../../src/data/programs/queries';
import type { LocalAccess, Session } from '../../../../src/data/session';

export type WorkoutPanelProps = { access: LocalAccess; program?: ProgramDownload; authorized: boolean; color: string };

export default function ProgramsReadScreen({ session, openPrograms, WorkoutPanel }: {
  session: Session; openPrograms: (access: LocalAccess) => ProgramQueries;
  WorkoutPanel?: ComponentType<WorkoutPanelProps>;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const [queries, setQueries] = useState<ProgramQueries>();
  const [storageError, setStorageError] = useState(false);
  const [contact, setContact] = useState('');
  const [password, setPassword] = useState('');
  const network = useNetworkState();
  const online = network.isConnected === true && network.isInternetReachable !== false;
  const { text: color, bg: backgroundColor } = usePalette();
  const busy = state.phase !== 'idle';
  const authorized = state.online && state.server === 'authorized';
  const active = queries && queries.access === state.local && queries.access.isCurrent();

  useEffect(() => {
    void session.bootstrap(false);
    const subscription = AppState.addEventListener('change', (next) => { if (next === 'active') void session.revalidate(); });
    return () => subscription.remove();
  }, [session]);
  useEffect(() => { session.setOnline(online); }, [session, online]);
  useEffect(() => {
    setStorageError(false);
    setQueries(undefined);
    if (!state.local?.isCurrent()) return;
    try { setQueries(openPrograms(state.local)); }
    catch { setStorageError(true); }
  }, [openPrograms, state.local]);

  return <SafeAreaView style={{ flex: 1, backgroundColor }} testID="programs-theme">
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
      keyboardDismissMode={WorkoutPanel ? 'on-drag' : 'none'} automaticallyAdjustKeyboardInsets={!!WorkoutPanel}>
      <Text accessibilityRole="header" style={{ color, fontSize: 24 }}>{WorkoutPanel ? 'Офлайн-тренировка (dev)' : 'Офлайн-программы (dev)'}</Text>
      <Text style={{ color }}>{WorkoutPanel ? 'Только личные программы локального API. Локальный допуск не гарантирует приём сервером.'
        : 'Только для тестовых аккаунтов локального API. Здесь можно просматривать программы, но нельзя начать тренировку.'}</Text>
      <Text style={{ color }} testID="programs-network">{!state.online ? 'Без сети' : authorized ? 'В сети' : 'Серверная сессия не подтверждена'}</Text>
      <Text style={{ color }} testID="programs-access">{active ? 'Локальные данные открыты' : 'Локальные данные закрыты'}</Text>
      {(state.identity || state.phase === 'login') && <Button title="Выйти" onPress={() => {
        void session.logout(); setContact(''); setPassword('');
      }} />}
      {state.identity && !state.local && <>
        <Text style={{ color }}>Только на личном устройстве. Открытие сохранённых данных не подтверждает личность и не даёт доступ к API.</Text>
        <Button title="Открыть сохранённые данные" onPress={() => session.openLocal()} />
      </>}
      {state.identity && state.online && !authorized && <Button title="Проверить сессию" disabled={busy}
        onPress={() => void session.revalidate()} />}
      {active && <ProgramView queries={queries} authorized={authorized} color={color} WorkoutPanel={WorkoutPanel} />}
      {!authorized && <>
        <TextInput style={[styles.input, { color, borderColor: color }]} accessibilityLabel="Тестовый аккаунт"
          value={contact} onChangeText={setContact} autoCapitalize="none" autoComplete="off" editable={!busy} />
        <TextInput style={[styles.input, { color, borderColor: color }]} accessibilityLabel="Пароль"
          value={password} onChangeText={setPassword} secureTextEntry autoComplete="off" editable={!busy} />
        <Button title="Войти" disabled={busy || !state.online || !contact.trim() || !password} onPress={() => {
          void session.login({ contact: contact.trim(), password }); setPassword('');
        }} />
      </>}
      {(storageError || state.notice === 'storage_failed') && <Text style={{ color }}>Хранилище программ недоступно.</Text>}
      {(state.signIn?.error || state.signIn?.step) && <Text style={{ color }}>Не удалось войти в тестовый контур. Для второго фактора используйте Тренировки (dev).</Text>}
      {state.notice === 'revoke_unconfirmed' && <Text style={{ color }}>Выход на устройстве выполнен; отзыв на сервере не подтверждён.</Text>}
    </ScrollView>
  </SafeAreaView>;
}

const notices: Partial<Record<RefreshResult, string>> = {
  unavailable: 'Не удалось подтвердить, что это собственная личная программа.',
  'refresh-error': 'Не удалось обновить программы. Предыдущий снимок не изменён.',
  'storage-error': 'Не удалось записать данные на устройство.',
};

function ProgramView({ queries, authorized, color, WorkoutPanel }: {
  queries: ProgramQueries; authorized: boolean; color: string; WorkoutPanel?: ComponentType<WorkoutPanelProps>;
}) {
  const [catalog, setCatalog] = useState<CatalogView>();
  const [selected, setSelected] = useState<string>();
  const [detail, setDetail] = useState<ProgramDownload>();
  const [reading, setReading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [working, setWorking] = useState<string>();
  const [refreshNotice, setRefreshNotice] = useState<RefreshResult>();

  useEffect(() => {
    let live = true;
    let request = 0;
    const load = () => {
      const number = ++request;
      void Promise.all([queries.list(), selected ? queries.getDownload(selected) : undefined]).then(([list, tree]) => {
        if (!live || !queries.access.isCurrent() || number !== request) return;
        setCatalog(list); setDetail(tree); setReading(false); setReadFailed(false);
      }).catch(() => {
        if (!live || !queries.access.isCurrent() || number !== request) return;
        setReadFailed(true); setDetail(undefined); setReading(false);
      });
    };
    const unsubscribe = queries.subscribe(load);
    load();
    return () => { live = false; unsubscribe(); };
  }, [queries, selected]);

  async function refresh() {
    setCatalogLoading(true); setRefreshNotice(undefined);
    try { setRefreshNotice(await queries.refreshCatalog()); }
    finally { setCatalogLoading(false); }
  }
  useEffect(() => { if (authorized) void refresh(); }, [authorized, queries]);

  const stale = catalog && (!authorized || refreshNotice === 'refresh-error' || isCatalogStale(catalog.checkedAt));
  const visibleDetail = !readFailed && detail?.id === selected && detail && catalog?.downloads[detail.id] === 'available'
    && catalog.entries.some((p) => p.id === selected) ? detail : undefined;
  return <>
    {WorkoutPanel && <WorkoutPanel access={queries.access} program={visibleDetail || undefined} authorized={authorized} color={color} />}
    <Text accessibilityRole="header" style={{ color, fontSize: 20 }}>Собственные личные программы</Text>
    <Text style={{ color }}>Программы, чьё владение не удалось подтвердить, не показываются.</Text>
    <Button title="Обновить каталог" disabled={!authorized || catalogLoading} onPress={() => void refresh()} />
    {(reading || catalogLoading) && <Text style={{ color }}>Загрузка программ…</Text>}
    {readFailed && <Text style={{ color }}>Не удалось прочитать хранилище программ.</Text>}
    {refreshNotice && notices[refreshNotice] && <Text style={{ color }} accessibilityLiveRegion="polite">{notices[refreshNotice]}</Text>}
    {!catalog && !reading && !catalogLoading && !readFailed && <Text style={{ color }}>Нет сохранённого каталога.</Text>}
    {catalog && !readFailed && <>
      <Text style={{ color }} testID="programs-catalog-status">{stale ? 'Сохранённый каталог · данные могут быть устаревшими' : 'Сохранённый каталог'}</Text>
      <Text style={{ color }}>Проверено: {new Date(catalog.checkedAt).toLocaleString()}</Text>
      {!catalog.entries.length && <Text style={{ color }}>Нет подтверждённых личных программ.</Text>}
      {catalog.entries.map((program) => {
        const availability = catalog.downloads[program.id];
        return <View key={program.id} style={styles.row} testID={`program-${program.id}`}>
          <Text style={{ color, fontWeight: 'bold' }}>{program.name}</Text>
          <Text style={{ color }}>{program.dayCount} дн. · {program.exerciseCount} упр.</Text>
          <Text style={{ color }}>{availability === 'available' ? 'Скачано'
            : availability === 'unavailable' ? 'Снимок недоступен' : 'Не скачано'}</Text>
          <Button testID={`program-download-${program.id}`}
            title={availability === 'available' ? 'Обновить снимок' : 'Скачать'} disabled={!authorized || !!working}
            onPress={() => {
              setWorking(program.id); setRefreshNotice(undefined);
              void queries.download(program.id).then((result) => {
                setRefreshNotice(result);
                if (result === 'saved') setSelected(program.id);
              }).finally(() => setWorking(undefined));
            }} />
          {working === program.id && <Text style={{ color }}>Загрузка снимка…</Text>}
          {availability === 'available' && <Button testID={`program-open-${program.id}`}
            title="Открыть программу" onPress={() => setSelected(program.id)} />}
          {(availability || working === program.id) && <Button title="Удалить скачивание" onPress={() => {
            void queries.removeDownload(program.id).then(() => {
              setSelected((prev) => prev === program.id ? undefined : prev);
            }).catch(() => setRefreshNotice('storage-error'));
          }} />}
        </View>;
      })}
    </>}
    {visibleDetail && <View style={styles.row} testID="program-detail">
      <Text accessibilityRole="header" style={{ color, fontSize: 20 }}>{visibleDetail.name}</Text>
      <Text style={{ color }}>{!authorized || isCatalogStale(visibleDetail.checkedAt) || refreshNotice === 'refresh-error'
        ? 'Сохранённый снимок · может быть устаревшим' : 'Сохранённый снимок'}</Text>
      <Text style={{ color }}>Скачано: {new Date(visibleDetail.downloadedAt).toLocaleString()}</Text>
      {visibleDetail.days.map((day) => <View key={day.id} style={styles.row}>
        <Text accessibilityRole="header" style={{ color }}>{day.name}</Text>
        {day.slots.map((slot) => <View key={slot.id} style={styles.row}>
          <Text style={{ color }}>{slot.kind === 'drop_set' ? 'Дроп-сет' : 'Упражнение'}</Text>
          {slot.variants.map((variant) => <Text style={{ color }} key={variant.id}>
            {slot.kind === 'drop_set' ? `Часть ${variant.order + 1}` : variant.order === 0 ? 'Основной' : 'Альтернатива'}
            {`: ${variant.name || 'Без названия'} · ${variant.sets} × ${variant.reps}`}
          </Text>)}
        </View>)}
      </View>)}
    </View>}
  </>;
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 12, width: '100%', maxWidth: 600, alignSelf: 'center' },
  input: { borderWidth: 1, padding: 10, borderRadius: 6 },
  row: { gap: 4, paddingVertical: 4, paddingLeft: 8 },
});
