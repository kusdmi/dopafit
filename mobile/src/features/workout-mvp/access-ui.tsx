import { useState, type ComponentProps, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { control, layout, radius, space, type, usePalette } from './theme';
import { Copy, Field } from './ui';

const icons = {
  back: 'M19 12H5m7-7-7 7 7 7',
  eye: 'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Zm13 0a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  hidden: 'm3 3 18 18M10.6 6.1c.5-.1.9-.1 1.4-.1 6.4 0 10 6 10 6a17 17 0 0 1-3 3.2M6 7.8A16 16 0 0 0 2 12s3.6 6 10 6c1.4 0 2.7-.3 3.8-.8',
};

function IconButton({ icon, label, press }: { icon: keyof typeof icons; label: string; press(): void }) {
  const c = usePalette();
  const [focus, setFocus] = useState(false);
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press}
    onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
    style={({ pressed }) => [styles.icon, { borderColor: focus ? c.focus : 'transparent', backgroundColor: pressed ? c.accentSoft : 'transparent' }]}>
    <Svg viewBox="0 0 24 24" width={20} height={20} aria-hidden>
      <Path d={icons[icon]} fill="none" stroke={icon === 'back' ? c.text : c.muted} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  </Pressable>;
}

export function AccessForm({ title, hint, step, back, children, testID }: {
  title: string; hint?: string; step?: 1 | 2 | 3; back?(): void; children: ReactNode; testID?: string;
}) {
  const c = usePalette();
  return <View testID={testID} style={styles.form}>
    <View style={styles.top}>{back && <IconButton icon="back" label="Назад" press={back} />}</View>
    {step && <View accessible accessibilityLabel={'Шаг ' + step + ' из 3'} style={styles.progress}>
      {[1, 2, 3].map((item) => <View key={item} style={[styles.segment, { backgroundColor: item <= step ? c.accent : c.divider }]} />)}
    </View>}
    <View style={styles.heading}>
      <Copy kind="title">{title}</Copy>
      {!!hint && <Copy kind="muted">{hint}</Copy>}
    </View>
    <View style={styles.fields}>{children}</View>
  </View>;
}

export function PasswordField(props: ComponentProps<typeof Field>) {
  const [show, setShow] = useState(false);
  return <Field placeholder="Введите пароль" {...props} secureTextEntry={!show}
    trailing={<IconButton icon={show ? 'hidden' : 'eye'} label={(show ? 'Скрыть ' : 'Показать ') + props.label.toLowerCase()}
      press={() => setShow((visible) => !visible)} />} />;
}

export function CodeField({ value, onChange, editable = true, error, testID, label = 'Код', onSubmit }: {
  value: string; onChange(value: string): void; editable?: boolean; error?: boolean; testID?: string; label?: string; onSubmit?(value: string): void;
}) {
  const c = usePalette();
  const [focus, setFocus] = useState(false);
  return <View style={styles.code}>
    <View pointerEvents="none" accessible={false} aria-hidden style={styles.digits}>
      {Array.from({ length: 6 }, (_, index) => {
        const active = focus && index === Math.min(value.length, 5);
        return <View key={index} style={[styles.digit, {
          backgroundColor: c.surface, borderColor: active ? c.focus : error ? c.danger : c.line, borderWidth: active ? control.focusRing : 1,
        }]}>
          {value[index] ? <Text style={[type.section, { color: c.text }]}>{value[index]}</Text>
            : active && <View style={[styles.caret, { backgroundColor: c.accentInk }]} />}
        </View>;
      })}
    </View>
    <TextInput accessibilityLabel={label} testID={testID} value={value} editable={editable} caretHidden
      accessibilityState={{ disabled: !editable }} keyboardType="number-pad" autoComplete="one-time-code"
      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} onSubmitEditing={() => { if (value.length === 6) onSubmit?.(value); }}
      onChangeText={(input) => {
        const digits = input.replace(/[^0-9]/g, '').slice(0, 6);
        onChange(digits);
        if (digits.length === 6 && value !== digits) onSubmit?.(digits);
      }}
      underlineColorAndroid="transparent" selectionColor="transparent" style={styles.codeInput} />
  </View>;
}

export function AccessCountdown({ seconds }: { seconds: number }) {
  const minutes = String(Math.floor(seconds / 60)).padStart(2, '0');
  const remainder = String(seconds % 60).padStart(2, '0');
  return <Copy kind="muted">{'Повторная отправка через ' + minutes + ':' + remainder}</Copy>;
}

export function AccessChoices<T extends string>({ label, options, value, onChange, disabled }: {
  label: string; options: readonly { value: T; label: string; trainer?: boolean }[];
  value: T | null; onChange(value: T): void; disabled?: boolean;
}) {
  const c = usePalette();
  const [focused, setFocused] = useState<T>();
  return <View style={styles.heading}>
    <Copy kind="muted">{label}</Copy>
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.digits}>
      {options.map((option) => {
        const selected = option.value === value;
        const ink = option.trainer ? c.trainer : c.accentInk;
        return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }}
          disabled={disabled} onPress={() => onChange(option.value)} onFocus={() => setFocused(option.value)} onBlur={() => setFocused(undefined)}
          style={({ pressed }) => [styles.choice, { borderColor: focused === option.value ? c.focus : selected ? ink : c.line,
            backgroundColor: selected ? option.trainer ? c.trainerSoft : c.accentSoft : c.surface, opacity: pressed ? 0.75 : 1 }]}>
          <Text style={[type.label, { color: selected ? ink : c.muted }]}>{option.label}</Text>
          {selected && <Svg viewBox="0 0 24 24" width={18} height={18} aria-hidden>
            <Path d="m4 12 5 5L20 6" fill="none" stroke={c.accentInk} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>}
        </Pressable>;
      })}
    </View>
  </View>;
}

export function AccessNotice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  const c = usePalette();
  return <View style={[styles.notice, { backgroundColor: error ? c.dangerSoft : c.warningSoft }]}>
    <Text accessibilityRole={error ? 'alert' : undefined} accessibilityLiveRegion="polite"
      style={[type.muted, { color: error ? c.danger : c.warning }]}>{children}</Text>
  </View>;
}

export function AccessSheet({ title, close, children }: { title: string; close(): void; children: ReactNode }) {
  const c = usePalette();
  return <Modal transparent visible onRequestClose={close} animationType="none">
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetRoot}>
      <SafeAreaView style={[styles.sheetRoot, { backgroundColor: c.scrim }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetLayout}>
          <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: c.inset, borderColor: c.divider }]}>
            <View aria-hidden style={[styles.handle, { backgroundColor: c.line }]} />
            <Copy kind="section">{title}</Copy>
            {children}
          </View>
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  form: { gap: space.md },
  top: { minHeight: control.touch, marginBottom: space.xs },
  icon: { width: control.touch, height: control.touch, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.control, borderWidth: control.focusRing },
  heading: { gap: space.xs, marginBottom: space.xxs },
  fields: { gap: space.md },
  progress: { flexDirection: 'row', gap: space.xs, marginTop: -space.xs, marginBottom: space.xxs },
  segment: { flex: 1, height: 3, borderRadius: radius.full },
  code: { minHeight: control.primary },
  digits: { flexDirection: 'row', gap: space.xs },
  digit: { flex: 1, minWidth: 0, minHeight: control.primary, justifyContent: 'center', alignItems: 'center', borderRadius: radius.control },
  choice: { flex: 1, minWidth: 0, minHeight: control.touch, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: space.sm, borderRadius: radius.control, borderWidth: 1 },
  caret: { width: 2, height: space.lg, borderRadius: radius.full },
  codeInput: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0,
    color: 'transparent', backgroundColor: 'transparent', borderWidth: 0,
    ...type.section },
  notice: { padding: space.sm, borderRadius: radius.control },
  sheetRoot: { flex: 1 },
  sheetLayout: { flexGrow: 1, justifyContent: 'flex-end', padding: space.md, paddingBottom: space.lg },
  sheet: { width: '100%', maxWidth: layout.form, alignSelf: 'center', padding: space.gutter, paddingTop: space.xs, gap: space.sm,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.sheet },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.full },
});
