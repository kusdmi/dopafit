import type { Href } from 'expo-router';
import { useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AccessCountdown, CodeField } from '../workout-mvp/access-ui';
import { HomeGlyph, HomeSheet } from '../workout-mvp/home-ui';
import { radius, space, type } from '../workout-mvp/theme';
import { Action, Copy, usePalette } from '../workout-mvp/ui';
import { useSettings } from './shared';

const paths = {
  people: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-6-6a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm4-4a4 4 0 0 1 0 8',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 8-3 8-3 10h18c0-2-3-2-3-10m-8 13a2 2 0 0 0 4 0',
  link: 'M10 13a4 4 0 0 0 6 .5l4-4a4 4 0 0 0-5.7-5.7l-2 2m1.7 5.2a4 4 0 0 0-6-.5l-4 4a4 4 0 0 0 5.7 5.7l2-2',
  person: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  moon: 'M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10Z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1m0-14-1 1M6 18l-1 1',
  support: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4m.1 3h.01',
  trash: 'M3 6h18m-2 0-1 14H6L5 6m4 0V3h6v3m-5 4v6m4-6v6',
  phone: 'M7 2h10v20H7zm4 17h2',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  share: 'M12 16V3m-4 4 4-4 4 4M7 10H4v11h16V10h-3',
  gift: 'M3 8h18v4H3zm2 4v9h14v-9M12 8v13m0-13C3 8 7 0 12 8c5-8 9 0 0 0Z',
  layers: 'm12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
};

export type SettingsIcon = keyof typeof paths;
export function SettingsGlyph({ name, color, size = 20 }: { name: SettingsIcon; color: string; size?: number }) {
  return <HomeGlyph path={paths[name]} color={color} size={size} />;
}

export function SettingsGroup({ children }: { children: ReactNode }) {
  const c = usePalette();
  return <View style={[local.group, { backgroundColor: c.surface }]}>{children}</View>;
}

export function SettingsRow({ title, icon, leading, caption, accessory, danger, disabled, href, onPress, divider, testID }: {
  title: string; icon?: SettingsIcon; leading?: ReactNode; caption?: string; accessory?: ReactNode; danger?: boolean;
  disabled?: boolean; href?: Href; onPress?: () => void; divider?: boolean; testID?: string;
}) {
  const c = usePalette();
  return <View style={divider && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider }}>
    <Action appearance="list" label={title} href={href} onPress={onPress} disabled={disabled} testID={testID}
      style={local.action} adornment={<View style={local.row}>
        {leading ?? (icon && <SettingsGlyph name={icon} color={danger ? c.danger : c.muted} />)}
        <View style={local.body}>
          <Text style={[type.label, { color: disabled ? c.onDisabled : danger ? c.danger : c.text }]}>{title}</Text>
          {caption && <Text style={[type.caption, { color: c.muted }]}>{caption}</Text>}
        </View>
        {accessory}
        <HomeGlyph path="m9 6 6 6-6 6" color={c.muted} size={18} />
      </View>} />
  </View>;
}

export function SettingsChoice({ title, caption, icon, selected, disabled, onPress }: {
  title: string; caption: string; icon?: SettingsIcon; selected: boolean; disabled?: boolean; onPress(): void;
}) {
  const c = usePalette();
  return <Action label={title} selected={selected} disabled={disabled} onPress={onPress}
    style={[local.choice, { backgroundColor: c.surface, borderColor: selected ? c.accentInk : c.divider }]}
    adornment={<View style={local.row}>
      {icon && <SettingsGlyph name={icon} color={c.accentInk} />}
      <View style={local.body}>
        <Text style={[type.label, { color: disabled && !selected ? c.onDisabled : c.text }]}>{title}</Text>
        <Text style={[type.caption, { color: c.muted }]}>{caption}</Text>
      </View>
      <View style={[local.radio, { borderColor: selected ? c.accentInk : c.line }]}>
        {selected && <View style={[local.dot, { backgroundColor: c.accentInk }]} />}
      </View>
    </View>} />;
}

export function SettingsCodeSheet({ title, hint, inputLabel, testID, value, onChange, submitLabel, submit, resend,
  resendLabel = 'Запросить новый код', expired, wait, close, danger }: {
  title: string; hint: string; inputLabel: string; testID?: string; value: string; onChange(value: string): void;
  submitLabel: string; submit(): void; resend(): void; resendLabel?: string; expired: boolean; wait: number; close(): void; danger?: boolean;
}) {
  const { busy, error, showErrorInSheet, clearFeedback } = useSettings();
  useLayoutEffect(() => {
    showErrorInSheet(true);
    return () => showErrorInSheet(false);
  }, [showErrorInSheet]);
  return <HomeSheet title={title} busy={busy} close={() => { clearFeedback(); close(); }}>
    <Copy kind="muted">{hint}</Copy>
    <CodeField value={value} onChange={onChange} editable={!busy && !expired} error={!!error || expired}
      testID={testID} label={inputLabel} />
    {error && <Copy kind="error">{error}</Copy>}
    {expired && !error && <Copy kind="error">Срок действия кода истёк.</Copy>}
    <Action label={submitLabel} tone={danger ? 'danger' : 'primary'} busy={busy}
      disabled={expired || !/^\d{4,6}$/.test(value)} onPress={submit} />
    {wait > 0 && <AccessCountdown seconds={wait} />}
    <Action label={wait ? `Новый код через ${wait} с` : resendLabel} disabled={busy || !!wait} onPress={resend} />
  </HomeSheet>;
}

const local = StyleSheet.create({
  group: { borderRadius: radius.panel, paddingHorizontal: space.xxs },
  action: { paddingHorizontal: space.xs, paddingVertical: space.xs },
  row: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: space.xs },
  body: { minWidth: 0, flex: 1, gap: space.xxs },
  choice: { alignItems: 'stretch', minHeight: 58, borderWidth: 1 },
  radio: { width: 23, height: 23, borderRadius: radius.full, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 9, height: 9, borderRadius: radius.full },
});
