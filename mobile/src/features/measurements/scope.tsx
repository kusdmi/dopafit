import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { MeasurementClient } from '../../data/measurements';
import type { AccountRole } from '../../domain/trainer-client';
import { confirmedClients } from '../../domain/trainer-client';
import { AccountRouteContext } from '../account-settings/shared';
import { TrainingAnalyticsScreen } from '../analytics/training';
import { useFresh } from '../trainer-workspace/state';
import { HomeGlyph, HomeSheet } from '../workout-mvp/home-ui';
import { measurementsRoute, progressRoute, trainingAnalyticsRoute, useWorkout } from '../workout-mvp/runtime';
import { radius, type, usePalette } from '../workout-mvp/theme';
import { Action, Card, Copy, Empty, Field, Loading, Status } from '../workout-mvp/ui';
import { layout, ScopeTabs } from './controls';
import { OnlineMeasurements } from './screens';

type Client = MeasurementClient & { name?: string };
type Scope = { mode: 'self' } | { mode: 'client'; id?: string };

const selectName = (client: Client) => client.name || 'Клиент';

function ClientRow({ client, caption, choose, change, disabled }: {
  client: Client; caption?: string; choose(): void; change?: boolean; disabled?: boolean;
}) {
  const c = usePalette();
  const name = selectName(client);
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  return <Action label={change ? 'Сменить клиента, ' + name : name} onPress={choose} disabled={disabled}
    style={{ backgroundColor: c.surface, borderWidth: 1 }}
    adornment={<View style={[layout.line, layout.adornment]}>
      <View style={[local.avatar, { backgroundColor: c.trainerSoft }]}><Text style={[type.caption, layout.strong, { color: c.trainer }]}>{initials}</Text></View>
      <View style={layout.fill}>
        {!!caption && <Text style={[type.caption, { color: c.muted }]}>{caption}</Text>}
        <Text style={[type.label, { color: c.text }]}>{name}</Text>
        {!change && client.accountId === null && <Text style={[type.caption, { color: c.muted }]}>Без аккаунта</Text>}
      </View>
      <HomeGlyph path={change ? 'm6 9 6 6 6-6' : 'm9 6 6 6-6 6'} color={c.muted} size={16} />
    </View>} />;
}

export function MeasurementRoute({ chart, training = false }: { chart: boolean; training?: boolean }) {
  const { clientId } = useLocalSearchParams<{ clientId?: string | string[] }>();
  const initial = Array.isArray(clientId) ? '' : clientId;
  return <MeasurementScope key={initial ?? 'self'} chart={chart} training={training} initial={initial} />;
}

function MeasurementScope({ chart, training, initial }: { chart: boolean; training: boolean; initial?: string }) {
  const { measurements, trainerWorkspace, online, authorized } = useWorkout();
  const account = useContext(AccountRouteContext)?.account;
  const router = useRouter();
  const [role, setRole] = useState<AccountRole>();
  const [scope, setScope] = useState<Scope>(initial === undefined ? { mode: 'self' } : { mode: 'client', id: initial });
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState('');
  const [confirm, setConfirm] = useState<Scope>();
  const dirty = useRef(false);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const clientsMode = scope.mode === 'client';
  const clientId = scope.mode === 'client' ? scope.id : undefined;
  const [lastClient, setLastClient] = useState<Client>();
  const loadRoster = useCallback(async () => clientsMode && authorized ? confirmedClients(await trainerWorkspace.roster()) : undefined,
    [trainerWorkspace, clientsMode, authorized]);
  const roster = useFresh(trainerWorkspace.access, loadRoster);
  const items = roster.state.kind === 'ready' ? roster.state.value : undefined;
  const verified = items?.find((client) => client.id === clientId);
  useEffect(() => { if (verified) setLastClient(verified); }, [verified]);
  useEffect(() => {
    if (!account || !authorized) return;
    let live = true;
    void account.read('profile').then((value) => { if (live && value) setRole(value.user.role); }).catch(() => undefined);
    return () => { live = false; };
  }, [account, authorized]);
  const client = verified ?? (lastClient?.id === clientId ? lastClient : undefined);
  const matches = items?.filter((item) => selectName(item).toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru')));

  function choose(next: Scope, discard = false) {
    if (busy.current) return;
    const same = next.mode === scope.mode && (next.mode === 'self' || next.id === clientId);
    if (same) { setPicker(false); return; }
    if (dirty.current && !discard) { setConfirm(next); setPicker(false); return; }
    dirty.current = false; setConfirm(undefined); setPicker(false); setScope(next);
  }
  function openPicker() { if (!busy.current && authorized) { setQuery(''); setPicker(true); } }

  return <>
    <Copy kind="title">{chart ? 'Аналитика прогресса' : 'Замеры'}</Copy>
    {chart && <ScopeTabs label="Раздел аналитики" joined options={[
      { label: 'Тренировки', selected: training, action: () => { if (!training) router.replace(trainingAnalyticsRoute(verified?.id)); } },
      { label: 'Антропометрия', selected: !training, action: () => { if (training) router.replace(progressRoute(verified?.id)); } },
    ]} />}
    {(role === 'trainer' || initial !== undefined) && <ScopeTabs label={training ? 'Чьи тренировки' : 'Чьи замеры'} disabled={pending} options={[
      { label: 'Я', selected: !clientsMode, action: () => choose({ mode: 'self' }) },
      { label: 'Клиенты', selected: clientsMode, action: () => choose({ mode: 'client' }) },
    ]} />}
    {!training && !authorized && <Status tone="warning">{online ? 'Войдите снова для доступа к замерам.'
      : 'Без сети история, замеры и фотографии недоступны. Новые записи не ставятся в очередь.'}</Status>}
    {training && clientsMode && !authorized && <Status tone="warning">Графики клиента доступны онлайн.</Status>}
    {authorized && clientsMode && <>
      {roster.state.kind === 'loading' && <Loading label="Проверяем доступ к клиентам…" />}
      {(roster.state.kind === 'error' || (items && clientId !== undefined && !verified)) && <Status tone="error">
        Данные недоступны. Проверьте доступ и активность связи.
      </Status>}
      {roster.state.kind === 'error' && <Action label="Повторить проверку" onPress={roster.reload} />}
      {items && (verified ? <ClientRow client={verified} caption={chart ? 'Клиент' : 'Замер для'} choose={openPicker} change disabled={pending} />
        : items.length ? <Empty title="Выберите клиента" description={chart ? 'Откроются графики выбранного клиента.' : 'Откроются замеры и история выбранного клиента.'}>
          <Action label="Выбрать клиента" onPress={openPicker} tone="primary" />
        </Empty> : <Empty title="Нет активных клиентов" description="Здесь появятся клиенты с активной связью." />)}
    </>}
    {training ? (!clientsMode || (authorized && verified)) && <TrainingAnalyticsScreen
      key={JSON.stringify([verified?.id, verified?.accountId])} client={verified} />
      : (!clientsMode || client) && <OnlineMeasurements key={clientsMode ? JSON.stringify([client?.id, client?.accountId]) : 'self'}
      chart={chart} client={clientsMode ? client : undefined} ready={authorized && (!clientsMode || !!verified)}
      onDraft={(value) => { dirty.current = value; }} onPending={(value) => { busy.current = value; setPending(value); }} />}
    {chart && !training && (verified || !clientsMode) && <Action href={measurementsRoute(verified?.id)} label="К замерам" tone="quiet" />}
    {picker && authorized && items && <HomeSheet title="Выберите клиента" close={() => setPicker(false)} busy={false}>
      <Field label="Поиск" placeholder="Имя клиента" value={query} onChangeText={setQuery} />
      {matches?.map((item) => <ClientRow key={item.id} client={item} choose={() => choose({ mode: 'client', id: item.id })} />)}
      {!matches?.length && <Copy kind="muted">По вашему запросу никого не найдено.</Copy>}
      <Action label="Отмена" onPress={() => setPicker(false)} />
    </HomeSheet>}
    {confirm && <HomeSheet title="Замер не сохранён" close={() => setConfirm(undefined)} busy={false}>
      <Card><Copy>При смене человека введённые данные будут удалены.</Copy></Card>
      <Action label="Продолжить редактирование" onPress={() => setConfirm(undefined)} tone="primary" />
      <Action label="Сменить без сохранения" onPress={() => choose(confirm, true)} tone="danger" />
    </HomeSheet>}
  </>;
}

const local = StyleSheet.create({
  avatar: { width: 36, height: 36, justifyContent: 'center', alignItems: 'center', borderRadius: radius.control },
});
