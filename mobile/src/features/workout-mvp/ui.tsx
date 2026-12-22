import { Link, type Href } from 'expo-router';
import { BlurTargetView } from './blur';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { ActivityIndicator, Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SvgXml } from 'react-native-svg';
import { brandLogo, navIcons } from './artwork';
import { GlassTarget } from './glass';
import { control as size, layout, radius, space, type, usePalette } from './theme';

export { AccountThemeContext, usePalette, useThemeMode } from './theme';
export const formatVolume = (kg: number) => String(Number(kg.toFixed(2)));
export const formatElapsed = (seconds: number) => `${Math.floor(seconds / 60)} мин. ${seconds % 60} с`;

const PageScroll = createContext(() => {});
const Accessory = createContext<(value: ReactNode) => void>(() => {});
const FooterAction = createContext<(value: ReactNode) => void>(() => {});
export const useScrollToTop = () => useContext(PageScroll);

export function FrameAccessory({ children, placement = 'notice' }: { children: ReactNode; placement?: 'notice' | 'action' }) {
  const setAccessory = useContext(placement === 'action' ? FooterAction : Accessory);
  useLayoutEffect(() => {
    setAccessory(children);
    return () => setAccessory(null);
  }, [children, setAccessory]);
  return null;
}
function useResponsiveWidth() {
  const { width } = useWindowDimensions();
  const [mounted, setMounted] = useState(Platform.OS !== 'web');
  useEffect(() => { setMounted(true); }, []);
  // Align exported markup with the first client paint; CSS width is not known on the server.
  return mounted ? width : 0;
}
export function useWideRail() {
  const width = useResponsiveWidth();
  return Platform.OS === 'web' && width >= layout.railAt;
}

export function Frame({ children, scrollKey, navigation, form = false, guest = false }: {
  children: ReactNode; scrollKey?: string; navigation?: ReactNode; form?: boolean; guest?: boolean;
}) {
  const c = usePalette();
  const width = useResponsiveWidth();
  const wide = Platform.OS === 'web' && width >= layout.railAt;
  const [keyboard, setKeyboard] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const blurTarget = useRef<ComponentRef<typeof View>>(null);
  const [accessory, setAccessory] = useState<ReactNode>(null);
  const [footerAction, setFooterAction] = useState<ReactNode>(null);
  const [overlayHeight, setOverlayHeight] = useState(0);
  const scrollToTop = useCallback(() => scroll.current?.scrollTo({ y: 0, animated: false }), []);
  useEffect(() => { scrollToTop(); }, [scrollKey, scrollToTop]);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const shown = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboard(true));
    const hidden = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboard(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  const dock = !wide && !keyboard ? navigation : undefined;
  const overlay = !keyboard && (dock || accessory || footerAction);
  const content = <ScrollView ref={scroll}
    contentContainerStyle={[styles.page, width >= layout.roomAt && styles.pageRoomy, form && styles.form, guest && styles.guest,
      overlay ? { paddingBottom: overlayHeight + space.lg } : null]}
    keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
    automaticallyAdjustKeyboardInsets>
    <PageScroll.Provider value={scrollToTop}>
      <Accessory.Provider value={setAccessory}><FooterAction.Provider value={setFooterAction}>{children}</FooterAction.Provider></Accessory.Provider>
    </PageScroll.Provider>
  </ScrollView>;
  return <SafeAreaView edges={dock ? ['top', 'left', 'right'] : undefined}
    style={[styles.frame, wide && navigation ? styles.frameWide : null, { backgroundColor: c.bg }]}>
    {wide && navigation}
    <View style={styles.scrollPane} role="main">
      {Platform.OS === 'android' ? <BlurTargetView ref={blurTarget} style={styles.scrollPane}>{content}</BlurTargetView> : content}
      {overlay && <GlassTarget.Provider value={blurTarget}>
        <SafeAreaView edges={dock ? ['bottom'] : []} pointerEvents="box-none" style={styles.overlay}
          onLayout={(event) => setOverlayHeight(event.nativeEvent.layout.height)}>
          {footerAction}
          {accessory}
          {dock}
        </SafeAreaView>
      </GlassTarget.Provider>}
    </View>
  </SafeAreaView>;
}

export function Brand({ width = 150, originalMark = false }: { width?: number; originalMark?: boolean }) {
  const c = usePalette();
  const logo = originalMark ? brandLogo.replace('fill="#FFF0E6"', `fill="${c.text}"`)
    : brandLogo.replaceAll('#FFF0E6', c.navIcon).replaceAll('#006FFD', c.accent);
  return <View accessibilityRole="image" accessibilityLabel="DopaFit" accessible>
    <SvgXml xml={logo} width={width} height={width * 62 / 285} aria-hidden />
  </View>;
}

export function Card({ children, testID, variant = 'default', style }: {
  children: ReactNode; testID?: string; variant?: 'default' | 'quiet' | 'raised'; style?: StyleProp<ViewStyle>;
}) {
  const c = usePalette();
  return <View testID={testID} style={[styles.card, {
    backgroundColor: variant === 'default' ? c.surface : c.inset, borderColor: c.divider,
  }, style]}>{children}</View>;
}

export function Copy({ children, kind = 'body', testID, selectable }: {
  children: ReactNode; kind?: 'display' | 'title' | 'section' | 'heading' | 'body' | 'muted' | 'error' | 'eyebrow' | 'number'; testID?: string; selectable?: boolean;
}) {
  const c = usePalette();
  const level = kind === 'title' || kind === 'display' ? 1 : kind === 'section' || kind === 'heading' ? 2 : undefined;
  return <Text style={[kind === 'number' ? styles.number : type[kind], { color: kind === 'error' ? c.danger : kind === 'muted' || kind === 'eyebrow' ? c.muted : c.text }]}
    testID={testID} selectable={selectable} accessibilityRole={level ? 'header' : kind === 'error' ? 'alert' : undefined}
    aria-level={level}
    accessibilityLiveRegion={kind === 'error' ? 'polite' : undefined}>{children}</Text>;
}

export type StatusTone = 'neutral' | 'success' | 'warning' | 'error' | 'info' | 'trainer';
export function Status({ children, tone = 'neutral', testID, announce = false }: {
  children: ReactNode; tone?: StatusTone; testID?: string; announce?: boolean;
}) {
  const c = usePalette();
  const [ink, fill] = tone === 'success' ? [c.success, c.successSoft] : tone === 'warning' ? [c.warning, c.warningSoft]
    : tone === 'error' ? [c.danger, c.dangerSoft] : tone === 'info' ? [c.info, c.infoSoft]
    : tone === 'trainer' ? [c.trainer, c.trainerSoft] : [c.muted, c.inset];
  return <Text testID={testID} accessibilityLiveRegion={announce ? 'polite' : undefined}
    aria-live={announce ? 'polite' : undefined} style={[styles.status, { color: ink, backgroundColor: fill }]}>{children}</Text>;
}

export function Empty({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <Card variant="quiet"><Copy kind="heading">{title}</Copy>{description && <Copy kind="muted">{description}</Copy>}{children}</Card>;
}

export function Divider() {
  const c = usePalette();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.divider }} />;
}

export function Confirmation({ children, label }: { children: ReactNode; label: string }) {
  const c = usePalette();
  return <View role="group" aria-label={label} style={[styles.confirmation, { backgroundColor: c.warningSoft }]}>
    {children}
  </View>;
}

export function Sheet({ children, close, scrollKey }: { children: ReactNode; close(): void; scrollKey?: string }) {
  return <Modal onRequestClose={close} presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
    allowSwipeDismissal animationType="none">
    <Frame scrollKey={scrollKey}>{children}</Frame>
  </Modal>;
}

export function Loading({ label }: { label: string }) {
  const c = usePalette();
  return <View style={styles.loading} accessibilityState={{ busy: true }} aria-live="polite"><ActivityIndicator color={c.accent} /><Copy>{label}</Copy></View>;
}

export { navIcons } from './artwork';

type ActionProps = {
  label: string; displayLabel?: string; onPress?: () => void; href?: Href; disabled?: boolean; busy?: boolean;
  tone?: 'primary' | 'secondary' | 'danger' | 'quiet' | 'accent'; selected?: boolean; expanded?: boolean; testID?: string; replace?: boolean;
  newWindow?: boolean;
  appearance?: 'button' | 'segment' | 'list' | 'rail' | 'dock'; icon?: keyof typeof navIcons; style?: StyleProp<ViewStyle>;
  adornment?: ReactNode;
};
export function Action({ label, onPress, href, disabled, busy, tone = 'secondary', selected, expanded, testID, replace, newWindow,
  appearance = 'button', icon, style, displayLabel, adornment }: ActionProps) {
  const c = usePalette();
  const [focused, focus] = useState(false);
  const [hovered, hover] = useState(false);
  const [pressed, press] = useState(false);
  const unavailable = disabled || busy;
  const interact = !unavailable && (pressed || hovered);
  const routeItem = appearance === 'rail' || appearance === 'dock';
  const iconOnly = appearance === 'dock';
  const primary = tone === 'primary';
  const ink = busy && primary ? c.onAccent : unavailable && !selected ? c.onDisabled : primary ? c.onAccent
    : tone === 'danger' ? c.danger : tone === 'accent' ? c.accentInk
      : routeItem ? selected ? c.navSelected : c.navIcon : selected ? c.accentInk : c.text;
  const fill = primary ? pressed && interact ? c.pressed : hovered && interact ? c.hover : c.accent
    : selected ? c.accentSoft : tone === 'danger' ? c.dangerSoft
    : appearance === 'button' && tone !== 'quiet' && tone !== 'accent' ? c.surface : 'transparent';
  const border = focused ? c.focus : unavailable || routeItem || tone === 'quiet' || tone === 'accent' || appearance === 'list' ? 'transparent'
    : primary || selected ? fill : tone === 'danger' ? c.dangerSoft : c.divider;
  // A static document is not a router screen. React Native Web renders a real
  // anchor from href/hrefAttrs; keep the registration form in the original tab.
  const document = newWindow && Platform.OS === 'web' && typeof href === 'string' && !unavailable
    ? { href, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } } : undefined;
  // Expo Router's asChild Slot merges style objects. With a Pressable style
  // callback it drops the style entirely on Web; keep the event state here instead.
  const control = <Pressable {...document} accessibilityRole={href && !unavailable ? 'link' : 'button'} accessibilityLabel={busy || displayLabel || iconOnly || adornment ? label : undefined}
    accessibilityState={{ disabled: unavailable, busy, selected, expanded }} aria-current={href && selected ? 'page' : undefined}
    aria-pressed={!href && selected !== undefined ? selected : undefined}
    disabled={unavailable} testID={testID} onPress={onPress}
    onFocus={() => focus(true)} onBlur={() => focus(false)} onHoverIn={() => hover(true)} onHoverOut={() => hover(false)}
    onPressIn={() => press(true)} onPressOut={() => press(false)}
    style={StyleSheet.flatten([styles.action, styles[appearance], primary && appearance === 'button' && styles.primary, {
      backgroundColor: unavailable && !busy && !selected ? c.disabled
        : iconOnly ? 'transparent' : interact && !primary && !selected && tone !== 'danger' ? c.accentSoft : fill,
      borderColor: border,
    }, style, focused && { borderColor: c.focus, borderWidth: size.focusRing }])}>
    {busy && <ActivityIndicator color={ink} style={styles.spinner} />}
    {!busy && icon && <View style={[iconOnly && styles.dockIcon, iconOnly && selected && { backgroundColor: c.accentSoft }]}>
      <SvgXml xml={navIcons[icon].replaceAll('#FFF0E6', ink)} width={size.icon} height={size.icon} aria-hidden />
    </View>}
    {!busy && adornment}
    {!iconOnly && !adornment && <Text style={[displayLabel ? type.heading : type.action, styles.actionText,
      (appearance === 'rail' || appearance === 'list') && styles.alignStart, { color: ink, opacity: busy ? 0 : 1 }]}>{displayLabel ?? label}</Text>}
  </Pressable>;
  return href && !unavailable && !document ? <Link href={href} replace={replace} asChild>{control}</Link> : control;
}

export function Segments({ children, label }: { children: ReactNode; label: string }) {
  const c = usePalette();
  return <View role="group" aria-label={label} style={[styles.segments, { backgroundColor: c.inset }]}>{children}</View>;
}

export function Field({ label, inputRef, style, onFocus, onBlur, invalid, trailing, hideLabel, ...props }: TextInputProps & {
  label: string; invalid?: boolean; inputRef?: Ref<ComponentRef<typeof TextInput>>; trailing?: ReactNode; hideLabel?: boolean;
}) {
  const c = usePalette();
  const [focused, focus] = useState(false);
  const input = <TextInput {...props} ref={inputRef} accessibilityLabel={label} accessibilityState={{ disabled: props.editable === false }}
      placeholderTextColor={c.placeholder} selectionColor={c.accentSoft} cursorColor={c.accentInk} underlineColorAndroid="transparent"
      onFocus={(event) => { focus(true); onFocus?.(event); }} onBlur={(event) => { focus(false); onBlur?.(event); }}
      style={[styles.input, props.multiline && styles.multiline, {
        color: props.editable === false ? c.onDisabled : c.text, backgroundColor: props.editable === false ? c.disabled : c.surface,
        borderColor: focused ? c.focus : invalid ? c.danger : c.line, borderWidth: focused ? size.focusRing : 1,
      }, trailing ? styles.inputTrailing : undefined, style]} />;
  return <View style={styles.field}>
    {!hideLabel && <Text style={[type.label, { color: c.muted }]}>{label}</Text>}
    {trailing ? <View>{input}<View style={styles.trailing}>{trailing}</View></View> : input}
  </View>;
}

export const styles = StyleSheet.create({
  frame: { flex: 1 },
  frameWide: { flexDirection: 'row' },
  scrollPane: { flex: 1, minWidth: 0 },
  overlay: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: space.md, gap: space.xs },
  page: { width: '100%', maxWidth: layout.page, alignSelf: 'center', padding: space.gutter, paddingBottom: space.xxl, gap: space.md },
  pageRoomy: { paddingHorizontal: space.xl, paddingTop: space.lg, gap: space.lg },
  form: { maxWidth: layout.form },
  guest: { flexGrow: 1, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.lg },
  card: { borderRadius: radius.panel, borderCurve: 'continuous', borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.sm },
  header: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.xs, justifyContent: 'space-between' },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.xs },
  inputs: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  stack: { gap: space.xs },
  confirmation: { padding: space.sm, gap: space.sm, borderRadius: radius.control },
  loading: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: layout.target },
  segments: { flexDirection: 'row', alignItems: 'stretch', flexWrap: 'wrap', gap: space.xxs, borderRadius: radius.control, padding: space.xxs },
  action: { borderWidth: size.focusRing, borderRadius: radius.control, borderCurve: 'continuous', minHeight: size.touch, justifyContent: 'center', alignItems: 'center', gap: space.xxs, paddingVertical: space.xs, paddingHorizontal: space.sm },
  primary: { minHeight: size.primary },
  button: {},
  segment: { flexGrow: 1, paddingHorizontal: space.xs, borderRadius: radius.chip },
  list: { alignItems: 'flex-start', paddingHorizontal: space.xs, borderRadius: radius.chip },
  dock: { flex: 1, minWidth: size.touch, padding: 0, borderRadius: radius.full },
  dockIcon: { width: 48, height: 40, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  rail: { flexDirection: 'row', justifyContent: 'flex-start', gap: space.sm },
  spinner: { position: 'absolute' },
  actionText: { textAlign: 'center', flexShrink: 1 },
  alignStart: { textAlign: 'left' },
  field: { flex: 1, minWidth: 0, gap: space.xxs },
  input: { borderWidth: 1, borderRadius: radius.control, borderCurve: 'continuous', minHeight: size.field, paddingHorizontal: space.sm, paddingVertical: space.xs, ...type.body },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  inputTrailing: { paddingRight: size.touch },
  trailing: { position: 'absolute', right: 2, top: 0, bottom: 0, justifyContent: 'center' },
  status: { alignSelf: 'flex-start', flexShrink: 1, borderRadius: radius.chip, paddingVertical: space.xxs, paddingHorizontal: space.xs, ...type.caption },
  number: { ...type.number, fontVariant: ['tabular-nums'] },
});
