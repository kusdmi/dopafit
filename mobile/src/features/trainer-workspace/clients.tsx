import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState, type ReactNode } from 'react';
import { Keyboard, Text, View } from 'react-native';
import { ConnectionError } from '../../data/trainer-client';
import { uuidPattern } from '../../domain/identity';
import { dateLabel, isMeasurementDate, localDate } from '../../domain/measurements';
import { russianCountForm } from '../../domain/russian-plural';
import type { CardCommand, ClientCard, RosterClient } from '../../domain/trainer-client';
import type { WorkoutResults } from '../../domain/trainer-workspace';
import { InviteClientForm, requestsRoute } from '../workout-mvp/connections';
import { HomeGlyph, HomeHeader } from '../workout-mvp/home-ui';
import { assignmentRoute, clientHistoryRoute, clientProgramsRoute, measurementsRoute, progressRoute, trainerCalendarRoute,
  trainerClientRoute, trainerRoute, useWorkout } from '../workout-mvp/runtime';
import { space, type, usePalette } from '../workout-mvp/theme';
import { Action, Card, Copy, Field, FrameAccessory, Loading, Status } from '../workout-mvp/ui';
import { ClientLimit, ConnectionConfirm, ConnectionLine, ConnectionState, ConnectionTabs, ProfileIdentity, connectionIcons, connectionLayout } from './connection-ui';
import { useFresh, useServerAction } from './state';

const addRoute = trainerClientRoute('new');
const addRequestsRoute = { ...requestsRoute, params: { ...requestsRoute.params, from: 'add' } } as const;
const activityDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });

function TrainerOnline({ title, children, cardRoute }: { title: string; children: ReactNode; cardRoute?: boolean }) {
  const { online, authorized, trainerWorkspace } = useWorkout();
  return <>
    <HomeHeader title={title} backHref={cardRoute ? trainerRoute : undefined} />
    {!authorized ? <ConnectionState title={online ? 'Подтвердите вход' : 'Вы без сети'} description={online
      ? 'Подключите аккаунт для просмотра карточек и запросов.' : 'Без сети данные кабинета недоступны. Подключитесь, чтобы продолжить.'} />
      : trainerWorkspace.access.isCurrent() && children}
  </>;
}

export function TrainerScreen() {
  return <TrainerOnline title="Клиенты"><Roster /></TrainerOnline>;
}

function Roster() {
  const { trainerWorkspace } = useWorkout();
  const c = usePalette();
  const load = useCallback(() => trainerWorkspace.roster(), [trainerWorkspace]);
  const { state, reload } = useFresh(trainerWorkspace.access, load, undefined, true);
  const clients = state.kind === 'ready' ? state.value : undefined;
  const former = clients?.filter((row) => row.status === 'unlinked') ?? [];
  const active = clients?.filter((row) => row.status === 'active') ?? [];
  const archived = clients?.filter((row) => row.status === 'archived') ?? [];
  const visible = [...active, ...archived];
  return <>
    <ConnectionTabs label="Клиенты" tabs={[
      { label: 'Мои клиенты', selected: true },
      { label: 'Запросы', selected: false, href: requestsRoute },
    ]} />
    {state.kind === 'loading' && <Loading label="Загружаем клиентов…" />}
    {state.kind === 'error' && <ConnectionState title="Не удалось загрузить список" description={state.message} retry={reload} />}
    {clients && <>
      {clients.length > 0 && <Card style={[connectionLayout.plain, connectionLayout.row, { alignItems: 'flex-start' }]} testID="clients-summary">
        {[[clients.length, 'Всего клиентов'], [active.length, 'Активных'], [clients.reduce((total, row) => total + row.workoutCount, 0), 'Тренировок']]
          .map(([value, label]) => <View key={label} style={connectionLayout.fill}>
            <Text style={[type.section, { color: c.text, fontVariant: ['tabular-nums'] }]}>{value}</Text>
            <Text style={[type.caption, { color: c.muted }]}>{label}</Text>
          </View>)}
      </Card>}
      {visible.length > 0 && <View style={connectionLayout.group}>
        <Copy kind="heading">Клиенты</Copy>
        {visible.map((row) => <RosterRow key={row.id} row={row} />)}
      </View>}
      {former.length > 0 && <View style={connectionLayout.group}>
        <Copy kind="heading">Бывшие клиенты</Copy>
        {former.map((row) => <RosterRow key={row.id} row={row} />)}
      </View>}
      {!clients.length && <ConnectionState title="Пока нет клиентов" description="Добавьте карточку или отправьте запрос клиенту, у которого уже есть аккаунт." />}
      <Action href={trainerCalendarRoute} label="Календарь тренера" tone="quiet" appearance="list" />
      <FrameAccessory placement="action">
        <View style={{ width: '100%', maxWidth: 408, alignSelf: 'center', backgroundColor: c.bg, paddingHorizontal: space.xxs }}>
          <Action href={addRoute} label="Добавить клиента" tone="primary" />
        </View>
      </FrameAccessory>
    </>}
  </>;
}

function RosterRow({ row }: { row: RosterClient }) {
  const c = usePalette();
  const active = row.status === 'active';
  const former = row.status === 'unlinked';
  const name = row.name || (former ? 'Бывший клиент' : 'Клиент');
  const caption = former ? 'Бывший клиент' : !active ? 'Профиль в архиве' : row.accountId ? 'С аккаунтом' : 'Без аккаунта';
  const workouts = russianCountForm(row.workoutCount, 'тренировка', 'тренировки', 'тренировок');
  return <Action label={(former ? 'Связь завершена, ' : 'Карточка клиента, ') + name} href={trainerClientRoute(row.id)}
    testID={`${former ? 'former-client' : !active ? 'archived-client' : row.accountId ? 'trainer-client' : 'managed-client'}-${row.id}`}
    style={{ backgroundColor: c.surface, padding: space.sm, borderColor: c.surface }}
    adornment={<View style={[connectionLayout.group, { width: '100%' }]}>
      <ProfileIdentity name={name} caption={caption} muted={!active} chevron />
      <View style={connectionLayout.row}>
        <View style={connectionLayout.fill}><Copy kind="muted">{row.workoutCount} {workouts}
          {row.lastActivity ? ' · ' + activityDate.format(new Date(row.lastActivity)) : ''}</Copy></View>
        <Status tone={active ? 'success' : 'neutral'}>{active ? 'Активен' : former ? 'Связь завершена' : 'В архиве'}</Status>
      </View>
      {row.hasInjuries && <ConnectionLine icon={connectionIcons.warning} warning>Есть ограничения по здоровью</ConnectionLine>}
    </View>} />;
}

export function TrainerClientScreen() {
  const { clientId } = useLocalSearchParams<{ clientId?: string | string[] }>();
  const cardId = typeof clientId === 'string' ? clientId : '';
  return <TrainerOnline title={cardId === 'new' ? 'Добавить клиента' : 'Карточка клиента'} cardRoute>
    {cardId === 'new' ? <CreateCard /> : <ClientDetail key={cardId} cardId={cardId} />}
  </TrainerOnline>;
}

function CreateCard() {
  const { trainerWorkspace } = useWorkout();
  const load = useCallback(() => trainerWorkspace.roster(), [trainerWorkspace]);
  const fresh = useFresh(trainerWorkspace.access, load, undefined, true);
  // A create attempt does not invalidate the form. Keep it mounted so errors preserve the draft.
  const { run, busy, notice, noticeKind } = useServerAction({ current: fresh.current, invalidate: () => {}, reload: fresh.reload });
  const [created, setCreated] = useState<string>();
  const uncertain = noticeKind === 'ambiguous';
  return <>
    <ConnectionTabs label="Добавление клиента" tabs={[
      { label: 'Добавить', selected: true }, { label: 'Запросы', selected: false, href: addRequestsRoute },
    ]} />
    {fresh.state.kind === 'loading' && !busy && !notice && !created && <Loading label="Проверяем доступ…" />}
    {fresh.state.kind === 'error' && <ConnectionState title="Не удалось проверить доступ" description={fresh.state.message} retry={fresh.reload} />}
    {noticeKind === 'client-limit' ? <ClientLimit description="На текущем тарифе добавить профиль без аккаунта сейчас нельзя." />
      : notice && <Copy kind="error">{notice}</Copy>}
    {uncertain && <Action href={trainerRoute} replace label="Проверить список клиентов" />}
    {created && <Card style={connectionLayout.plain}>
      <Status tone="success" announce>Профиль клиента создан</Status>
      <Action href={trainerClientRoute(created)} label="Открыть карточку" tone="primary" />
      <Action label="Добавить ещё клиента" onPress={() => setCreated(undefined)} />
    </Card>}
    {fresh.state.kind === 'ready' && !created && <>
      <View style={connectionLayout.group}>
        <Copy kind="heading">Создать клиента самому</Copy>
        <Copy kind="muted">Профиль клиента без аккаунта</Copy>
        <CardForm busy={busy} blocked={uncertain} onSave={(form, note) => void run(async () => {
          const id = await trainerWorkspace.changeCard({ kind: 'create', form, note });
          if (id && fresh.current()) setCreated(id);
        }, () => true)} />
      </View>
      <InviteClientForm disabled={busy} />
    </>}
  </>;
}

function ClientDetail({ cardId }: { cardId: string }) {
  const { trainerWorkspace } = useWorkout();
  const load = useCallback(async () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89);
    try {
      return await trainerWorkspace.client(cardId, localDate(start), localDate(now));
    } catch (error) {
      if (!(error instanceof ConnectionError) || error.kind !== 'revoked' || !uuidPattern.test(cardId)) throw error;
      const former = (await trainerWorkspace.roster()).find((row) => row.id === cardId && row.status === 'unlinked');
      if (!former) throw error;
      return { former };
    }
  }, [trainerWorkspace, cardId]);
  const fresh = useFresh(trainerWorkspace.access, load, undefined, true);
  const { state, reload } = fresh;
  const { run, busy, notice } = useServerAction(fresh);
  if (state.kind === 'loading') return <>
    {notice && <Copy kind="error">{notice}</Copy>}
    <Loading label={busy ? 'Сохраняем изменения…' : 'Загружаем карточку клиента…'} />
  </>;
  if (state.kind === 'error') return <>
    {notice && <Copy kind="error">{notice}</Copy>}
    <ConnectionState title="Не удалось загрузить карточку" description={state.message} retry={reload} />
  </>;
  const value = state.value;
  if ('former' in value) return <>
    {notice && <Copy kind="error">{notice}</Copy>}
    <Card style={connectionLayout.plain}>
      <ProfileIdentity name="Бывший клиент" caption="Аккаунт отвязан" status="Связь завершена" muted />
      <Copy kind="muted">Чтобы снова работать с клиентом, отправьте новый запрос на связь.</Copy>
      <Action href={addRoute} label="Отправить новый запрос" tone="primary" />
    </Card>
  </>;
  const card = value.card;
  const send = (command: CardCommand) => void run(async () => { await trainerWorkspace.changeCard(command); });
  return <>
    {notice && <Copy kind="error">{notice}</Copy>}
    <CardOverview key={JSON.stringify(card)} card={card} send={send} />
    {card.status === 'active' && <>
      <Copy kind="heading">Работа с клиентом</Copy>
      <Action href={clientProgramsRoute(cardId)} label="Провести тренировку за клиента" />
      <Action href={clientHistoryRoute(cardId)} label="Журнал тренировок клиента" />
      {card.accountId && <Action href={assignmentRoute(cardId)} label="Назначить программу" />}
      <Action href={progressRoute(cardId)} label="Динамика клиента" />
      <Results results={value.workouts} />
    </>}
  </>;
}

function CardOverview({ card, send }: { card: ClientCard; send(command: CardCommand): void }) {
  const c = usePalette();
  const [confirm, setConfirm] = useState<'archive' | 'unarchive' | 'unlink'>();
  const [edit, setEdit] = useState(false);
  const [note, setNote] = useState(card.note ?? '');
  const linked = card.accountId !== null;
  const active = card.status === 'active';
  const action = confirm ? confirmations[confirm] : undefined;
  return <>
    <Card testID="trainer-client-overview" style={connectionLayout.plain}>
      <ProfileIdentity name={card.name || 'Клиент'} caption={active ? (linked ? 'С аккаунтом' : 'Без аккаунта') : 'Профиль в архиве'}
        status={active ? 'Активен' : 'В архиве'} muted={!active} />
      {card.phone && <ConnectionLine icon={connectionIcons.phone}>{card.phone}</ConnectionLine>}
    </Card>
    <Card style={connectionLayout.plain}>
      <ConnectionLine icon={connectionIcons.calendar}>Работаете вместе с {dateLabel(card.start)}</ConnectionLine>
      {card.injuries && <ConnectionLine icon={connectionIcons.warning} warning>{card.injuries}</ConnectionLine>}
    </Card>
    {active && <Action label="Замеры клиента" href={measurementsRoute(card.id)}
      adornment={<View style={[connectionLayout.row, { width: '100%' }]}>
        <HomeGlyph path={connectionIcons.ruler} color={c.accentInk} size={19} />
        <View style={connectionLayout.fill}><Copy kind="heading">Замеры клиента</Copy></View>
        <HomeGlyph path="m9 6 6 6-6 6" color={c.muted} size={16} />
      </View>} />}
    {linked && active && <Copy kind="muted">Личные данные редактирует клиент.</Copy>}
    {edit && !linked && <CardForm card={card} onSave={(form) => send({ kind: 'edit', card, form })} />}
    <View style={connectionLayout.group}>
      <Field label="Заметка тренера" placeholder="Видно только вам" value={note} maxLength={2000}
        multiline onChangeText={setNote} style={connectionLayout.tallField} />
      <Action label="Сохранить заметку" tone="primary" disabled={note.trim() === (card.note ?? '').trim()}
        onPress={() => { Keyboard.dismiss(); send({ kind: 'note', card, note: note.trim() }); }} />
    </View>
    <View style={connectionLayout.group}>
      <Copy kind="heading">Действия</Copy>
      {!linked && <Action label={edit ? 'Скрыть форму' : 'Редактировать карточку'} onPress={() => setEdit(!edit)} />}
      {!linked && active && <Action href={addRoute} label="Привязать аккаунт через запрос" />}
      <Action label={active ? 'Архивировать карточку' : 'Восстановить из архива'}
        onPress={() => setConfirm(active ? 'archive' : 'unarchive')} />
      {linked && <Action label="Отвязать клиента" tone="danger" onPress={() => setConfirm('unlink')} />}
    </View>
    {confirm && action && <ConnectionConfirm {...action} busy={false} close={() => setConfirm(undefined)}
      confirm={() => send({ kind: confirm, card })} />}
  </>;
}

const confirmations = {
  archive: { title: 'Архивировать карточку?', label: 'Подтвердить архивацию',
    description: 'История и действия клиента будут доступны после восстановления карточки.' },
  unarchive: { title: 'Восстановить карточку?', label: 'Подтвердить восстановление', danger: false,
    description: 'Карточка вернётся в список активных клиентов.' },
  unlink: { title: 'Отвязать клиента?', label: 'Подтвердить разрыв',
    description: 'Доступ к данным клиента закроется. Клиент сохранит полученные программы.' },
};

function CardForm({ card, busy = false, blocked, onSave }: {
  card?: ClientCard; busy?: boolean; blocked?: boolean; onSave(form: Extract<CardCommand, { kind: 'create' }>['form'], note: string): void;
}) {
  const [name, setName] = useState(card?.name ?? '');
  const [phone, setPhone] = useState(card?.phone ?? '');
  const [injuries, setInjuries] = useState(card?.injuries ?? '');
  const [start, setStart] = useState(card?.start ?? '');
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState({ name: false, phone: false, start: false });
  const mark = (field: keyof typeof touched) => setTouched((all) => ({ ...all, [field]: true }));
  const trimmedPhone = phone.trim().replace(/[\s()-]/g, '');
  const badName = !name.trim();
  const badPhone = !!phone.trim() && !/^\+\d{10,15}$/.test(trimmedPhone);
  const badDate = !!start && !isMeasurementDate(start);
  return <View style={connectionLayout.group}>
    <Field label="Имя клиента" placeholder="Введите имя" testID="managed-card-name" maxLength={100} value={name}
      editable={!busy} invalid={touched.name && badName} onChangeText={setName} onBlur={() => mark('name')} />
    {touched.name && badName && <Copy kind="error">Введите имя клиента.</Copy>}
    <Field label="Телефон клиента (+код)" placeholder="+7 900 000-00-00" maxLength={24} value={phone} keyboardType="phone-pad"
      editable={!busy} invalid={touched.phone && badPhone} onChangeText={setPhone} onBlur={() => mark('phone')} />
    {touched.phone && badPhone && <Copy kind="error">Введите телефон с кодом страны.</Copy>}
    <Field label="Ограничения по здоровью" placeholder="Укажите при необходимости" value={injuries} onChangeText={setInjuries}
      editable={!busy} multiline maxLength={2000} style={connectionLayout.tallField} />
    {card && <Field label="Дата начала (ГГГГ-ММ-ДД)" maxLength={10} value={start}
      editable={!busy} invalid={touched.start && badDate} onChangeText={setStart} onBlur={() => mark('start')} />}
    {touched.start && badDate && <Copy kind="error">Укажите дату в формате ГГГГ-ММ-ДД.</Copy>}
    {!card && <Field label="Заметка тренера" placeholder="Видно только вам" value={note} onChangeText={setNote}
      editable={!busy} multiline maxLength={2000} style={connectionLayout.tallField} />}
    <Action label={card ? 'Сохранить карточку' : 'Создать профиль'} tone="primary" busy={busy} disabled={blocked || badName || badPhone || badDate}
      onPress={() => {
        Keyboard.dismiss();
        onSave({ name: name.trim(), phone: trimmedPhone || null, injuries: injuries.trim() || null, start: start || undefined }, note.trim());
      }} />
  </View>;
}

function Results({ results }: { results?: WorkoutResults }) {
  return <Card style={connectionLayout.plain}>
    <Copy kind="heading">Результаты тренировок по дням</Copy>
    {results ? <>
      <Copy kind="muted">{dateLabel(results.from)} — {dateLabel(results.to)}{results.limited ? ' · период ограничен тарифом' : ''}</Copy>
      {!results.days.length && <Copy kind="muted">Нет завершённых тренировок за этот период.</Copy>}
      {[...results.days].reverse().map((day) => <View key={day.date} testID={`trainer-workout-day-${day.date}`}>
        <Copy kind="heading">{dateLabel(day.date)}</Copy>
        <Copy>{[`Тренировок: ${day.sessions}`, day.sets !== null && `Подходов: ${day.sets}`,
          day.reps !== null && `Среднее число повторов: ${day.reps}`, day.weight !== null && `Средний вес: ${day.weight} кг`].filter(Boolean).join(' · ')}</Copy>
      </View>)}
    </> : <Copy kind="error">Результаты тренировок недоступны. Попробуйте открыть карточку заново.</Copy>}
  </Card>;
}
