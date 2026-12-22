import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { AccountEvent } from '../../data/account-calendar';
import { ConnectionError } from '../../data/trainer-client';
import { dateLabel, isMeasurementDate } from '../../domain/measurements';
import { workoutBooking } from '../../domain/personal-workout';
import { calendarTime, inCalendar, monthKey, monthOf, serverDay, validEventDate, type CalendarCommand,
  type CalendarEvent, type EventDraft } from '../../domain/trainer-workspace';
import { CalendarMonth, calendarDayTitle } from '../workout-mvp/calendar-ui';
import { HomeGlyph, HomeHeader, HomeSheet } from '../workout-mvp/home-ui';
import { useMonth } from '../workout-mvp/month';
import { assignmentRoute, clientProgramsRoute, historyRoute, programRoute, receivedProgramRoute, receivedRoute, useWorkout } from '../workout-mvp/runtime';
import { space, usePalette } from '../workout-mvp/theme';
import { Action, Card, Copy, Field, Status, styles } from '../workout-mvp/ui';
import { useFresh, useServerAction } from './state';

const statuses: Record<CalendarEvent['status'], string> = { planned: 'Запланировано', completed: 'Проведена', cancelled: 'Отменено' };

export function TrainerCalendarScreen() { return <CalendarRoute client={false} />; }

export function CalendarRoute({ client }: { client: boolean }) {
  const { date: value } = useLocalSearchParams<{ date?: string }>();
  const date = isMeasurementDate(value) && inCalendar(monthOf(value)) ? value : undefined;
  return <Calendar key={date} client={client} date={date} />;
}

function Calendar({ client, date }: { client: boolean; date?: string }) {
  const { trainerWorkspace, accountCalendar, authorized, online } = useWorkout();
  const c = usePalette();
  const [period, setPeriod] = useMonth(date);
  const [day, setDay] = useState(date);
  const [selected, select] = useState<string>();
  const [form, setForm] = useState<{ draft: EventDraft; event?: CalendarEvent }>();
  const [choosingProgram, chooseProgram] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const key = monthKey(period);
  const load = useCallback(async () => {
    if (!authorized) return;
    const [owned, assignments] = await Promise.all([
      trainerWorkspace.calendar(period, client),
      client ? accountCalendar.assignments(period) : undefined,
    ]);
    return { ...owned, assignments: assignments ?? [], key };
  }, [authorized, trainerWorkspace, accountCalendar, period, client, key]);
  const fresh = useFresh(trainerWorkspace.access, load, client && authorized ? 15_000 : undefined);
  const { state, reload } = fresh;
  const { run, busy, notice } = useServerAction(fresh);
  type CalendarView = NonNullable<Awaited<ReturnType<typeof load>>>;
  const [previous, setPrevious] = useState<CalendarView>();
  const ready = state.kind === 'ready' && state.value?.key === key ? state.value : undefined;
  useEffect(() => { if (ready) setPrevious(ready); }, [ready]);
  const last = previous?.key === key ? previous : undefined;
  const view = authorized ? ready ?? (busy ? last : undefined) : undefined;
  // Participant and assignment data require a confirmed relationship. Only owner events remain visible offline.
  const offlineEvents = !online ? last?.events.filter((event) => event.type === 'personal') : undefined;
  const visible = view?.events ?? offlineEvents;
  const event = visible?.find((entry) => entry.id === selected);
  const booking = workoutBooking(event?.id, event?.updatedAt);
  const clients = new Map(view?.clients.map((item) => [item.id, item.name || 'Клиент']));
  const byClient = new Map<string, number>();
  for (const item of view?.events ?? []) {
    if (item.status === 'cancelled') continue;
    for (const id of item.clientIds) byClient.set(id, (byClient.get(id) ?? 0) + 1);
  }
  const dayOwned = visible?.filter((item) => item.date === day);
  const dayAssignments = view?.assignments.filter((item) => item.date === day);
  const cards = day && [
    ...(dayOwned ?? []).map((item) => ({ item, assignment: false as const })),
    ...(dayAssignments ?? []).map((item) => ({ item, assignment: true as const })),
  ].sort((left, right) => left.item.time.localeCompare(right.item.time));
  const allowBooking = !!view && !busy && key >= serverDay().slice(0, 7);
  const close = () => { setDay(undefined); setForm(undefined); chooseProgram(false); select(undefined); setConfirm(false); };

  function edit(item: CalendarEvent) {
    select(item.id);
    chooseProgram(false);
    setForm({ event: item, draft: { date: item.date, time: item.time.slice(0, 8), clientIds: item.clientIds, programId: item.programId } });
  }

  function start(dateToBook?: string) {
    select(undefined);
    setConfirm(false);
    chooseProgram(false);
    setForm({ draft: { date: dateToBook && validEventDate(dateToBook) ? dateToBook : key === serverDay().slice(0, 7) ? serverDay() : key + '-01',
      time: '18:00', clientIds: [], programId: null } });
  }

  function execute(command: CalendarCommand) {
    void run(() => trainerWorkspace.changeEvent(command, client), (error) => {
      const reconcile = !error || (error instanceof ConnectionError && ['ambiguous', 'conflict', 'revoked'].includes(error.kind));
      if (reconcile) {
        setForm(undefined); select(undefined); setConfirm(false);
        if (command.kind !== 'cancel' && (!error || error instanceof ConnectionError && error.kind === 'ambiguous')) {
          setDay(command.draft.date);
          if (monthKey(monthOf(command.draft.date)) !== key) { setPeriod(monthOf(command.draft.date)); return true; }
        }
      }
      return false;
    });
  }

  const entries = visible && [...visible, ...(view?.assignments ?? [])];
  const failed = authorized && !busy && state.kind === 'error';
  const sheetOpen = !!form || !!day && !!(visible || last && authorized);
  const title = form ? form.event ? 'Изменить тренировку' : client ? 'Запись на тренировку' : 'Записать клиента'
    : event ? 'Детали события' : day ? 'Тренировки на ' + calendarDayTitle(day) : '';
  const programName = view?.programs.find((item) => item.id === form?.draft.programId)?.name ?? form?.event?.programName;
  const invalidDate = !!form && !validEventDate(form.draft.date);
  const invalidTime = !!form && !calendarTime.test(form.draft.time);
  function setProgram(programId: string | null) {
    setForm((current) => current && { ...current, draft: { ...current.draft, programId } });
    chooseProgram(false);
  }
  return <>
    <HomeHeader title="Календарь" />
    {!online && <Card variant="quiet"><Copy kind="muted">{offlineEvents
      ? 'Офлайн · доступны загруженные личные тренировки. Запись и изменения недоступны.'
      : 'Офлайн · подключитесь к сети, чтобы загрузить календарь.'}</Copy></Card>}
    {online && !authorized && <Card><Copy kind="muted">Для просмотра календаря подтвердите вход.</Copy></Card>}
    {failed && !sheetOpen && <Card>
      <Copy kind="heading">Календарь не загрузился</Copy>
      <Copy kind="muted">{state.message}</Copy>
      <Action label="Повторить" onPress={reload} />
    </Card>}
    {!failed && <CalendarMonth period={period} events={entries} trainer={!client} busy={busy}
      loading={authorized && !busy && !ready}
      selected={day} selectDay={(value) => { close(); setDay(value); }}
      selectMonth={(value) => { close(); setPeriod(value); }} />}
    {view && !client && byClient.size > 0 && <Card style={{ backgroundColor: c.trainerSoft, borderWidth: 0 }}>
      <View style={styles.row}>
        <Text style={{ flex: 1, color: c.trainer, fontFamily: 'Manrope700' }}>По клиентам</Text>
        <Text style={{ color: c.trainer, fontFamily: 'Manrope700' }}>{view.events.filter((item) => item.type === 'with_clients' && item.status !== 'cancelled').length}</Text>
      </View>
      <Copy kind="muted">{[...byClient].map(([id, count]) => clients.get(id) + ' · ' + count).join('   ')}</Copy>
    </Card>}
    {allowBooking && !client && <Action label="Записать клиента" tone="primary" onPress={() => start()} />}
    {notice && !sheetOpen && <Copy kind="error" testID="trainer-calendar-notice">{notice}</Copy>}
    {sheetOpen && <HomeSheet title={title} busy={busy} close={close}>
      {notice && !form && <Copy kind="error" testID="trainer-calendar-notice">{notice}</Copy>}
      {failed && <Card>
        <Copy kind="muted">{state.message}</Copy>
        <Action label="Повторить" onPress={reload} />
      </Card>}
      {authorized && !view && !failed && <Copy kind="muted">Загружаем календарь…</Copy>}
      {form && <View style={styles.stack}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
          <View style={{ flex: 1, minWidth: 120 }}>
            <Field label="Дата" testID="trainer-event-date" value={form.draft.date} maxLength={10}
              placeholder="ГГГГ-ММ-ДД" invalid={invalidDate} editable={!busy}
              autoCapitalize="none" autoCorrect={false} onChangeText={(date) => setForm({ ...form, draft: { ...form.draft, date } })} />
          </View>
          <View style={{ flex: 1, minWidth: 100 }}>
            <Field label="Время" testID="trainer-event-time" value={form.draft.time} maxLength={8}
              placeholder="ЧЧ:ММ" invalid={invalidTime} editable={!busy}
              autoCapitalize="none" autoCorrect={false} onChangeText={(time) => setForm({ ...form, draft: { ...form.draft, time } })} />
          </View>
        </View>
        {invalidDate && <Copy kind="error">Укажите дату не раньше сегодняшней в формате ГГГГ-ММ-ДД.</Copy>}
        {invalidTime && <Copy kind="error">Укажите время в формате ЧЧ:ММ.</Copy>}
        {view && <>
          <Copy kind="muted">Программа · необязательно</Copy>
          <Action label="Выбрать программу" disabled={busy} selected={choosingProgram}
            adornment={<View style={[styles.row, { justifyContent: 'space-between', width: '100%' }]}>
              <Text style={{ flex: 1, color: c.text }}>{form.draft.programId ? programName ?? 'Текущая программа' : 'Без программы'}</Text>
              <HomeGlyph path={choosingProgram ? 'm5 15 7-7 7 7' : 'm5 9 7 7 7-7'} color={c.muted} />
            </View>} onPress={() => chooseProgram(!choosingProgram)} />
          {choosingProgram && <Card>
            <Action label="Без программы" appearance="list" selected={form.draft.programId === null} onPress={() => setProgram(null)} />
            {view.programs.map(({ id, name }) => <Action key={id} label={name} appearance="list"
              selected={form.draft.programId === id} onPress={() => setProgram(id)} />)}
          </Card>}
        </>}
        {!client && view && <>
          <Copy kind="muted">Клиенты</Copy>
          {!!view.clients.length && <Card>{view.clients.map(({ id, name }) => {
            const active = form.draft.clientIds.includes(id);
            return <Action key={id} label={name || 'Клиент'} appearance="list" testID={`trainer-event-client-${id}`} disabled={busy}
              selected={active} onPress={() => setForm({ ...form, draft: {
                ...form.draft, clientIds: active ? form.draft.clientIds.filter((item) => item !== id) : [...form.draft.clientIds, id],
              } })} />;
          })}</Card>}
          <Copy kind="muted">Если никого не выбрать, запись будет личной.</Copy>
        </>}
        {!authorized && <Copy kind="muted">Подключитесь к сети, чтобы сохранить запись.</Copy>}
        {notice && <Copy kind="error" testID="trainer-calendar-notice">{notice}</Copy>}
        <Action label={form.event ? 'Сохранить изменения' : 'Записать'} tone="primary" busy={busy}
          disabled={!view || invalidDate || invalidTime}
          onPress={() => execute(form.event ? { kind: 'edit', event: form.event, draft: form.draft } : { kind: 'create', draft: form.draft })} />
        <Action label="Отмена" disabled={busy} onPress={() => setForm(undefined)} />
      </View>}
      {event && !form && <Card testID="trainer-calendar-detail">
      <Copy>{dateLabel(event.date)} · {event.time.slice(0, 5)} · {statuses[event.status]}</Copy>
      <Copy>{event.type === 'personal' ? 'Личное событие' : event.clientIds.length
        ? `Клиенты: ${event.clientIds.map((id) => clients.get(id)).join(', ')}` : 'Данные участников недоступны.'}</Copy>
      <Copy>{event.programName ? `Программа: ${event.programName}` : 'Без программы'}</Copy>
      {event.status === 'completed' && event.type === 'personal' && event.sessionId &&
        <Action label="Результаты тренировки" href={{ pathname: historyRoute, params: { sessionId: event.sessionId } }} />}
      {event.status === 'completed' && event.type === 'with_clients' && event.sessionId && event.clientIds.map((id) =>
        <Action key={id} label={`Журнал: ${clients.get(id)}`} href={{ pathname: historyRoute, params: { clientId: id } }} />)}
      {authorized && event.status === 'planned' && !confirm && <View style={styles.row}>
        {event.type === 'personal' && <Action label="Открыть программу тренировки" href={event.programId ? programRoute(event.programId, undefined, booking) : clientProgramsRoute(undefined, booking)} />}
        {event.type === 'with_clients' && event.clientIds.map((id) => <Action key={id}
          label={`Начать за клиента: ${clients.get(id)}`} href={event.programId ? programRoute(event.programId, id, booking) : clientProgramsRoute(id, booking)} />)}
        {booking && event.programId && event.clientIds.filter((id) => view?.clients.some((client) => client.id === id && client.accountId !== null)).map((id) =>
          <Action key={id + ':assign'} label={`Назначить копию: ${clients.get(id)}`} href={assignmentRoute(id, event.programId!, booking)} />)}
      </View>}
      {authorized && event.status === 'planned' && <View style={styles.row}>
        {validEventDate(event.date) && !confirm && (event.type === 'personal' || event.clientIds.length > 0) && <Action label="Перенести" onPress={() => edit(event)} />}
        {confirm ? <>
          <Action label="Подтвердить отмену" tone="danger" onPress={() => execute({ kind: 'cancel', event })} />
          <Action label="Оставить событие" onPress={() => setConfirm(false)} />
        </> : <Action label="Отменить" tone="danger" onPress={() => setConfirm(true)} />}
      </View>}

      <Action label="К тренировкам дня" tone="quiet" onPress={() => { select(undefined); setConfirm(false); }} />
      </Card>}
      {visible && cards && !form && !event && <>
        {!cards.length && <Card><Copy kind="muted">Нет тренировок в этот день.</Copy></Card>}
        {cards.map(({ item, assignment }) => assignment
          ? <Assignment key={item.id} event={item} />
          : <Card key={item.id}>
            <View style={styles.row}>
              <View style={{ flex: 1 }}><Copy kind="heading">{item.time.slice(0, 5)}</Copy></View>
              <Status tone={item.status === 'completed' ? 'success' : item.status === 'cancelled' ? 'warning' :
                item.type === 'with_clients' ? 'trainer' : 'neutral'}>
                {item.status === 'planned' ? item.type === 'personal' ? 'Личная' : 'С клиентами' : statuses[item.status]}
              </Status>
            </View>
            <Copy>{item.programName ?? 'Тренировка'}</Copy>
            {item.clientIds.length > 0 && <Copy kind="muted">{item.clientIds.map((id) => clients.get(id)).filter(Boolean).join(', ')}</Copy>}
            <View style={[styles.row, { gap: space.xs }]}>
              <Action testID={`trainer-event-${item.id}`} label="Детали" tone="quiet" onPress={() => select(item.id)} />
              {authorized && item.status === 'planned' && validEventDate(item.date) &&
                (item.type === 'personal' || item.clientIds.length > 0) && <Action label="Перенести" tone="accent" onPress={() => edit(item)} />}
              {authorized && item.status === 'planned' && <Action label="Отменить" tone="danger"
                onPress={() => { select(item.id); setConfirm(true); }} />}
            </View>
          </Card>)}
        {day && allowBooking && validEventDate(day) && <Action label={client ? 'Добавить тренировку' : 'Записать клиента'}
          onPress={() => start(day)} />}
      </>}
    </HomeSheet>}
  </>;
}

function Assignment({ event }: { event: AccountEvent }) {
  return <Card testID={`client-event-${event.id}`}>
    <View style={styles.row}>
      <View style={{ flex: 1 }}><Copy kind="heading">{event.sessionId ? 'Тренировка' : event.time.slice(0, 5)}</Copy></View>
      <Status tone={event.status === 'completed' ? 'success' : event.status === 'cancelled' ? 'warning' : 'trainer'}>
        {event.status === 'planned' ? 'С тренером' : statuses[event.status]}
      </Status>
    </View>
    <Copy>{event.programName ?? 'Тренировка с тренером'}</Copy>
    <Copy kind="muted">Тренер · {event.ownerName || 'Имя недоступно'}</Copy>
    {event.status === 'planned' && (event.receivedProgramId
      ? <Action label="Открыть назначенную копию" href={receivedProgramRoute(event.receivedProgramId,
        event.canCompleteReceived ? workoutBooking(event.id, event.updatedAt) : undefined)} tone="accent" />
      : <Action label="Полученные программы" href={receivedRoute} tone="accent" />)}
  </Card>;
}
