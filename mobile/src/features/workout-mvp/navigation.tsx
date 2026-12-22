import { usePathname, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { GlassSurface } from './glass';
import { layout, radius, space } from './theme';
import { Action, Brand, Copy, navIcons, usePalette, useWideRail } from './ui';

export type WorkoutHostProps = {
  hidden: boolean;
  disabled: boolean;
  renderFrame(children: ReactNode, nativeTabs?: boolean): ReactNode;
};

const sections = [
  { label: 'Главная', icon: 'home', href: '/workout/home', routes: ['home', 'client-calendar', 'trainer-calendar', 'notifications'] },
  { label: 'Замеры', icon: 'measurements', href: '/workout/measurements', routes: ['measurements'] },
  { label: 'Тренировка', icon: 'programs', href: '/workout/programs', routes: ['programs', 'program', 'active', 'editor', 'exercises', 'exercise', 'exercise-history', 'templates', 'received', 'received-program', 'workout-summary'] },
  { label: 'Аналитика', icon: 'history', href: '/workout/analytics', routes: ['analytics', 'history', 'progress'] },
  { label: 'Настройки', icon: 'account', href: '/workout/account', routes: ['account', 'connections', 'trainer', 'trainer-client'] },
] as const satisfies readonly { label: string; icon: keyof typeof navIcons; href: Href; routes: readonly string[] }[];

const shortcuts = [
  { label: 'Назначения', href: '/workout/client-calendar' }, { label: 'Связи', href: '/workout/connections' },
  { label: 'Полученные', href: '/workout/received' },
] as const;

export function WorkoutShortcuts({ disabled }: { disabled?: boolean }) {
  const path = usePathname();
  const wide = useWideRail();
  const c = usePalette();
  if (wide) return null;
  return <View role="navigation" aria-label="Быстрый доступ" style={[styles.shortcuts, { borderBottomColor: c.divider }]}>
    {shortcuts.map(({ href, label }) => <Action key={href} href={href} label={label} tone="quiet" selected={path === href} disabled={disabled} />)}
  </View>;
}

export function WorkoutNavigation({ disabled, matte }: { disabled?: boolean; matte?: boolean }) {
  const path = usePathname();
  const wide = useWideRail();
  const c = usePalette();
  const route = path.split('/').at(-1) ?? '';
  const home = (sections[0].routes as readonly string[]).includes(route);
  const links = sections.map(({ label, href, icon, routes }) => <Action key={href} icon={icon} label={label} href={href}
    appearance={wide ? 'rail' : 'dock'} disabled={disabled} testID={`nav-${icon}`} selected={(routes as readonly string[]).includes(route)}
    style={!wide && home && styles.homeDockTarget} />);
  const surface = { backgroundColor: c.surface, borderColor: c.divider };
  if (wide) return <View role="navigation" aria-label="Основные разделы" style={[styles.rail, surface]}>
    <ScrollView contentContainerStyle={styles.railContent}>
      <Brand />
      <View style={styles.railLinks}>{links}</View>
      <View style={[styles.railLinks, styles.railShortcuts, { borderColor: c.divider }]}>
        <Copy kind="eyebrow">Быстрый доступ</Copy>
        {shortcuts.map(({ href, label }) => <Action key={href} href={href} label={label} appearance="rail" selected={path === href} disabled={disabled} />)}
      </View>
    </ScrollView>
  </View>;
  return <View role="navigation" aria-label="Основные разделы" style={styles.dock}>
    <GlassSurface matte={matte} style={[styles.dockLinks, home && styles.homeDock]}>{links}</GlassSurface>
  </View>;
}

const styles = StyleSheet.create({
  rail: { width: layout.rail, borderRightWidth: 1 },
  railContent: { padding: space.md, paddingTop: space.lg, gap: space.xl },
  railLinks: { gap: space.xxs },
  railShortcuts: { borderTopWidth: 1, paddingTop: space.lg },
  dock: { width: '100%', maxWidth: 420, alignSelf: 'center', paddingBottom: space.xs },
  dockLinks: { flexDirection: 'row', borderRadius: radius.full, paddingHorizontal: space.xxs, paddingVertical: space.xxs },
  homeDock: { borderRadius: radius.sheet, paddingVertical: 6 },
  homeDockTarget: { paddingHorizontal: 0, paddingVertical: 0 },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xxs, borderBottomWidth: 1, paddingBottom: space.xxs },
});
