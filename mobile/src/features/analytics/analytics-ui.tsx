import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { AnalyticsRange } from '../../domain/workout-journal';
import { dateLabel } from '../../domain/measurements';
import { layout, MeasurementDate } from '../measurements/controls';
import { HomeGlyph } from '../workout-mvp/home-ui';
import { radius, space, type, usePalette } from '../workout-mvp/theme';
import { Action, Card, Copy } from '../workout-mvp/ui';

export const analyticNumber = (n: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(n);
export const premiumAnalytics = { pathname: '/workout/account', params: { section: 'Premium' } } as const;

export function AnalyticsPeriod({ from, to, changeFrom, changeTo }: {
  from: string; to: string; changeFrom(date: string): void; changeTo(date: string): void;
}) {
  return <View style={layout.smallGap}>
    <Copy kind="muted">Период анализа</Copy>
    <View style={layout.line}>
      <MeasurementDate label="С" value={from} onChange={changeFrom} />
      <MeasurementDate label="По" value={to} onChange={changeTo} />
    </View>
    {from > to && <Copy kind="error">Начало периода не может быть позже окончания.</Copy>}
  </View>;
}

export function AnalyticsLimit({ range }: { range: AnalyticsRange }) {
  if (!range.limited) return null;
  return <Card variant="quiet">
    <Copy kind="heading">Доступны последние 30 дней</Copy>
    <Copy kind="muted">{range.from <= range.to ? dateLabel(range.from) + ' — ' + dateLabel(range.to)
      : 'Выберите даты начиная с ' + dateLabel(range.from) + '.'}</Copy>
    <Action label="Аналитика за всю историю" href={premiumAnalytics} tone="accent" />
  </Card>;
}

export function AnalyticsSelector({ label, value, open, disabled }: { label: string; value: string; open(): void; disabled?: boolean }) {
  const c = usePalette();
  return <View style={[layout.fill, layout.smallGap]}>
    <Copy kind="muted">{label}</Copy>
    <Action label={label + ', ' + value} disabled={disabled} onPress={open} style={{ borderColor: c.line, borderWidth: 1 }}
      adornment={<View style={[layout.line, layout.adornment]}>
        <Text style={[type.muted, layout.strong, layout.fill, { color: disabled ? c.onDisabled : c.text }]}>{value}</Text>
        <HomeGlyph path="m6 9 6 6 6-6" color={c.muted} size={16} />
      </View>} />
  </View>;
}

export function AnalyticsToggles({ label, children }: { label: string; children: ReactNode }) {
  return <View style={layout.smallGap}>
    <Copy kind="muted">{label}</Copy>
    <View role="group" aria-label={label} style={styles.toggles}>{children}</View>
  </View>;
}

export function AnalyticsToggle({ label, selected, onPress, stretch }: {
  label: string; selected: boolean; onPress(): void; stretch?: boolean;
}) {
  const c = usePalette();
  return <Action label={label} selected={selected} appearance="segment" onPress={onPress}
    style={[styles.toggle, stretch && styles.stretch,
      { backgroundColor: selected ? c.accentSoft : c.surface, borderColor: selected ? c.accentSoft : c.divider }]}
    adornment={<Text style={[type.caption, layout.strong, { textAlign: 'center', color: selected ? c.accentInk : c.text }]}>{label}</Text>} />;
}

const styles = StyleSheet.create({
  toggles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xxs },
  toggle: { flexGrow: 0, borderWidth: 1, paddingHorizontal: space.sm, borderRadius: radius.control },
  stretch: { flex: 1, minWidth: 0, paddingHorizontal: space.xxs },
});
