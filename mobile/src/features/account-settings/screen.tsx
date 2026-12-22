import { useLocalSearchParams, useRouter } from 'expo-router';
import { useContext, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import type { AccountCommand, SettingsOutcome, SettingsReadback } from '../../data/account-settings';
import { HomeHeader, HomeSheet } from '../workout-mvp/home-ui';
import { radius, space, type } from '../workout-mvp/theme';
import { Action, Copy, FrameAccessory, Loading, Status, usePalette } from '../workout-mvp/ui';
import { NotificationsPreferencesScreen, PreferencesScreen, PremiumScreen, ReferralsScreen, themeLabel } from './preferences-commerce';
import { ProfileScreen, SecurityScreen } from './profile-security';
import { AccountRouteContext, ServerRead, SettingsContext, settingsError, type SettingsRoute, useSettings } from './shared';
import { SupportScreen } from './support';
import { ContactsScreen, DeleteAccountScreen } from './contacts-deletion';
import { SettingsGroup, SettingsRow } from './settings-ui';
import { InstallAppScreen, useInstallApp } from './install-app';

const sections = {
  profile: ['Личные данные', PersonalDetails],
  contacts: ['Личные данные', ContactsAndSecurity],
  security: ['Личные данные', SecurityDetails],
  theme: ['Оформление', PreferencesScreen],
  notifications: ['Пуш-уведомления', NotificationsPreferencesScreen],
  Premium: ['Премиум', PremiumScreen],
  referral: ['Реферальная программа', ReferralsScreen],
  delete: ['Удаление аккаунта', DeleteAccountScreen],
  install: ['Установка приложения', InstallAppScreen],
} as const;
type Section = keyof typeof sections | 'support';
const settingsRoute = '/workout/account';
const sectionRoute = (section: Section) => ({ pathname: settingsRoute, params: { section } } as const);

function PersonalDetails() {
  return <ServerRead name="profile">{(me) => <><ProfileScreen me={me} /><ContactsScreen user={me.user} /><SecurityScreen user={me.user} /></>}</ServerRead>;
}
function ContactsAndSecurity() {
  return <ServerRead name="profile">{({ user }) => <><ContactsScreen user={user} /><SecurityScreen user={user} /></>}</ServerRead>;
}
function SecurityDetails() { return <ServerRead name="profile">{({ user }) => <SecurityScreen user={user} />}</ServerRead>; }

export function AccountSettingsScreen() {
  const route = useContext(AccountRouteContext);
  const { section: raw } = useLocalSearchParams<{ section?: string }>();
  const section = typeof raw === 'string' && (raw === 'support' || Object.hasOwn(sections, raw)) ? raw as Section : undefined;
  return route?.settingsDevice && route.install && route.account.access.isCurrent()
    ? <Settings key={route.account.access.owner.userId + ':' + (section ?? '')} {...route} settingsDevice={route.settingsDevice}
      install={route.install} initial={section} /> : null;
}

function Settings(route: SettingsRoute & { initial?: Section }) {
  const { account, online, authorized } = route;
  const router = useRouter();
  const section = route.initial;
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [codeRetryAt, setCodeRetryAt] = useState(0);
  const [error, setError] = useState<string>();
  const [errorInSheet, showErrorInSheet] = useState(false);
  const [readback, setReadback] = useState<SettingsReadback>();
  const lock = useRef(false);
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  async function run(command: AccountCommand): Promise<SettingsOutcome> {
    if (lock.current || !account.access.isCurrent()) return { kind: 'retired' };
    lock.current = true;
    setBusy(true); setError(undefined); setReadback(undefined); Keyboard.dismiss();
    try {
      const result = await account.write(command);
      if (!live.current || !account.access.isCurrent()) return { kind: 'retired' };
      if (command.kind === 'requestCode') {
        if (result.kind === 'codeSent' || result.kind === 'uncertain' || (result.kind === 'rejected' && result.status === 429)) {
          setCodeRetryAt(Date.now() + Math.max(60, result.kind === 'rejected' ? Math.min(86400, result.retryAfter) : 0) * 1000);
        }
      } else if (result.kind === 'saved' || result.kind === 'uncertain' || (result.kind === 'rejected' && result.status === 409)) {
        setVersion((n) => n + 1); // read-only reconciliation, never replay a mutation
      }
      const error = command.kind === 'requestCode' && result.kind === 'uncertain'
        ? 'Отправка кода не подтверждена. Проверьте почту; новый код можно запросить позже.'
        : command.kind === 'registerDevice' && result.kind === 'unavailable'
          ? 'Не удалось подключить уведомления на этом устройстве.' : settingsError(result);
      if (error) setError(error);
      if (result.kind === 'saved' && command.kind === 'theme') route.onTheme(command.theme);
      if (result.kind === 'saved') setReadback(result.readback);
      return result;
    } finally {
      lock.current = false;
      if (live.current && account.access.isCurrent()) setBusy(false);
    }
  }

  const page = section && section !== 'support' ? sections[section] : undefined;
  const Panel = page?.[1];
  const blocked = <Status tone="warning" announce>{online ? 'Данные доступны после подтверждения сессии.'
    : 'Без сети настройки аккаунта недоступны. Подключитесь к интернету для изменений.'}</Status>;
  return <SettingsContext.Provider value={{ ...route, busy, version, run, codeRetryAt, readback, error, showErrorInSheet,
    clearFeedback: () => { setError(undefined); setReadback(undefined); } }}>
    {!section && <Copy kind="title">Настройки</Copy>}
    {page && <HomeHeader title={page[0]} onBack={() => { if (!busy) router.replace(settingsRoute); }} />}
    {!authorized && blocked}
    {error && !errorInSheet && section !== 'support' && <Copy kind="error">{error}</Copy>}
    {authorized && section !== 'support' && readback?.current() && <Status tone="success" announce>
      {readback.get('profile', '') && section === 'profile' ? 'Личные данные сохранены' : 'Изменения сохранены'}
    </Status>}
    {busy && section !== 'support' && <Loading label="Отправляем запрос…" />}
    {!section && <SettingsMenu />}
    {section === 'support' && <SupportScreen />}
    {Panel && (authorized || section === 'install' || section === 'theme' && !online) && <Panel />}
  </SettingsContext.Provider>;
}

function SettingsMenu() {
  const { authorized, onLogout } = useSettings();
  const [confirm, setConfirm] = useState(false);
  const install = useInstallApp();
  const c = usePalette();
  return <>
    {authorized ? <ServerRead name="profile" fallback={<MenuRows />}>{({ user, profile }) => {
      const name = profile.full_name.trim() || 'Профиль';
      const initials = [profile.first_name, profile.last_name].map((part) => part?.trim()[0] ?? '').join('').toLocaleUpperCase('ru-RU');
      return <>
        <SettingsGroup>
          <SettingsRow title={name} caption={user.role === 'trainer' ? 'Тренер' : 'Клиент'} href={sectionRoute('profile')}
            leading={<View style={[local.avatar, { backgroundColor: c.accentSoft }]}><Text style={[type.label, { color: c.accentInk }]}>{initials || 'D'}</Text></View>} />
        </SettingsGroup>
        <MenuRows role={user.role} />
      </>;
    }}</ServerRead> : <MenuRows />}
    {install.visible && <SettingsGroup><SettingsRow title="Установить DopaFit" icon="phone" caption="Добавьте значок на экран «Домой»" href={sectionRoute('install')} /></SettingsGroup>}
    {onLogout && <FrameAccessory placement="action"><View style={local.footer}><Action label="Выйти" onPress={() => setConfirm(true)} /></View></FrameAccessory>}
    {confirm && <HomeSheet title="Выйти из аккаунта?" close={() => setConfirm(false)} busy={false}>
      <Copy>Для доступа к аккаунту на этом устройстве нужно будет войти снова.</Copy>
      <Action label="Выйти" testID="settings-confirm-logout" tone="danger" onPress={() => { setConfirm(false); onLogout?.(); }} />
      <Action label="Отмена" onPress={() => setConfirm(false)} />
    </HomeSheet>}
  </>;
}

function MenuRows({ role }: { role?: 'trainer' | 'client' }) {
  const { authorized, preference, online } = useSettings();
  const c = usePalette();
  return (
    <SettingsGroup>
      {role && <SettingsRow title={role === 'trainer' ? 'Мои клиенты' : 'Мой тренер'} icon="people"
        href={role === 'trainer' ? '/workout/trainer' : '/workout/connections'} />}
      <SettingsRow title="Премиум" icon="star" href={sectionRoute('Premium')} divider={!!role} />
      <SettingsRow title="Пуш-уведомления" icon="bell" href={sectionRoute('notifications')} divider />
      <SettingsRow title="Реферальная программа" icon="link" href={sectionRoute('referral')} divider />
      <SettingsRow title="Личные данные" icon="person" href={sectionRoute('profile')} divider />
      <SettingsRow title="Оформление" icon="moon" href={sectionRoute('theme')} divider accessory={
        <Text style={[type.caption, { color: c.muted }]}>{themeLabel(preference)}</Text>} disabled={online && !authorized} />
      <SettingsRow title="Техподдержка" icon="support" href={sectionRoute('support')} divider />
      <SettingsRow title="Удаление аккаунта" icon="trash" href={sectionRoute('delete')} divider danger />
    </SettingsGroup>
  );
}

const local = StyleSheet.create({
  avatar: { width: 42, height: 42, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  footer: { width: '100%', maxWidth: 420, alignSelf: 'center', paddingHorizontal: space.xxs },
});
