import { createContext, useContext, useSyncExternalStore } from 'react';
import { Appearance, Platform } from 'react-native';

// Values follow the named variables on the «Дизайн система» page in OpenPencil.
const action = { accent: '#FF7003', hover: '#FF8B36', pressed: '#EA6200', onAccent: '#1A1009', scrim: '#000000A6' } as const;
export const palettes = {
  light: {
    ...action,
    bg: '#F7F5F1', surface: '#FFFFFF', inset: '#EEEAE3', text: '#211A15', muted: '#574B42', placeholder: '#6D5D51',
    line: '#8B8175', divider: '#D8D1C6', accentSoft: '#FFF0E3', accentInk: '#A24100', graphic: '#AD4800',
    focus: '#722D00', disabled: '#E6E0D7', onDisabled: '#74675A',
    danger: '#9D292F', dangerSoft: '#FCE9E8', warning: '#6D4400', warningSoft: '#F9ECD4',
    success: '#17603E', successSoft: '#E2F3E9', info: '#234D85', infoSoft: '#E7F0FC',
    trainer: '#5B408F', trainerSoft: '#F1E9FA',
    navIcon: '#392C24', navSelected: '#A24100', glassIOS: '#FFFCF6D6', glassAndroid: '#FFF9F0E0', glassStroke: '#7160528A',
  },
  dark: {
    ...action,
    bg: '#111214', surface: '#191B1F', inset: '#22252A', text: '#F6F6F7', muted: '#B2B6BE', placeholder: '#90959F',
    line: '#6E727B', divider: '#363940', accentSoft: '#3A2417', accentInk: '#FF8B36', graphic: '#FF7003',
    focus: '#FFB279', disabled: '#2C2F34', onDisabled: '#9498A0',
    danger: '#FF9498', dangerSoft: '#3C2429', warning: '#F9C56D', warningSoft: '#392B17',
    success: '#75DBA2', successSoft: '#163225', info: '#92BEFF', infoSoft: '#1D2E48',
    trainer: '#C7B3FF', trainerSoft: '#2D2544',
    navIcon: '#FFF0E6', navSelected: '#FF7003', glassIOS: '#1B1D21B8', glassAndroid: '#191B1FD1', glassStroke: '#F6F6F74A',
  },
} as const;

export const AccountThemeContext = createContext<string | undefined>(undefined);
let themeMedia: MediaQueryList | undefined;
const webAppearance = () => Platform.OS === 'web' && typeof window !== 'undefined'
  ? themeMedia ??= window.matchMedia?.('(prefers-color-scheme: dark)') : undefined;
function subscribeToAppearance(change: () => void) {
  // Resolve the browser media query after hydration rather than relying on a module-level snapshot.
  const media = webAppearance();
  if (media?.addEventListener) {
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }
  const sub = Appearance.addChangeListener(change);
  return () => sub.remove();
}
const getServerScheme = () => 'light' as const;
const getSystemScheme = () => {
  const media = webAppearance();
  return media ? media.matches ? 'dark' : 'light' : Appearance.getColorScheme();
};

export function useThemeMode() {
  const scheme = useSyncExternalStore(subscribeToAppearance, getSystemScheme, getServerScheme);
  const theme = useContext(AccountThemeContext);
  return theme === 'dark' || (theme !== 'light' && scheme === 'dark') ? 'dark' : 'light';
}
export function usePalette() { return palettes[useThemeMode()]; }

export const space = { xxs: 4, xs: 8, sm: 12, md: 16, gutter: 20, lg: 24, xl: 32, wide: 40, xxl: 48, jumbo: 64 } as const;
export const radius = { chip: 8, control: 12, panel: 16, sheet: 24, full: 999 } as const;
export const control = { touch: 48, field: 52, primary: 56, focusRing: 2, icon: 24 } as const;
export const layout = { railAt: 1000, roomAt: 620, rail: 224, page: 940, form: 488, target: control.touch } as const;
const display = { fontFamily: 'Manrope800', fontSize: 36, lineHeight: 40 } as const;
const section = { fontFamily: 'Manrope700', fontSize: 22, lineHeight: 28 } as const;
const caption = { fontFamily: 'Manrope500', fontSize: 12, lineHeight: 16 } as const;
const supporting = { fontFamily: 'Manrope400', fontSize: 14, lineHeight: 20 } as const;
const label = { fontFamily: 'Manrope700', fontSize: 16, lineHeight: 22 } as const;
export const type = {
  display, section, caption, label,
  title: { fontFamily: 'Manrope700', fontSize: 28, lineHeight: 34 },
  heading: { fontFamily: 'Manrope700', fontSize: 18, lineHeight: 24 },
  body: { fontFamily: 'Manrope400', fontSize: 17, lineHeight: 24 },
  muted: supporting,
  error: supporting,
  eyebrow: caption,
  action: label,
  nav: caption,
  number: { fontFamily: 'Manrope800', fontSize: 40, lineHeight: 44 },
} as const;
