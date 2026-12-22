import { useRouter, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { control, radius, space, type, usePalette } from './theme';
import { Action, Copy } from './ui';

export function HomeHeader({ title, subtitle, trailing, backHref = '/workout/home', onBack }: {
  title: string; subtitle?: string; trailing?: ReactNode; backHref?: Href; onBack?(): void;
}) {
  const router = useRouter();
  const c = usePalette();
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
    <Action label="Назад" tone="quiet" adornment={<HomeGlyph path="M19 12H5m7-7-7 7 7 7" color={c.text} />}
      style={{ width: control.touch, backgroundColor: c.surface }}
      onPress={onBack ?? (() => router.canGoBack() ? router.back() : router.replace(backHref))} />
    <View style={styles.flex}>
      <Text accessibilityRole="header" aria-level={1} style={[type.section, { color: c.text }]}>{title}</Text>
      {subtitle && <Copy kind="muted">{subtitle}</Copy>}
    </View>
    {trailing}
  </View>;
}

export function HomeGlyph({ path, color, size = 21 }: { path: string; color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <Path d={path} fill="none" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>;
}

export function HomeSheet({ title, close, children, busy }: {
  title: string; close(): void; children: ReactNode; busy: boolean;
}) {
  const c = usePalette();
  return <Modal transparent onRequestClose={() => { if (!busy) close(); }} animationType="none">
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modal}>
      <Pressable accessible={false} disabled={busy} style={[StyleSheet.absoluteFill, { backgroundColor: c.scrim }]} onPress={close} />
      <SafeAreaView edges={['bottom', 'left', 'right']} pointerEvents="box-none" style={styles.safe}>
        <View accessibilityViewIsModal style={[styles.sheet, { backgroundColor: c.inset, borderColor: c.divider }]}>
          <View style={[styles.row, styles.sheetHeader]}>
            <View style={styles.flex}><Copy kind="section">{title}</Copy></View>
            <Action label="Закрыть" disabled={busy} style={styles.square}
              adornment={<HomeGlyph path="m6 6 12 12M18 6 6 18" color={c.text} />} onPress={close} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
            contentContainerStyle={styles.sheetContent}>{children}</ScrollView>
        </View>
      </SafeAreaView>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1, minWidth: 0 },
  square: { width: control.touch, paddingHorizontal: 0 },
  modal: { flex: 1, justifyContent: 'flex-end' },
  safe: { maxHeight: '85%', alignItems: 'center', paddingHorizontal: space.sm, paddingBottom: space.sm },
  sheet: { width: '100%', maxWidth: 488, flexShrink: 1, borderRadius: radius.sheet, borderWidth: 1, overflow: 'hidden' },
  sheetHeader: { paddingHorizontal: space.md, paddingVertical: space.xs },
  sheetContent: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm },
});
