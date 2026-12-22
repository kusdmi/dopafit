import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { InstallResult } from '../../data/account-settings';
import { radius, space, type } from '../workout-mvp/theme';
import { Action, Card, Copy, Segments, Status, usePalette } from '../workout-mvp/ui';
import { SettingsGlyph } from './settings-ui';
import { useSettings } from './shared';

export function useInstallApp() {
  const { install: state } = useSettings();
  return { ...state, visible: !state.installed && (state.canPrompt || state.platform === 'ios' || state.platform === 'android') };
}

const instructions = {
  ios: [
    ['Откройте DopaFit в Safari', 'Если вы открыли ссылку внутри другого приложения, сначала перейдите в Safari.', 'Safari'],
    ['Нажмите «Поделиться»', 'Откройте меню действий Safari.', 'Поделиться'],
    ['Добавьте на экран «Домой»', 'Если доступен переключатель «Открыть как веб-приложение», включите его. Затем нажмите «Добавить».', 'На экран «Домой»'],
    ['Запустите DopaFit со значка', 'Найдите приложение на экране «Домой».', 'DopaFit'],
  ],
  android: [
    ['Откройте DopaFit в Chrome', 'Если вы открыли ссылку внутри другого приложения, сначала перейдите в Chrome.', 'Chrome'],
    ['Откройте меню браузера', 'Выберите «Установить приложение» или «Добавить на главный экран».', 'Меню браузера'],
    ['Подтвердите установку', 'Название и расположение действия зависят от браузера.', 'Установить'],
    ['Запустите DopaFit со значка', 'Найдите приложение на главном экране или в списке приложений.', 'DopaFit'],
  ],
} as const;

export function InstallAppScreen() {
  const app = useInstallApp();
  const { settingsDevice } = useSettings();
  const router = useRouter();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InstallResult>();
  const [platform, setPlatform] = useState<keyof typeof instructions>();
  const [step, setStep] = useState(0);
  const c = usePalette();
  const selected = platform ?? (app.platform === 'ios' ? 'ios' : 'android');
  const steps = instructions[selected];
  const [title, detail, action] = steps[step];
  async function install() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try { setResult(await settingsDevice.promptInstall()); }
    finally { lock.current = false; setBusy(false); }
  }
  if (app.installed) return <Card><SettingsGlyph name="phone" color={c.accentInk} />
    <Copy kind="heading">DopaFit уже установлен</Copy><Copy kind="muted">Открывайте приложение со значка на устройстве.</Copy></Card>;
  return <>
    <Copy kind="muted">Добавьте DopaFit на главный экран для запуска в отдельном окне.</Copy>
    <Segments label="Платформа установки">
      {(['ios', 'android'] as const).map((value) => <Action key={value} appearance="segment"
        label={value === 'ios' ? 'iPhone / iPad' : 'Android'} selected={value === selected} disabled={busy}
        onPress={() => { setPlatform(value); setStep(0); }} />)}
    </Segments>
    {result === 'accepted' && <Status tone="success" announce>Установка подтверждена в браузере.</Status>}
    {result === 'dismissed' && <Status tone="info" announce>Установка отменена. Её можно запустить из меню браузера.</Status>}
    {result === 'unavailable' && <Status tone="warning" announce>Браузер не открыл окно установки. Воспользуйтесь его меню.</Status>}
    {selected === 'android' && (app.canPrompt || busy) && <Action label="Установить сейчас" tone="primary" busy={busy} onPress={() => void install()} />}
    <Card>
      <Copy kind="muted">Шаг {step + 1} из {steps.length}</Copy>
      <View style={local.row} role="group" aria-label="Шаг установки">
        {steps.map(([item], index) => <Action key={item} label={`Шаг ${index + 1}`} displayLabel={String(index + 1)}
          selected={index === step} disabled={busy} onPress={() => setStep(index)} />)}
      </View>
      <Copy kind="section">{title}</Copy>
      <Copy kind="muted">{detail}</Copy>
      <View style={[local.example, { backgroundColor: c.inset }]}>
        <SettingsGlyph name={step === 1 && selected === 'ios' ? 'share' : 'phone'} color={c.accentInk} />
        <Text style={[type.label, { color: c.text }]}>{action}</Text>
      </View>
      <View style={local.row}>
        <Action label="Предыдущий шаг" displayLabel="Назад" style={local.stepButton} disabled={!step || busy} onPress={() => setStep((n) => n - 1)} />
        <Action label={step === steps.length - 1 ? 'Понятно' : 'Далее'} tone="primary" disabled={busy} style={local.stepButton}
          onPress={() => { if (step < steps.length - 1) setStep((n) => n + 1); else router.replace('/workout/account'); }} />
      </View>
    </Card>
  </>;
}

const local = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  example: { borderRadius: radius.control, padding: space.sm, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  stepButton: { flexGrow: 1, flexBasis: 105 },
});
