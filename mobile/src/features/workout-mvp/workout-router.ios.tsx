import { DarkTheme, DefaultTheme, Navigator, Slot, ThemeProvider, useIsFocused } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { createContext, useContext, type ReactNode } from 'react';
import { usePalette, useThemeMode } from './theme';
import type { WorkoutHostProps } from './navigation';

const tabs = [
  { name: '(home)', label: 'Главная', id: 'home', sf: 'house' },
  { name: '(measurements)', label: 'Замеры', id: 'measurements', sf: 'ruler' },
  { name: '(programs)', label: 'Тренировка', id: 'programs', sf: 'dumbbell' },
  { name: '(analytics)', label: 'Аналитика', id: 'history', sf: 'chart.xyaxis.line' },
  { name: '(account)', label: 'Настройки', id: 'account', sf: 'gearshape' },
] as const;

const FrameOutlet = createContext<WorkoutHostProps['renderFrame'] | null>(null);

export function workoutTabSettings(anchor: string) { return { anchor }; }

export function WorkoutRouter({ children }: { children: ReactNode }) {
  return children;
}

export function WorkoutHost({ hidden, disabled, renderFrame }: WorkoutHostProps) {
  const c = usePalette();
  const base = useThemeMode() === 'dark' ? DarkTheme : DefaultTheme;
  return <ThemeProvider value={{ ...base, colors: { ...base.colors, background: c.bg, card: c.surface, text: c.text } }}>
    <FrameOutlet.Provider value={renderFrame}>
      <NativeTabs hidden={hidden} disableHiddenAnimation tintColor={c.navSelected} backBehavior="history" sidebarAdaptable={false}>
        {tabs.map(({ name, label, id, sf }) => <NativeTabs.Trigger key={name} name={name} testID={`nav-${id}`}
          disabled={disabled} disableAutomaticContentInsets contentStyle={{ backgroundColor: c.bg }}>
          <NativeTabs.Trigger.Icon sf={sf} />
          <NativeTabs.Trigger.Label>{label}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>)}
      </NativeTabs>
    </FrameOutlet.Provider>
  </ThemeProvider>;
}

export function WorkoutTab() {
  const focused = useIsFocused();
  const renderFrame = useContext(FrameOutlet);
  // Retain each tab's route stack but, like the existing Slot, only mount the
  // focused screen. Hidden trainer or workout views must not stay active.
  return <Navigator>{focused && renderFrame?.(<Slot />, true)}</Navigator>;
}
