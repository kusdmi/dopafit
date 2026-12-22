import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { AccountProfile } from '../../data/account-settings';
import { profileChanges, validNewPassword, type LoginMethod, type ProfileFields } from '../../domain/account-settings';
import { PasswordField } from '../workout-mvp/access-ui';
import { HomeSheet } from '../workout-mvp/home-ui';
import { space } from '../workout-mvp/theme';
import { Action, Copy, Field } from '../workout-mvp/ui';
import { SettingsChoice, SettingsCodeSheet } from './settings-ui';
import { useSettings } from './shared';

export function ProfileScreen({ me }: { me: AccountProfile }) {
  const { run, busy } = useSettings();
  const { user, profile } = me;
  const trainer = user.role === 'trainer';
  const [draft, setDraft] = useState<ProfileFields>(() => profile);
  const [chooseGender, setChooseGender] = useState(false);
  const parsed = profileChanges(profile, draft);
  const patch = parsed.patch;
  const fields = [
    ['first_name', 'Имя'], ['last_name', 'Фамилия'], ['middle_name', 'Отчество'], ['birth_date', 'Дата рождения'],
    ['city', 'Город'], ['injuries', 'Ограничения для тренировок'],
  ] as const;
  const genders = [['female', 'Женский'], ['male', 'Мужской'], [null, 'Не указан']] as const;
  function field(index: number) {
    const [key, label] = fields[index];
    return <Field label={label} testID={`profile-${key}`} value={draft[key] ?? ''} multiline={key === 'injuries'} editable={!busy}
      placeholder={key === 'birth_date' ? 'ГГГГ-ММ-ДД' : undefined} autoCapitalize={key === 'birth_date' ? 'none' : 'sentences'}
      maxLength={key === 'birth_date' ? 10 : key.endsWith('_name') ? 255 : undefined}
      onChangeText={(value) => setDraft((prev) => ({ ...prev, [key]: value }))} />;
  }
  return <View style={local.stack}>
    <Copy kind="section">Профиль</Copy>
    <View style={local.pair}><View style={local.cell}>{field(0)}</View><View style={local.cell}>{field(1)}</View></View>
    {field(2)}
    <View style={local.pair}>
      <View style={[local.cell, local.choice]}><Copy kind="muted">Пол</Copy>
        <Action label="Выбрать пол" displayLabel={genders.find(([value]) => value === draft.gender)?.[1]}
          disabled={busy} onPress={() => setChooseGender(true)} /></View>
      <View style={local.cell}>{field(3)}</View>
    </View>
    {field(4)}
    {field(5)}
    {trainer && <Copy kind="muted">Клиентов в месяц: {profile.clients_per_month ?? 'не указано'}</Copy>}
    {parsed.error && <Copy kind="error">{parsed.error}</Copy>}
    <Action label="Сохранить профиль" tone="primary" disabled={busy || !patch || !Object.keys(patch).length}
      onPress={() => { if (patch && Object.keys(patch).length) void run({ kind: 'profile', patch }); }} />
    {chooseGender && <HomeSheet title="Пол" close={() => setChooseGender(false)} busy={false}>
      {genders.map(([value, label]) => <Action key={label} label={label} selected={draft.gender === value}
        onPress={() => { setDraft((previous) => ({ ...previous, gender: value })); setChooseGender(false); }} />)}
    </HomeSheet>}
  </View>;
}

const methodLabels: Record<LoginMethod, string> = {
  code: 'Код из email', password: 'Только пароль', two_factor: 'Пароль и код из email (2FA)',
};

export function SecurityScreen({ user }: { user: AccountProfile['user'] }) {
  return <>
    <SignInMethod user={user} />
    <Password hasPassword={user.has_password} />
  </>;
}

function Password({ hasPassword }: { hasPassword: boolean }) {
  const { busy, run } = useSettings();
  const [editing, setEditing] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const clear = () => { setCurrent(''); setNext(''); setRepeat(''); };
  const valid = (!hasPassword || !!current) && validNewPassword(next) && next === repeat;
  return <View style={local.stack}>
    <Copy kind="section">{hasPassword ? 'Сменить пароль' : 'Добавить пароль'}</Copy>
    {!editing ? <Action label={hasPassword ? 'Изменить пароль' : 'Задать пароль'} disabled={busy} onPress={() => setEditing(true)} /> : <>
      <Copy>После сохранения потребуется войти снова. Сам способ входа не изменится.</Copy>
      {hasPassword && <PasswordField label="Текущий пароль" testID="security-current" autoComplete="current-password" value={current}
        onChangeText={setCurrent} editable={!busy} />}
      <PasswordField label="Новый пароль" testID="security-new" autoComplete="new-password" maxLength={32} value={next} onChangeText={setNext} editable={!busy} />
      <PasswordField label="Повторите новый пароль" testID="security-repeat" autoComplete="new-password" maxLength={32} value={repeat} onChangeText={setRepeat} editable={!busy} />
      <Copy kind="muted">8–32 символа, заглавная и строчная латинские буквы и цифра.</Copy>
      {repeat.length > 0 && next !== repeat && <Copy kind="error">Пароли не совпадают.</Copy>}
      <Action label="Сохранить новый пароль" tone="primary" disabled={busy || !valid} onPress={() => {
        if (!valid) return;
        void run({ kind: 'password', current: hasPassword ? current : undefined, next });
        clear();
      }} />
      <Action label="Отмена смены пароля" disabled={busy} onPress={() => { clear(); setEditing(false); }} />
    </>}
  </View>;
}

function SignInMethod({ user }: { user: AccountProfile['user'] }) {
  const { busy, run, codeRetryAt, clearFeedback } = useSettings();
  const [method, setMethod] = useState<LoginMethod>();
  const [expiresAt, setExpiresAt] = useState(0);
  const [challenge, setChallenge] = useState(false);
  const [code, setCode] = useState('');
  const [now, setNow] = useState(Date.now);
  const pendingCaptcha = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pendingCaptcha.current?.abort(), []);
  useEffect(() => {
    setNow(Date.now());
    if (Math.max(codeRetryAt, expiresAt) <= Date.now()) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= Math.max(codeRetryAt, expiresAt)) clearInterval(timer);
    }, 1_000);
    return () => clearInterval(timer);
  }, [codeRetryAt, expiresAt]);
  const seconds = Math.max(0, Math.ceil((codeRetryAt - now) / 1_000));
  const expired = challenge && now >= expiresAt;
  function cancel() {
    setMethod(undefined); setCode(''); setExpiresAt(0); setChallenge(false); clearFeedback();
  }
  async function sendCode() {
    if (!method || pendingCaptcha.current || Date.now() < codeRetryAt || !user.email_verified) return;
    const abort = new AbortController();
    pendingCaptcha.current = abort;
    setCode(''); // A rejected resend does not invalidate the previous server code.
    try {
      const result = await run({ kind: 'requestCode', signal: abort.signal });
      if (!abort.signal.aborted && result.kind === 'codeSent' && result.delivery.contact === user.email) {
        setExpiresAt(Date.now() + result.delivery.expires_in_seconds * 1000);
        setChallenge(true);
      }
    } finally { pendingCaptcha.current = undefined; }
  }
  async function confirm() {
    if (!method || !/^\d{4,6}$/.test(code) || Date.now() >= expiresAt) return;
    const result = await run({ kind: 'method', method, code });
    if (result.kind === 'rejected' && (result.reason === 'verification_code_expired' || result.reason === 'verification_attempts_exceeded')) setExpiresAt(0);
  }
  return <View style={local.stack}>
    <Copy kind="section">Способ входа</Copy>
    <Copy kind="muted" testID="security-method">Сейчас: {methodLabels[user.login_method]}</Copy>
    <Copy>Для смены способа входа нужен одноразовый код на подтверждённый email.</Copy>
    {!user.email_verified && <Copy kind="muted">Сначала подтвердите email. Если вход по коду доступен, успешный вход по email подтвердит адрес.</Copy>}
    {!user.has_password && <Copy kind="muted">Чтобы выбрать пароль или 2FA, сначала задайте пароль.</Copy>}
    <View style={local.stack}>
      {(Object.keys(methodLabels) as LoginMethod[]).map((value) => <SettingsChoice key={value}
        title={value === 'code' ? 'Код на email' : value === 'password' ? 'Пароль' : 'Код + пароль'} caption={methodLabels[value]}
        selected={(method ?? user.login_method) === value} disabled={busy || !user.email_verified || value === user.login_method || (value !== 'code' && !user.has_password)}
        onPress={() => { setMethod(value); setCode(''); }} />)}
    </View>
    {method && !challenge && <>
      <Action label={seconds ? `Новый код через ${seconds} с` : 'Получить код для смены способа входа'}
        disabled={busy || seconds > 0} onPress={() => void sendCode()} />
      <Action label="Отмена смены способа входа" disabled={busy} onPress={cancel} />
    </>}
    {challenge && <SettingsCodeSheet title="Подтвердите смену способа входа" hint={`Код отправлен на ${user.email}`}
      inputLabel="Код подтверждения" testID="security-code" value={code} onChange={setCode} expired={expired} wait={seconds}
      submitLabel="Подтвердить способ входа" submit={() => { void confirm(); setCode(''); }}
      resend={() => void sendCode()} close={cancel} />}
  </View>;
}

const local = StyleSheet.create({
  stack: { gap: space.sm },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, alignItems: 'flex-end' },
  cell: { flexGrow: 1, flexBasis: 130, minWidth: 0 },
  choice: { gap: space.xxs },
});
