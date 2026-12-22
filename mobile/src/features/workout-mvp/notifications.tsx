import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { HomeNotice } from '../../data/home-dashboard';
import { HomeGlyph, HomeHeader } from './home-ui';
import { connectionsRoute, useWorkout } from './runtime';
import { radius, space, type, usePalette } from './theme';
import { Action, Card, Copy } from './ui';

const calendar = 'M8 3v4m8-4v4M4 6h16v15H4zM4 10h16';
const people = 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8m13 10v-2a4 4 0 0 0-3-4m-2-12a4 4 0 0 1 0 8';
const bell = 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4';
const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });

function stamp(value: string) {
  const received = new Date(value);
  if (Number.isNaN(received.getTime())) return '';
  const today = new Date();
  if (received.toDateString() === today.toDateString()) return time.format(received);
  today.setDate(today.getDate() - 1);
  return received.toDateString() === today.toDateString() ? 'Вчера' : date.format(received);
}

export function NotificationsScreen() {
  const { homeDashboard, online, authorized } = useWorkout();
  const router = useRouter();
  const c = usePalette();
  const [feed, setFeed] = useState(() => homeDashboard.cachedFeed());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const lock = useRef(false);
  const canRead = online && authorized;
  const visible = !online || authorized ? feed : undefined;

  const refresh = useCallback(async (offset = 0) => {
    if (!canRead || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      const result = await homeDashboard.notifications(offset);
      if (homeDashboard.access.isCurrent()) setFeed(result);
    } catch { if (homeDashboard.access.isCurrent()) setError(true); }
    finally { lock.current = false; setBusy(false); }
  }, [canRead, homeDashboard]);

  useFocusEffect(useCallback(() => {
    setFeed(homeDashboard.cachedFeed());
    void refresh();
  }, [homeDashboard, refresh]));

  async function read(id?: string) {
    if (lock.current || (online && !authorized)) return;
    lock.current = true;
    setBusy(true);
    setError(false);
    try {
      await homeDashboard.markRead(id, online);
      if (homeDashboard.access.isCurrent()) setFeed(homeDashboard.cachedFeed());
    } catch { if (homeDashboard.access.isCurrent()) setError(true); }
    finally { lock.current = false; setBusy(false); }
  }

  return <>
    <HomeHeader title="Уведомления" />
    {!online && <Card variant="quiet"><Copy kind="muted">{visible
      ? 'Офлайн. Отметки о прочтении отправятся после подключения.'
      : 'Офлайн. Чтобы загрузить уведомления, подключитесь к сети.'}</Copy></Card>}
    {online && !authorized && <Card><Copy kind="muted">Для просмотра уведомлений подтвердите вход.</Copy></Card>}
    {error && canRead && <Card>
      <Copy kind="heading">{visible ? 'Не удалось обновить уведомления' : 'Не удалось загрузить уведомления'}</Copy>
      <Action label="Повторить" tone="accent" onPress={() => void refresh()} />
    </Card>}
    {error && !online && <Copy kind="error">Не удалось сохранить отметку о прочтении. Попробуйте ещё раз.</Copy>}
    {canRead && !visible && !error && <View accessibilityLabel="Загружаем уведомления" accessibilityState={{ busy: true }}>
      {[1, 2, 3, 4].map((row) => <Card key={row} style={{ marginBottom: space.sm, borderWidth: 0 }}>
        <View style={[styles.placeholder, { backgroundColor: c.inset, width: '55%' }]} />
        <View style={[styles.placeholder, { backgroundColor: c.inset, width: '80%' }]} />
      </Card>)}
    </View>}
    {visible?.items.length === 0 && <Card style={styles.plain}>
      <Copy kind="heading">Нет новых уведомлений</Copy>
      <Copy kind="muted">Новые сообщения о тренировках и приглашениях появятся здесь.</Copy>
    </Card>}
    {!!visible && visible.unread > 0 && (online || visible.items.some((item) => !item.is_read)) &&
      <Action label={!online && visible.nextOffset < visible.total ? 'Отметить загруженные прочитанными' : 'Отметить все прочитанными'}
        tone="accent" appearance="list" disabled={busy} onPress={() => void read()} />}
    {visible?.items.map((item) => <Notice key={item.id} item={item} busy={busy} read={() => void read(item.id)}
      open={online && item.type === 'link_request' ? () => {
        if (!item.is_read) void read(item.id);
        router.push({ pathname: connectionsRoute, params: { tab: 'requests', ...(item.requestId && { requestId: item.requestId }) } });
      } : undefined} />)}
    {!!visible?.pending && <Copy kind="muted">Ожидает синхронизации</Copy>}
    {!!visible?.pending && canRead && !error && <Action label="Повторить синхронизацию" tone="accent" appearance="list"
      disabled={busy} onPress={() => void refresh()} />}
    {canRead && visible && visible.nextOffset < visible.total && <Action label="Показать ещё" disabled={busy}
      onPress={() => void refresh(visible.nextOffset)} />}
  </>;
}

function Notice({ item, read, open, busy }: { item: HomeNotice; read(): void; open?(): void; busy: boolean }) {
  const c = usePalette();
  const invitation = item.type === 'link_request';
  return <Card style={item.is_read ? styles.plain : undefined} testID={`notification-item-${item.id}`}>
    <View style={styles.header}>
      <View style={[styles.icon, { backgroundColor: invitation ? c.trainerSoft : c.accentSoft }]}>
        <HomeGlyph path={invitation ? people : item.type === 'workout_reminder' ? calendar : bell}
          color={invitation ? c.trainer : c.accentInk} />
      </View>
      <View style={styles.caption}>
        <Text style={[type.label, { color: c.text }]}>{item.title}</Text>
        <Text style={[type.caption, { color: c.muted }]}>{stamp(item.created_at)}</Text>
      </View>
      {!item.is_read && <View accessible accessibilityLabel="Непрочитано" style={[styles.dot, { backgroundColor: c.accentInk }]} />}
    </View>
    <Copy kind="muted">{item.body}</Copy>
    {open && <Action label="Посмотреть приглашение" tone="accent" appearance="list" onPress={open} />}
    {!item.is_read && !open && <Action label="Отметить прочитанным" tone="accent" appearance="list" disabled={busy} onPress={read} />}
  </Card>;
}

const styles = StyleSheet.create({
  plain: { borderWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  caption: { flex: 1, minWidth: 0 },
  icon: { width: 38, height: 38, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: radius.full },
  placeholder: { height: 14, borderRadius: radius.chip },
});
