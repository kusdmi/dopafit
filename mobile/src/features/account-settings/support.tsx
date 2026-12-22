import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Ticket, TicketDetail } from '../../data/account-settings';
import { HomeGlyph, HomeHeader } from '../workout-mvp/home-ui';
import { radius, space, type } from '../workout-mvp/theme';
import { Action, Card, Copy, Field, Status, usePalette, useScrollToTop } from '../workout-mvp/ui';
import { ServerRead, useSettings } from './shared';
import { SettingsGroup, SettingsRow } from './settings-ui';

const statuses = {
  open: { title: 'Открыт', tone: 'warning' },
  answered: { title: 'Отвечено', tone: 'success' },
  closed: { title: 'Закрыт', tone: 'neutral' },
} as const;
const ticketDate = (date: string, time?: boolean) => {
  const value = new Date(date);
  if (!Number.isFinite(value.getTime())) return undefined;
  return value.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(time ? { hour: '2-digit', minute: '2-digit' } : { year: 'numeric' }) });
};
type SupportPage = 'new' | 'list' | 'thread';

export function SupportScreen() {
  const { busy, run, authorized, clearFeedback, error } = useSettings();
  const router = useRouter();
  const c = usePalette();
  const scrollToTop = useScrollToTop();
  const [page, setPage] = useState<SupportPage>('new');
  const [selected, setSelected] = useState<string>();
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [reply, setReply] = useState('');
  const [success, setSuccess] = useState(false);
  const [uncertainCreate, setUncertainCreate] = useState(false);
  const [pendingReply, setPendingReply] = useState<{ body: string; previousIds: string[] }>();
  const valid = !!subject.trim() && !!message.trim();
  function open(next: SupportPage, id?: string) {
    clearFeedback();
    setPage(next);
    if (id && id !== selected) {
      setSelected(id); setReply(''); setPendingReply(undefined);
    }
    scrollToTop();
  }
  async function send() {
    if (!authorized || !valid || uncertainCreate) return;
    const outcome = await run({ kind: 'createTicket', subject: subject.trim(), message: message.trim() });
    if (outcome.kind === 'saved') {
      setSuccess(true); setSubject(''); setMessage(''); scrollToTop();
    } else if (outcome.kind === 'uncertain') setUncertainCreate(true);
  }
  async function sendReply(ticket: TicketDetail) {
    if (!authorized || ticket.status === 'closed' || !reply.trim() || pendingReply) return;
    const body = reply.trim();
    const previousIds = ticket.replies.map(({ id }) => id);
    const outcome = await run({ kind: 'reply', ticketId: ticket.id, body, previousReplyIds: previousIds });
    if (outcome.kind === 'saved') setReply('');
    if (outcome.kind === 'uncertain') setPendingReply({ body, previousIds });
  }
  const header = page === 'list' ? 'Мои обращения' : page === 'thread' ? 'Обращение' : 'Техподдержка';
  return <>
    <HomeHeader title={header} onBack={() => {
      if (busy) return;
      if (page === 'new') router.replace('/workout/account');
      else open(page === 'thread' ? 'list' : 'new');
    }} />
    {error && <Copy kind="error">{error}</Copy>}
    {!authorized && <Card><Copy kind="muted">Обращения и переписка доступны онлайн. Текст в открытой форме сохранится до ухода с экрана.</Copy></Card>}
    {page === 'new' && (success && authorized ? <Card>
      <HomeGlyph path="m5 12 4 4L19 6" color={c.success} />
      <Copy kind="section">Спасибо за обращение</Copy>
      <Copy kind="muted">Ответ появится в разделе «Мои обращения».</Copy>
      <Action label="Мои обращения" onPress={() => open('list')} />
    </Card> : <>
      <Copy kind="section">Новое обращение</Copy>
      <Field label="Тема обращения" testID="support-subject" value={subject} onChangeText={setSubject} maxLength={255} editable={!busy} />
      <Field label="Сообщение" testID="support-message" value={message} onChangeText={setMessage} maxLength={5000} editable={!busy}
        multiline style={local.messageField} />
      <Copy kind="muted">{message.length} / 5000</Copy>
      <Copy kind="muted">Не указывайте пароли, коды входа и платёжные данные.</Copy>
      {uncertainCreate && <Status tone="warning">Проверьте «Мои обращения» перед повторной отправкой.</Status>}
      <Action label="Отправить обращение" displayLabel="Отправить" tone="primary" busy={busy} disabled={!authorized || !valid || uncertainCreate}
        onPress={() => void send()} />
      <Action label="Мои обращения" disabled={busy || !authorized} onPress={() => open('list')} />
    </>)}
    {authorized && page === 'list' && <ServerRead name="tickets">{(tickets) => <>
      {tickets.length ? tickets.map((ticket) => <SettingsGroup key={ticket.id}>
        <SettingsRow title={ticket.subject} caption={ticketDate(ticket.created_at)} onPress={() => open('thread', ticket.id)}
          accessory={<TicketStatus status={ticket.status} />} />
      </SettingsGroup>) : <Card><Copy kind="heading">Обращений пока нет</Copy><Copy kind="muted">Напишите нам, если нужна помощь.</Copy></Card>}
      <Action label="Новое обращение" disabled={busy} onPress={() => { setSuccess(false); open('new'); }} />
      {uncertainCreate && <Action label="Обращения нет — продолжить черновик" disabled={busy} onPress={() => {
        setUncertainCreate(false); open('new');
      }} />}
    </>}</ServerRead>}
    {authorized && page === 'thread' && selected && <ServerRead name="ticket" id={selected}>{(ticket) => {
      const confirmed = pendingReply && ticket.replies.some((item) => item.author === 'user'
        && item.body === pendingReply.body && !pendingReply.previousIds.includes(item.id));
      return <>
        <View style={local.header}><View style={local.grow}><Copy kind="section">{ticket.subject}</Copy></View><TicketStatus status={ticket.status} /></View>
        <Bubble fromUser body={ticket.message} date={ticket.created_at} />
        {ticket.replies.map((item) => <Bubble key={item.id} fromUser={item.author === 'user'} body={item.body} date={item.created_at} />)}
        {ticket.status === 'closed' ? <Card><Copy kind="muted">Переписка доступна для просмотра.</Copy></Card> : <>
          {pendingReply && (confirmed
            ? <Status tone="success" announce>Ответ появился в переписке.</Status>
            : <Status tone="warning" announce>Ответ пока не виден в переписке.</Status>)}
          <Field label="Ваш ответ" testID="support-reply" value={confirmed ? '' : reply} onChangeText={(text) => {
            if (confirmed) { setPendingReply(undefined); clearFeedback(); }
            setReply(text);
          }} maxLength={5000} editable={!busy && (!pendingReply || !!confirmed)} multiline />
          {pendingReply && !confirmed && <Action label="Подготовить повторную отправку" disabled={busy} onPress={() => {
            setPendingReply(undefined); clearFeedback();
          }} />}
          <Action label="Отправить ответ" displayLabel="Отправить" tone="primary" busy={busy}
            disabled={!reply.trim() || !!pendingReply} onPress={() => void sendReply(ticket)} />
        </>}
      </>;
    }}</ServerRead>}
  </>;
}

function TicketStatus({ status }: { status: Ticket['status'] }) {
  const { title, tone } = statuses[status];
  return <Status tone={tone}>{title}</Status>;
}

function Bubble({ fromUser, body, date }: { fromUser: boolean; body: string; date: string }) {
  const c = usePalette();
  const stamp = ticketDate(date, true);
  return <View style={[local.bubble, { alignSelf: fromUser ? 'flex-end' : 'flex-start', backgroundColor: fromUser ? c.accentSoft : c.surface }]}>
    <Text style={[type.caption, { color: fromUser ? c.accentInk : c.muted }]}>{fromUser ? 'Вы' : 'Техподдержка'}</Text>
    <Copy selectable>{body}</Copy>
    {stamp && <Text style={[type.caption, { color: c.muted }]}>{stamp}</Text>}
  </View>;
}

const local = StyleSheet.create({
  messageField: { minHeight: 125 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  grow: { flex: 1, minWidth: 0 },
  bubble: { maxWidth: '90%', borderRadius: radius.panel, gap: space.xxs, padding: space.sm },
});
