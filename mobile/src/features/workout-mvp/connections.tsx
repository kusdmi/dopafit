import { Redirect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, View } from 'react-native';
import { ConnectionError, type ConnectionCommand, type ConnectionResult } from '../../data/trainer-client';
import { uuidPattern } from '../../domain/identity';
import { dateLabel } from '../../domain/measurements';
import { workoutBooking, type WorkoutBooking } from '../../domain/personal-workout';
import { canAssign, canDecide, type LinkRequest, type LinkStatus } from '../../domain/trainer-client';
import { ClientLimit, ConnectionConfirm, ConnectionLine, ConnectionState, ConnectionTabs, ProfileIdentity,
  connectionIcons, connectionLayout } from '../trainer-workspace/connection-ui';
import { useFresh } from '../trainer-workspace/state';
import { HomeHeader } from './home-ui';
import { connectionsRoute, trainerClientRoute, trainerRoute, useWorkout } from './runtime';
import { Action, Card, Copy, Field, Loading, Status } from './ui';

const statusLabels: Record<LinkStatus, string> = {
  pending: 'Ожидает ответа', accepted: 'Принят', declined: 'Отклонён', cancelled: 'Отменён',
};
const notices: Record<Exclude<ConnectionResult['kind'], 'success'>, string> = {
  pending: 'Запрос выполняется…',
  conflict: 'Состояние изменилось или запрос уже существует. Проверьте обновлённый список.',
  forbidden: 'Недостаточно прав или действие ограничено тарифом.',
  'client-limit': 'Тренер достиг лимита клиентов по текущему тарифу.',
  revoked: 'Связь или запрос больше недоступны.',
  rejected: 'Не удалось отправить запрос. Проверьте email или телефон.',
  unavailable: 'Не удалось связаться с сервером.',
  retired: 'Действие прервано. Проверьте вход.',
  offline: 'Действие доступно только онлайн.',
  ambiguous: 'Результат не подтверждён. Проверьте обновлённые данные перед повторным действием.',
};

const stamp = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
export const requestsRoute = { pathname: connectionsRoute, params: { tab: 'requests' } } as const;

export function ConnectionsScreen() {
  const { connections, online, authorized } = useWorkout();
  const { clientId, eventId, eventVersion, programId, tab, requestId, from } = useLocalSearchParams<{
    clientId?: string | string[]; eventId?: string; eventVersion?: string; programId?: string;
    tab?: string; requestId?: string; from?: string;
  }>();
  const booking = workoutBooking(eventId, eventVersion);
  const target = Array.isArray(clientId) ? '' : clientId;
  if ((eventId !== undefined || eventVersion !== undefined || programId !== undefined) &&
      (!booking || typeof programId !== 'string' || !uuidPattern.test(programId) || typeof target !== 'string' || !uuidPattern.test(target))) {
    return <><HomeHeader title="Назначение клиенту" /><ConnectionState title="Назначение недоступно" description="Откройте событие заново." /></>;
  }
  if (!authorized) return <>
    <HomeHeader title={target !== undefined ? 'Назначение клиенту' : tab === 'requests' ? 'Запросы' : 'Связи'} />
    <ConnectionState title={online ? 'Подтвердите вход' : 'Вы без сети'} description={online
      ? 'Войдите, чтобы просмотреть связи.' : 'Связи и назначения доступны только онлайн.'} />
  </>;
  const requested = typeof requestId === 'string' && uuidPattern.test(requestId) ? requestId : undefined;
  return connections.access.isCurrent() ? <OnlineConnections key={JSON.stringify([target, booking?.id, booking?.expected_updated_at, tab, requested, from])}
    target={target} booking={booking} fixedProgram={programId} requestsOnly={tab === 'requests'} requestId={requested} adding={from === 'add'} /> : null;
}

function useConnectionMutation() {
  const { connections } = useWorkout();
  const [outcome, setOutcome] = useState<{ command: ConnectionCommand; result: ConnectionResult }>();
  const mounted = useRef(false);
  const lock = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, [connections]);

  async function run(command: ConnectionCommand, settled?: (result: ConnectionResult) => void) {
    if (lock.current || !connections.access.isCurrent()) return;
    lock.current = true;
    setOutcome({ command, result: { kind: 'pending' } });
    try {
      const result = await connections.execute(command);
      if (!mounted.current || !connections.access.isCurrent()) return;
      const next = result.kind === 'pending' ? { kind: 'conflict' } as const : result;
      setOutcome({ command, result: next });
      settled?.(next);
    } finally { lock.current = false; }
  }
  return { outcome, busy: outcome?.result.kind === 'pending', run };
}

function MutationResult({ outcome, trainer }: Pick<ReturnType<typeof useConnectionMutation>, 'outcome'> & { trainer?: boolean }) {
  if (!outcome || outcome.result.kind === 'pending') return null;
  const { command, result } = outcome;
  if (result.kind === 'client-limit' && trainer && command.kind === 'accept') {
    return <ClientLimit description="Текущий тариф ограничивает число клиентов с аккаунтом." />;
  }
  if (result.kind !== 'success') return <Card style={connectionLayout.plain}>
    <Copy kind="error" testID="connections-result">{notices[result.kind]}</Copy>
  </Card>;
  const message = result.copyId ? 'Программа назначена: у клиента появилась отдельная копия.'
    : command.kind === 'invite' ? 'Запрос отправлен.' : command.kind === 'unlink' ? 'Связь завершена.'
      : command.kind === 'cancel' ? 'Запрос отменён.' : command.kind === 'accept' ? 'Запрос принят.' : 'Запрос отклонён.';
  return <Status tone="success" announce testID="connections-result">{message}</Status>;
}

export function InviteClientForm({ disabled }: { disabled?: boolean }) {
  const { outcome, busy, run } = useConnectionMutation();
  return <View style={connectionLayout.group}>
    <InviteForm role="trainer" busy={busy} disabled={disabled} send={(query, clear) => void run({ kind: 'invite', query }, (result) => {
      if (result.kind === 'success') clear();
    })} />
    <MutationResult outcome={outcome} />
  </View>;
}

function InviteForm({ role, send, busy, disabled }: {
  role: 'client' | 'trainer'; send(query: string, clear: () => void): void; busy: boolean; disabled?: boolean;
}) {
  const [contact, setContact] = useState('');
  const trimmed = contact.trim();
  const query = /^\+[\d\s()-]+$/.test(trimmed) ? trimmed.replace(/[\s()-]/g, '') : trimmed;
  return <View style={connectionLayout.group}>
    <Copy kind="heading">{role === 'trainer' ? 'Клиент уже в приложении?' : 'Найти тренера'}</Copy>
    <Copy kind="muted">Введите email или телефон для отправки запроса.</Copy>
    <Field label="Email или телефон" placeholder="Введите email или телефон" testID="connection-contact" value={contact}
      onChangeText={setContact} autoCapitalize="none" autoCorrect={false} returnKeyType="done" maxLength={255} editable={!busy && !disabled} />
    <Action label="Отправить запрос" tone="primary" busy={busy} disabled={disabled || !trimmed} onPress={() => {
      Keyboard.dismiss();
      send(query, () => setContact(''));
    }} />
  </View>;
}

function OnlineConnections({ target, booking, fixedProgram, requestsOnly, requestId, adding }: {
  target?: string; booking?: WorkoutBooking; fixedProgram?: string; requestsOnly: boolean; requestId?: string; adding: boolean;
}) {
  const { connections } = useWorkout();
  const load = useCallback(() => connections.read(target !== undefined), [connections, target]);
  const { state, reload } = useFresh(connections.access, load, undefined, true);
  const { outcome, run, busy } = useConnectionMutation();
  const [direction, setDirection] = useState<LinkRequest['direction']>('incoming');
  const [programId, setProgram] = useState<string>();
  const [confirm, setConfirm] = useState<{ kind: 'unlink' | 'cancel'; id: string }>();
  const view = state.kind === 'ready' ? state.value : undefined;
  const role = view?.role;
  const send = (command: ConnectionCommand, clear?: () => void) => void run(command, (result) => {
    if (result.kind === 'success') {
      clear?.();
      if (command.kind === 'invite' && role === 'client') setDirection('outgoing');
    }
    setConfirm(undefined);
    setProgram(undefined);
    if (command.kind !== 'invite' || result.kind === 'success' || result.kind === 'conflict' || result.kind === 'ambiguous') reload();
  });

  if (role === 'trainer' && target === undefined && !requestsOnly && !requestId) return <Redirect href={trainerRoute} />;
  const heading = target !== undefined ? 'Назначение клиенту' : role === 'client' ? 'Мой тренер' : adding ? 'Добавить клиента' : 'Запросы';
  const client = view?.role === 'trainer' ? view.clients.find((row) => row.id === target && canAssign(view.role, row)) : undefined;
  const program = view?.role === 'trainer' ? view.programs.find((row) => row.id === (fixedProgram ?? programId)) : undefined;
  const trainer = view?.role === 'client' ? view.trainer : null;
  const requested = requestId ? view?.requests.find((request) => request.id === requestId && canDecide(request)) : undefined;
  const actionableConfirm = confirm && (confirm.kind === 'unlink' ? trainer?.id === confirm.id
    : view?.requests.some((request) => request.id === confirm.id && request.direction === 'outgoing' && request.status === 'pending'));

  return <>
    <HomeHeader title={heading} />
    {target && <Action href={trainerClientRoute(target)} label="К карточке клиента" disabled={busy} />}
    {role === 'trainer' && target === undefined && <ConnectionTabs label={adding ? 'Добавление клиента' : 'Клиенты'} tabs={[
      { label: adding ? 'Добавить' : 'Мои клиенты', href: adding ? trainerClientRoute('new') : trainerRoute, selected: false },
      { label: 'Запросы', selected: true },
    ]} />}
    <MutationResult outcome={outcome} trainer={role === 'trainer'} />
    {state.kind === 'loading' && <Loading label={target !== undefined ? 'Проверяем назначение…' : 'Загружаем связи…'} />}
    {state.kind === 'error' && <ConnectionState title="Не удалось загрузить связи" description={state.message} retry={reload} />}
    {view && target !== undefined && (client && view.role === 'trainer' ? <Card>
      <Copy kind="section">Назначить программу</Copy>
      <Copy>{client.name || 'Клиент'}</Copy>
      <Copy kind="muted">Клиент получит отдельную копию текущей версии программы.</Copy>
      {!view.programs.length && <Copy kind="muted">Нет собственных программ для назначения.</Copy>}
      {booking && <Copy>Назначение относится к выбранному событию: {program?.name ?? 'программа недоступна'}.</Copy>}
      {!booking && view.programs.map((row) => <Action key={row.id} label={row.name} selected={row.id === programId}
        disabled={busy} onPress={() => setProgram(row.id)} />)}
      <Action label="Назначить копию" tone="primary" busy={busy} disabled={!program}
        onPress={() => { if (program) send({ kind: 'assign', clientId: client.id, program, booking }); }} />
    </Card> : <ConnectionState title="Активная связь недоступна" description="Проверьте статус клиента в списке связей." />)}
    {view?.role === 'client' && target === undefined && <>
      {trainer ? <Card style={connectionLayout.plain}>
        <ProfileIdentity name={trainer.name} caption="Ваш тренер" />
        {trainer.phone && <ConnectionLine icon={connectionIcons.phone}>{trainer.phone}</ConnectionLine>}
        {trainer.since && <ConnectionLine icon={connectionIcons.calendar}>Вместе с {dateLabel(trainer.since)}</ConnectionLine>}
        <Action label="Отвязаться от тренера" tone="danger" disabled={busy}
          onPress={() => setConfirm({ kind: 'unlink', id: trainer.id })} />
      </Card> : <>
        <Copy kind="muted">Нет активной связи с тренером.</Copy>
        <InviteForm role="client" busy={busy && outcome?.command.kind === 'invite'} disabled={busy}
          send={(query, clear) => send({ kind: 'invite', query }, clear)} />
      </>}
      <Copy kind="heading">Ваши заявки</Copy>
      <ConnectionTabs label="Ваши заявки" tabs={[
        { label: 'От тренера', selected: direction === 'incoming', onPress: () => setDirection('incoming') },
        { label: 'Мои запросы', selected: direction === 'outgoing', onPress: () => setDirection('outgoing') },
      ]} />
    </>}
    {view && target === undefined && <>
      {requestId && !requested && !outcome && <ConnectionState title="Заявка недоступна" description="Возможно, запрос уже обработан или отозван." />}
      {(view.role === 'trainer' ? ['incoming', 'outgoing'] as const : [direction]).map((group) => {
        const requests = view.requests.filter((request) => request.direction === group && request.id !== requested?.id);
        if (requested && requested.direction === group) requests.unshift(requested);
        return <View key={group} style={connectionLayout.group}>
          {view.role === 'trainer' && <Copy kind="heading">{group === 'incoming' ? 'Входящие' : 'Отправленные'}</Copy>}
          {!requests.length && <Copy kind="muted">{group === 'incoming' ? 'Нет новых запросов.' : 'Нет отправленных запросов.'}</Copy>}
          {requests.map((request) => <Card key={request.id} style={connectionLayout.plain} testID={`link-request-${request.id}`}>
            <View style={connectionLayout.row}>
              <View style={connectionLayout.fill}>
                <Copy kind="heading">{request.sender || (group === 'incoming' ? 'Входящий запрос' : 'Исходящий запрос')}</Copy>
                {request.createdAt && <Copy kind="muted">{stamp.format(new Date(request.createdAt))}</Copy>}
                {requested && requested.id === request.id && <Copy kind="muted">Из уведомления</Copy>}
              </View>
              <Status tone={request.status === 'pending' ? 'warning' : request.status === 'accepted' ? 'success' : 'neutral'}>
                {statusLabels[request.status]}
              </Status>
            </View>
            {canDecide(request) && <View style={connectionLayout.row}>
              <Action label="Принять" tone="primary" style={connectionLayout.fill} disabled={busy}
                onPress={() => send({ kind: 'accept', id: request.id })} />
              <Action label="Отклонить" style={connectionLayout.fill} disabled={busy}
                onPress={() => send({ kind: 'decline', id: request.id })} />
            </View>}
            {group === 'outgoing' && request.status === 'pending' && <Action label="Отменить запрос" disabled={busy}
              onPress={() => setConfirm({ kind: 'cancel', id: request.id })} />}
          </Card>)}
        </View>;
      })}
    </>}
    {actionableConfirm && confirm && <ConnectionConfirm title={confirm.kind === 'unlink' ? 'Отвязаться от тренера?' : 'Отменить запрос?'}
      label={confirm.kind === 'unlink' ? 'Подтвердить разрыв' : 'Подтвердить отмену запроса'}
      description={confirm.kind === 'unlink' ? 'Тренер потеряет доступ к вашим данным. Полученные программы останутся у вас.'
        : 'Получатель больше не сможет принять этот запрос.'}
      busy={busy} close={() => setConfirm(undefined)} confirm={() => send(confirm)} />}
  </>;
}
