import type { Href } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { HomeGlyph } from './home-ui';
import { radius, space, type, usePalette } from './theme';
import { Action, Card, Copy } from './ui';

const icons = {
  program: 'M6 3h12v18H6zM9 7h6m-6 4h6m-6 4h4',
  exercise: 'M3 9v6m3-9v12m3-6h6m0-6v12m3-9v6',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z',
};

export function WorkoutRow({ title, subtitle, href, onPress, kind = 'program', testID, label, disabled }: {
  title: string; subtitle?: string; href?: Href; onPress?(): void; kind?: keyof typeof icons;
  testID?: string; label?: string; disabled?: boolean;
}) {
  const c = usePalette();
  return <Action label={label ?? title} href={href} onPress={onPress} disabled={disabled} testID={testID} appearance="list"
    style={[row.button, { backgroundColor: disabled ? c.disabled : c.surface }]}
    adornment={<View style={row.content}>
      <View style={[row.icon, { backgroundColor: c.accentSoft }]}>
        <HomeGlyph path={icons[kind]} color={c.accentInk} size={19} />
      </View>
      <View style={row.text}>
        <Text style={[type.label, { color: c.text }]}>{title}</Text>
        {!!subtitle && <Text style={[type.muted, { color: c.muted }]}>{subtitle}</Text>}
      </View>
      <HomeGlyph path="m9 5 6 7-6 7" color={c.muted} size={18} />
    </View>} />;
}

export function ProgramsTabs({ selected }: { selected: 'standard' | 'mine' | 'downloaded' }) {
  const c = usePalette();
  return <View role="group" aria-label="Категории программ" style={row.tabs}>
    {([
      ['standard', 'Стандартные', 'Стандартные программы', '/workout/templates'],
      ['mine', 'Мои программы', 'Мои программы', '/workout/programs'],
      ['downloaded', 'Скачанные', 'Скачанные программы', { pathname: '/workout/programs', params: { list: 'downloaded' } }],
    ] as const).map(([id, title, label, href]) => <Action key={id} label={label} href={href} replace selected={id === selected}
      appearance="segment" style={[row.tab, { backgroundColor: selected === id ? c.accentSoft : c.inset }]}
      adornment={<Text style={[type.caption, { textAlign: 'center', color: selected === id ? c.accentInk : c.text }]}>{title}</Text>} />)}
  </View>;
}

export function ProgramHero({ name, days, exercises }: { name: string; days: number; exercises: number }) {
  return <Card style={row.hero}>
    <Copy kind="section">{name}</Copy>
    <Copy kind="muted">{programCounts(days, exercises)}</Copy>
  </Card>;
}

export const programCounts = (days: number, exercises: number) => `${days} дн. · ${exercises} упр.`;

const row = StyleSheet.create({
  button: { minHeight: 64, borderRadius: radius.panel },
  content: { flexDirection: 'row', alignItems: 'center', gap: space.sm, width: '100%' },
  icon: { width: 38, height: 38, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0 },
  tabs: { flexDirection: 'row', gap: space.xxs },
  tab: { flex: 1, minWidth: 0, paddingHorizontal: space.xxs },
  hero: { borderWidth: 0, gap: space.xxs },
});
