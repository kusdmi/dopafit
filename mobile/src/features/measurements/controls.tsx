import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { dateLabel, isMeasurementDate, localDate } from '../../domain/measurements';
import { inCalendar, monthOf } from '../../domain/trainer-workspace';
import { CalendarMonth } from '../workout-mvp/calendar-ui';
import { HomeGlyph, HomeSheet } from '../workout-mvp/home-ui';
import { control, radius, space, type, usePalette } from '../workout-mvp/theme';
import { Action, Copy, Field } from '../workout-mvp/ui';

const calendar = 'M5 5h14v15H5zM8 3v4m8-4v4M5 10h14m-10 4h1m4 0h1m-6 3h1m4 0h1';
const longDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

export function ScopeTabs({ label, options, disabled, joined }: {
  label: string; options: { label: string; selected: boolean; action: () => void }[]; disabled?: boolean; joined?: boolean;
}) {
  const c = usePalette();
  return <View style={[layout.line, joined && [layout.joined, { backgroundColor: c.surface, borderColor: c.divider }]]}
    role="group" aria-label={label}>{options.map((option) =>
    <Action key={option.label} label={option.label} selected={option.selected} disabled={disabled} onPress={option.action} appearance="segment"
      style={[layout.tab, { backgroundColor: option.selected ? c.accentSoft : c.surface,
        borderColor: joined ? 'transparent' : option.selected ? c.accentInk : c.surface }]}
      adornment={<Text style={[type.muted, layout.strong, { color: disabled ? c.onDisabled : option.selected ? c.accentInk : c.muted }]}>{option.label}</Text>} />
  )}</View>;
}

export function Disclosure({ label, icon, open, onPress, children }: {
  label: string; icon: string; open: boolean; onPress(): void; children: ReactNode;
}) {
  const c = usePalette();
  return <>
    <Action label={label} expanded={open} onPress={onPress} style={{ backgroundColor: c.surface, borderWidth: 1 }}
      adornment={<View style={[layout.line, layout.adornment]}>
        <HomeGlyph path={icon} color={open ? c.graphic : c.muted} size={19} />
        <Text style={[type.muted, layout.strong, layout.fill, { color: c.text }]}>{label}</Text>
        <HomeGlyph path={open ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} color={c.muted} size={18} />
      </View>} />
    {open && children}
  </>;
}

export function MeasurementDate({ label, value, onChange, testID, long, disabled }: {
  label: string; value: string; onChange(value: string): void; testID?: string; long?: boolean; disabled?: boolean;
}) {
  const c = usePalette();
  const [period, setPeriod] = useState<ReturnType<typeof monthOf>>();
  const [manual, setManual] = useState('');
  const [error, setError] = useState<string>();
  const title = isMeasurementDate(value)
    ? long ? longDate.format(new Date(value + 'T12:00:00')).replace(/\s*г\.$/, '') : dateLabel(value)
    : 'Выбрать дату';
  function select(date: string) {
    if (!isMeasurementDate(date)) { setError('Укажите существующую дату в формате ГГГГ-ММ-ДД.'); return; }
    if (date > localDate()) { setError('Дата замера не может быть в будущем.'); return; }
    onChange(date);
    setPeriod(undefined);
  }
  return <View style={[layout.fill, layout.smallGap]}>
    <Text style={[type.caption, layout.strong, { color: c.text }]}>{label}</Text>
    <Action label={label + ', ' + title} disabled={disabled} onPress={() => {
      const current = isMeasurementDate(value) ? monthOf(value) : monthOf(localDate());
      setPeriod(inCalendar(current) ? current : monthOf(localDate()));
      setManual(value); setError(undefined);
    }} style={[!long && layout.shortDateButton, { backgroundColor: c.bg, borderColor: c.line, borderWidth: 1 }]}
      adornment={<View style={[layout.line, layout.adornment, !long && layout.smallGap]}>
        <Text numberOfLines={long ? 2 : 1} adjustsFontSizeToFit minimumFontScale={0.8}
          style={[long ? type.label : type.muted, layout.strong, layout.fill, { color: c.text }]}>{title}</Text>
        <HomeGlyph path={calendar} color={c.muted} size={long ? 19 : 16} />
      </View>} />
    {period && <HomeSheet title={label} close={() => setPeriod(undefined)} busy={false}>
      <CalendarMonth period={period} selected={value} latest={localDate()} selectMonth={setPeriod} selectDay={select}
        trainer={false} busy={false} loading={false} />
      <Field label="Дата (ГГГГ-ММ-ДД)" testID={testID} value={manual} maxLength={10} autoCorrect={false} autoCapitalize="none"
        invalid={!!error} onChangeText={(date) => { setManual(date); setError(undefined); }} onSubmitEditing={() => select(manual)} />
      {error && <Copy kind="error">{error}</Copy>}
      <Action label="Выбрать дату" tone="primary" onPress={() => select(manual)} />
    </HomeSheet>}
  </View>;
}

export function MetricField({ label, unit, value, onChange, testID, disabled }: {
  label: string; unit: string; value: string; onChange(value: string): void; testID?: string; disabled?: boolean;
}) {
  const c = usePalette();
  return <View style={[layout.fill, layout.smallGap]}>
    <Text style={[type.caption, layout.strong, { color: c.text }]}>{label}</Text>
    <Field label={unit ? label + ', ' + unit : label} hideLabel value={value} testID={testID} placeholder="—"
      editable={!disabled} maxLength={32} keyboardType="decimal-pad" onChangeText={onChange}
      style={[layout.metricField, { backgroundColor: disabled ? c.disabled : c.bg, paddingRight: unit ? space.xl : space.xs }]}
      trailing={unit ? <Text accessible={false} pointerEvents="none" style={[type.caption, { color: c.muted, marginRight: space.xs }]}>{unit}</Text> : undefined} />
  </View>;
}

export const layout = StyleSheet.create({
  stack: { gap: space.sm },
  smallGap: { gap: space.xxs },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  adornment: { width: '100%' },
  fill: { flex: 1, minWidth: 0 },
  strong: { fontFamily: 'Manrope700' },
  tab: { flex: 1, minWidth: 0, borderRadius: radius.control, borderWidth: 1 },
  joined: { borderWidth: 1, borderRadius: radius.panel, gap: 2, padding: 2 },
  shortDateButton: { paddingHorizontal: space.xs },
  metricField: { ...type.label, paddingLeft: space.xs, minHeight: control.touch },
  compactCard: { gap: space.xs, padding: space.sm },
});
