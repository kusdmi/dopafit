import { useEffect, useMemo, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { Preferences, PushPermission, Subscription } from '../../data/account-settings';
import { notificationKeys, type AccountTheme, type NotificationPreference } from '../../domain/account-settings';
import { radius, space, type } from '../workout-mvp/theme';
import { Action, Card, Copy, Status, usePalette } from '../workout-mvp/ui';
import { SettingsChoice, SettingsGlyph, SettingsGroup, type SettingsIcon } from './settings-ui';
import { ServerRead, useSettings } from './shared';

const themes = [
  { key: 'light', title: 'Светлая', detail: 'Светлый фон', icon: 'sun' },
  { key: 'dark', title: 'Тёмная', detail: 'Тёмный фон', icon: 'moon' },
  { key: 'system', title: 'Системная', detail: 'Как в настройках устройства', icon: 'phone' },
] as const;
export const themeLabel = (theme?: string) => themes.find(({ key }) => key === theme)?.title ?? 'Системная';

export function PreferencesScreen() {
  const { authorized, preference } = useSettings();
  return authorized ? <ServerRead name="preferences">{(value) => <Theme value={value} />}</ServerRead>
    : <Theme value={{ theme: preference ?? 'system' }} />;
}

function Theme({ value }: { value: Preferences }) {
  const { authorized, onTheme, onLocalTheme, busy, run } = useSettings();
  useEffect(() => { if (authorized) onTheme(value.theme); }, [authorized, onTheme, value.theme]);
  function select(theme: AccountTheme) {
    if (authorized) void run({ kind: 'theme', theme });
    else onLocalTheme?.(theme);
  }
  return <View style={local.stack}>
    <Copy kind="section">Тема приложения</Copy>
    {!authorized && <Copy kind="muted">Выбор действует на этом устройстве до восстановления связи.</Copy>}
    {themes.map(({ key, title, detail, icon }) => <SettingsChoice key={key} title={title} caption={detail} icon={icon}
      selected={value.theme === key} disabled={busy || value.theme === key} onPress={() => select(key)} />)}
  </View>;
}

const notificationLabels: Record<NotificationPreference, string> = {
  push_enabled: 'Все уведомления', workout_reminders: 'Напоминания о тренировках',
  measurement_reminders: 'Напоминания о замерах', progress_updates: 'Обновления прогресса',
  weekly_reports: 'Еженедельные отчёты', motivational: 'Мотивационные сообщения', new_features: 'Новые возможности',
};

export function NotificationsPreferencesScreen() {
  const { busy, run, settingsDevice } = useSettings();
  const [permission, setPermission] = useState<PushPermission>();
  const [registered, setRegistered] = useState(false);
  const [settingsError, setSettingsError] = useState(false);
  const [probe, setProbe] = useState(0);
  useEffect(() => {
    let live = true;
    const refresh = () => void settingsDevice.readPushPermission().catch(() => 'unconfigured' as const)
      .then((value) => { if (live) setPermission(value); });
    refresh();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    return () => { live = false; sub.remove(); };
  }, [probe, settingsDevice]);
  async function register() {
    setRegistered(false);
    const outcome = await run({ kind: 'registerDevice' });
    setRegistered(outcome.kind === 'deviceRegistered');
    setProbe((n) => n + 1);
  }
  return <ServerRead name="notifications">{(data) => <>
    {data.push_enabled && permission && (permission !== 'granted' || !registered) && <Card>
      {permission === 'install_required' ? <>
        <Copy kind="heading">Уведомления на iPhone и iPad</Copy>
        <Copy kind="muted">Добавьте DopaFit на экран «Домой» и откройте со значка.</Copy>
        <Action label="Как установить DopaFit" href={{ pathname: '/workout/account', params: { section: 'install' } }} />
      </> : permission === 'denied' ? <>
        <Copy kind="heading">{Platform.OS === 'web' ? 'Уведомления запрещены браузером' : 'Уведомления запрещены системой'}</Copy>
        <Copy kind="muted">Разрешите уведомления для DopaFit в настройках. Ваш выбор типов уведомлений сохранён.</Copy>
        {Platform.OS !== 'web' && <Action label="Открыть настройки устройства" onPress={() => {
          setSettingsError(false);
          void Linking.openSettings().catch(() => setSettingsError(true));
        }} />}
        {settingsError && <Copy kind="error">Не удалось открыть настройки устройства.</Copy>}
      </> : permission === 'unconfigured' || permission === 'unsupported' ? <>
        <Copy kind="heading">{permission === 'unsupported' ? 'Пуши недоступны в этом браузере' : 'Пуши недоступны в этой сборке'}</Copy>
        <Copy kind="muted">Выбранные категории сохраняются в аккаунте.</Copy>
      </> : <>
        <Copy kind="heading">{permission === 'prompt' ? 'Разрешите уведомления' : 'Подключите это устройство'}</Copy>
        <Copy kind="muted">{permission === 'prompt' ? 'DopaFit откроет окно разрешений.' : 'Разрешение получено.'} {Platform.OS !== 'web' && 'Доставка пушей на iOS и Android пока недоступна на сервере.'}</Copy>
        <Action label={permission === 'prompt' ? 'Разрешить уведомления' : 'Подключить устройство'}
          disabled={busy} onPress={() => void register()} />
      </>}
    </Card>}
    {registered && data.push_enabled && permission === 'granted' && <Status tone="success" announce>
      {Platform.OS === 'web' ? 'Браузер подключён.' : 'Устройство зарегистрировано. Сервер пока не доставляет нативные пуши.'}
    </Status>}
    <SettingsGroup>
      {notificationKeys.map((key) => <NotificationSwitch key={key} setting={key} value={data[key]}
        disabled={busy || key !== 'push_enabled' && !data.push_enabled} toggle={() => void run({ kind: 'notification', key, value: !data[key] })} />)}
    </SettingsGroup>
  </>}</ServerRead>;
}

function NotificationSwitch({ setting, value, disabled, toggle }: {
  setting: NotificationPreference; value: boolean; disabled: boolean; toggle(): void;
}) {
  const c = usePalette();
  const [focused, setFocused] = useState(false);
  return <View style={setting !== 'push_enabled' && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider }}>
    <Pressable testID={`notification-${setting}`} accessibilityRole="switch" accessibilityLabel={notificationLabels[setting]}
      accessibilityState={{ checked: value, disabled }} aria-checked={value} disabled={disabled} onPress={toggle}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={[local.switchRow, { borderColor: focused ? c.focus : 'transparent' }]}>
      <Text style={[type.label, local.grow, { color: disabled ? c.onDisabled : c.text }]}>{notificationLabels[setting]}</Text>
      <View style={[local.track, { alignItems: value ? 'flex-end' : 'flex-start', borderColor: value && !disabled ? c.accent : c.line,
        backgroundColor: disabled ? c.disabled : value ? c.accent : c.inset }]}>
        <View style={[local.thumb, { backgroundColor: disabled ? c.onDisabled : value ? c.onAccent : c.muted }]} />
      </View>
    </Pressable>
  </View>;
}

export function PremiumScreen() {
  return <ServerRead name="subscription">{(data) => <Premium data={data} />}</ServerRead>;
}

const benefitGroups: ReadonlyArray<{ title: string; icon: SettingsIcon; match: RegExp }> = [
  { title: 'Удобнее тренироваться', icon: 'clock', match: /таймер|отдых/i },
  { title: 'Больше программ', icon: 'layers', match: /программ|упражнений/i },
  { title: 'Делиться результатами', icon: 'share', match: /отправка результатов/i },
];
const daysText = (days: number) => new Intl.NumberFormat('ru-RU', { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(days);

function Premium({ data }: { data: Subscription }) {
  const c = usePalette();
  const { authorized, busy, run } = useSettings();
  const [gift, setGift] = useState(false);
  const end = data.ends_at ? new Date(data.ends_at) : undefined;
  const hasEnd = end && Number.isFinite(end.getTime());
  const days = hasEnd ? Math.max(0, Math.ceil((end.getTime() - Date.now()) / 86_400_000)) : undefined;
  if (data.is_active) return <>
    <View style={[local.premiumActive, { backgroundColor: c.accentSoft }]}>
      <View style={local.metricHeader}>
        <Text style={[type.label, local.grow, { color: c.accentInk }]}>Premium активен</Text>
        <Action label="Подарить Premium" tone="quiet" style={local.iconAction}
          adornment={<SettingsGlyph name="gift" color={c.accentInk} />} onPress={() => setGift((value) => !value)} expanded={gift} />
      </View>
      <Text style={[type.number, { color: c.text }]}>{days === undefined ? 'Без срока' : daysText(days)}</Text>
      {hasEnd && <Copy kind="muted">Действует до {end.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}</Copy>}
    </View>
    {gift && <Status tone="info" announce>Подарки Premium пока недоступны.</Status>}
  </>;
  const benefits = benefitGroups.map((group) => ({ ...group, copy: data.benefits.filter((value) => group.match.test(value)) })).filter(({ copy }) => copy.length);
  return <>
    <View style={[local.premium, { backgroundColor: c.accentSoft }]}>
      <Text style={[type.display, local.wordmark, { color: c.text }]}>Premium</Text>
    </View>
    <View style={local.stack} accessibilityLabel="Что входит в Premium">
      {benefits.map(({ title, icon, copy }) => <View key={title} style={local.benefit}>
        <View style={[local.benefitIcon, { backgroundColor: c.accentSoft }]}><SettingsGlyph name={icon} color={c.accentInk} /></View>
        <View style={local.grow}><Text style={[type.label, { color: c.text }]}>{title}</Text>
          <Copy kind="muted">{copy.join(' · ')}</Copy></View>
      </View>)}
    </View>
    <Action label="Активировать Premium бесплатно" tone="primary" disabled={!authorized || busy}
      onPress={() => void run({ kind: 'activate' })} />
    <Action label="Подарить Premium" disabled />
    <Copy kind="muted">Оплата и подарки пока недоступны.</Copy>
  </>;
}

export function ReferralsScreen() {
  return <ServerRead name="referrals">{(data) => <Referral {...data} />}</ServerRead>;
}

function Referral({ code, link, invited_count, active_count, earned_days }: {
  code: string; link: string; invited_count: number; active_count: number; earned_days: number;
}) {
  const c = usePalette();
  const { settingsDevice } = useSettings();
  const [feedback, setFeedback] = useState<{ ok: boolean; title: string }>();
  async function copy(value: string, title: string) {
    const ok = await settingsDevice.copy(value).catch(() => false);
    setFeedback({ ok, title: ok ? title : 'Не удалось скопировать. Выделите текст вручную.' });
  }
  return <>
    <Card>
      <Copy kind="muted">Ваш реферальный код</Copy>
      <Copy kind="title" selectable testID="referral-code">{code}</Copy>
      <Action label="Скопировать код" onPress={() => void copy(code, 'Код скопирован')} />
    </Card>
    <Card>
      <Copy kind="muted">Пригласите по ссылке или QR-коду</Copy>
      <ReferralQr link={link} />
      <Copy selectable>{link}</Copy>
      <Action label="Скопировать ссылку" onPress={() => void copy(link, 'Ссылка скопирована')} />
    </Card>
    {feedback && <Status tone={feedback.ok ? 'success' : 'error'} announce>{feedback.title}</Status>}
    <View style={[local.referralStats, { backgroundColor: c.surface }]}>
      {[[invited_count, 'Приглашено'], [active_count, 'Активных'], [earned_days, 'Дней начислено']].map(([value, title]) =>
        <View key={title} style={local.grow}><Copy kind="section">{value}</Copy><Copy kind="muted">{title}</Copy></View>)}
    </View>
  </>;
}

function ReferralQr({ link }: { link: string }) {
  const { settingsDevice } = useSettings();
  const qr = useMemo(() => settingsDevice.referralQr(link), [link, settingsDevice]);
  return qr && <View style={local.qr} accessible accessibilityRole="image" accessibilityLabel="QR-код реферальной ссылки">
    <Svg width={148} height={148} viewBox={`-4 -4 ${qr.count + 8} ${qr.count + 8}`} aria-hidden>
      <Path d={qr.path} fill="#000000" />
    </Svg>
  </View>;
}

const local = StyleSheet.create({
  stack: { gap: space.xs },
  grow: { flex: 1, minWidth: 0 },
  switchRow: { minHeight: 49, borderWidth: 2, borderRadius: radius.chip, gap: space.xs, flexDirection: 'row',
    alignItems: 'center', paddingHorizontal: space.sm, paddingVertical: space.xs },
  track: { height: 26, width: 43, borderWidth: 1, borderRadius: radius.full, padding: 2, justifyContent: 'center' },
  thumb: { width: 20, height: 20, borderRadius: radius.full },
  premium: { minHeight: 134, borderRadius: radius.sheet, padding: space.gutter, justifyContent: 'center', alignItems: 'center' },
  wordmark: { fontSize: 44, lineHeight: 55, textAlign: 'center' },
  premiumActive: { minHeight: 192, borderRadius: radius.sheet, padding: space.md, gap: space.xs },
  metricHeader: { flexDirection: 'row', alignItems: 'center' },
  iconAction: { padding: 0, width: 48 },
  benefit: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  benefitIcon: { width: 36, height: 36, borderRadius: radius.control, justifyContent: 'center', alignItems: 'center' },
  qr: { backgroundColor: '#FFFFFF', borderRadius: radius.control, alignSelf: 'center' },
  referralStats: { flexDirection: 'row', gap: space.sm, borderRadius: radius.panel, padding: space.sm },
});
