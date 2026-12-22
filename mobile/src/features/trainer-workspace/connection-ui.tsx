import type { Href } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { HomeGlyph, HomeSheet } from '../workout-mvp/home-ui';
import { radius, space, type, usePalette } from '../workout-mvp/theme';
import { Action, Card, Copy, Status } from '../workout-mvp/ui';

export const connectionLayout = StyleSheet.create({
  group: { gap: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  fill: { flex: 1, minWidth: 0 },
  plain: { borderWidth: 0, padding: space.sm, gap: space.xs },
  tallField: { minHeight: 68 },
});

export function ConnectionTabs({ label, tabs }: { label: string; tabs: readonly {
  label: string; selected: boolean; href?: Href; onPress?: () => void;
}[] }) {
  const c = usePalette();
  return <View role="group" aria-label={label} style={[local.tabs, { backgroundColor: c.surface, borderColor: c.divider }]}>
    {tabs.map((tab) => <Action key={tab.label} {...tab} appearance="segment" tone="quiet" style={connectionLayout.fill}
      adornment={<Text style={[type.muted, { fontFamily: type.label.fontFamily, textAlign: 'center',
        color: tab.selected ? c.accentInk : c.muted }]}>{tab.label}</Text>} />)}
  </View>;
}

export function ProfileIdentity({ name, caption, status, muted, chevron }: {
  name: string; caption: string; status?: string; muted?: boolean; chevron?: boolean;
}) {
  const c = usePalette();
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('').toLocaleUpperCase('ru');
  return <View style={connectionLayout.row}>
    <View style={[local.avatar, { backgroundColor: muted ? c.inset : c.accentSoft }]}>
      <Text style={[type.caption, { color: muted ? c.text : c.accentInk }]}>{initials}</Text>
    </View>
    <View style={connectionLayout.fill}>
      <Text style={[type.label, { color: c.text }]}>{name}</Text>
      <Text style={[type.caption, { color: c.muted }]}>{caption}</Text>
    </View>
    {status && <Status tone={muted ? 'neutral' : 'success'}>{status}</Status>}
    {chevron && <HomeGlyph path="m9 6 6 6-6 6" color={c.muted} size={16} />}
  </View>;
}

export function ConnectionLine({ icon, children, warning }: { icon: string; children: ReactNode; warning?: boolean }) {
  const c = usePalette();
  const color = warning ? c.warning : c.muted;
  return <View style={connectionLayout.row}>
    <HomeGlyph path={icon} color={color} size={16} />
    <Text style={[connectionLayout.fill, type.muted, { color }]}>{children}</Text>
  </View>;
}

export const connectionIcons = {
  phone: 'M6 3h4l2 5-3 2a14 14 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 4 5a2 2 0 0 1 2-2Z',
  calendar: 'M8 3v4m8-4v4M4 6h16v15H4zM4 10h16',
  warning: 'M12 3 2 20h20L12 3Zm0 6v5m0 3h.01',
  ruler: 'm3 15 12-12 6 6L9 21l-6-6Zm5-5 2 2m1-5 2 2m1-5 2 2',
};

export function ConnectionConfirm({ title, description, label, close, confirm, busy, danger = true }: {
  title: string; description: string; label: string; close(): void; confirm(): void; busy: boolean; danger?: boolean;
}) {
  return <HomeSheet title={title} close={close} busy={busy}>
    <Copy kind="muted">{description}</Copy>
    <Action label={label} tone={danger ? 'danger' : 'primary'} busy={busy} onPress={confirm} />
    <Action label="Отмена" disabled={busy} onPress={close} />
  </HomeSheet>;
}

export function ConnectionState({ title, description, retry }: { title: string; description: string; retry?: () => void }) {
  return <Card style={connectionLayout.plain}>
    <Copy kind="heading">{title}</Copy>
    <Copy kind="muted">{description}</Copy>
    {retry && <Action label="Повторить" onPress={retry} />}
  </Card>;
}

export function ClientLimit({ description }: { description: string }) {
  return <Card style={connectionLayout.plain}>
    <Copy kind="heading">Достигнут лимит клиентов</Copy>
    <Copy kind="muted">{description}</Copy>
    <Action label="Посмотреть Premium" href={{ pathname: '/workout/account', params: { section: 'Premium' } }} tone="primary" />
  </Card>;
}

const local = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: space.xxs, borderRadius: radius.panel, borderWidth: 1, padding: space.xxs },
  avatar: { width: 42, height: 42, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
});
