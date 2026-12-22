import { useEffect, useRef, useState } from 'react';
import type { Href } from 'expo-router';
import { Keyboard, Platform, View } from 'react-native';
import type { AccountCommand, AccountReply, Purpose } from '../../data/account';
import type { Session } from '../../data/session';
import type { AccountRole } from '../../data/session-api';
import { AccessChoices, AccessCountdown, AccessForm, AccessNotice, AccessSheet, CodeField, PasswordField } from './access-ui';
import { Action, Copy, Field, styles, useScrollToTop } from './ui';

export type AccountMode = 'register' | 'recover';
export type AccountCooldowns = Map<string, number>;
const resendDelay = 60;
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const passwordPattern = /^(?=[\s\S]*[a-z])(?=[\s\S]*[A-Z])(?=[\s\S]*[0-9])[\s\S]{8,32}$/;
const passwordHelp = 'От 8 до 32 символов, включая заглавную и строчную латинские буквы и цифру.';
const offline = 'Нет сети. Подключитесь к интернету, чтобы продолжить. Запрос не будет отправлен автоматически.';
const uncertain = 'Сервер не подтвердил результат. Запрос не будет повторён автоматически.';

function until(seconds = 0) {
  const time = Date.now() + seconds * 1000;
  return Number.isSafeInteger(seconds) && seconds > 0 && Number.isSafeInteger(time) ? time : 0;
}

function message(reply: AccountReply, command: AccountCommand['kind']) {
  if (reply.status === 429) return 'Слишком много запросов. Дождитесь окончания таймера.';
  switch (reply.issue) {
    case 'offline': return offline;
    case 'captcha_unavailable': return 'Проверка «Я не робот» обязательна и недоступна здесь. Если она не загружается, продолжите в поддерживаемом браузере.';
    case 'captcha_failed': return 'Проверка «Я не робот» не пройдена. Попробуйте ещё раз.';
    case 'verification_attempts_exceeded': return 'Слишком много неверных попыток. Запросите новый код.';
    case 'verification_code_expired': return 'Код недействителен или истёк. Запросите новый код.';
    case 'invalid_verification_code': return 'Неверный код.';
    case 'invalid_verification_token': return 'Подтверждение недействительно или истекло. Запросите новый код.';
    case 'invalid_registration_token': return 'Срок регистрации истёк. Подтвердите email или заполните данные заново.';
    case 'personal_data_consent_required': return 'Подтвердите согласие на обработку персональных данных.';
    case 'invalid_new_password': return passwordHelp;
    case 'verification_failed': return 'Не удалось подтвердить сессию. Вернитесь ко входу и войдите по коду из email.';
    case 'unknown_outcome': return uncertain;
    case 'retired': return 'Запрос прерван. Проверьте почту или вернитесь ко входу.';
  }
  if (reply.status === 422) return command === 'verifyRegistration' || command === 'verifyReset' ? 'Неверный код.' : 'Проверьте введённые данные.';
  return 'Не удалось связаться с сервером или завершить запрос.';
}

export function AccountFlow({ session, mode, online, cooldowns, onBack, inviteCode }: {
  session: Session; mode: AccountMode; online: boolean; cooldowns: AccountCooldowns;
  onBack(email?: string, byCode?: boolean, notice?: string): void; inviteCode?: string;
}) {
  const register = mode === 'register';
  const purpose: Purpose = register ? 'register' : 'password_reset';
  const [step, setStep] = useState<'contact' | 'code' | 'password'>('contact');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [invite, setInvite] = useState(inviteCode ?? '');
  const [role, setRole] = useState<AccountRole>('client');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const token = useRef<string | undefined>(undefined); // Memory only, never in route params or Session snapshot.
  const registration = useRef<string | undefined>(undefined);
  const [skip, setSkip] = useState(false);
  const [check, setCheck] = useState<AccountCommand>();
  const inFlight = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [expiresAt, setExpiresAt] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [verifyAt, setVerifyAt] = useState(0);
  const [confirmAt, setConfirmAt] = useState(0);
  const [, tick] = useState(0);
  const scrollToTop = useScrollToTop();
  const contact = email.trim().toLowerCase();
  const sendKey = `${purpose}:${contact}`;
  const sendAt = cooldowns.get(sendKey) ?? 0;
  const seconds = (at: number) => Math.max(0, Math.ceil((at - Date.now()) / 1000));
  const sendWait = seconds(sendAt);
  const verifyWait = seconds(verifyAt);
  const confirmWait = seconds(confirmAt);
  const expired = !!expiresAt && Date.now() >= expiresAt;
  const validEmail = emailPattern.test(contact);

  useEffect(() => () => {
    const pending = inFlight.current;
    inFlight.current = undefined;
    pending?.abort();
    token.current = undefined;
    registration.current = undefined;
  }, []);
  useEffect(() => { scrollToTop(); }, [step, scrollToTop]);
  useEffect(() => {
    if (Math.max(sendAt, verifyAt, expiresAt, confirmAt) <= Date.now()) return;
    const timer = setInterval(() => {
      tick((n) => n + 1);
      if (Math.max(sendAt, verifyAt, expiresAt, confirmAt) <= Date.now()) clearInterval(timer);
    }, 500);
    return () => clearInterval(timer);
  }, [sendAt, verifyAt, expiresAt, confirmAt]);

  function stop() {
    inFlight.current?.abort();
    inFlight.current = undefined;
    token.current = undefined;
    registration.current = undefined;
    setBusy(false);
    setCheck(undefined); setSkip(false);
    setCode(''); setPassword(''); setRepeat('');
    setError(undefined); setBlocked(false); setExpiresAt(0); setVerifyAt(0); setConfirmAt(0);
  }
  function goBack() { stop(); onBack(contact, register); }
  function changeEmail() { stop(); setStep('contact'); }
  function back() {
    if (step === 'contact' || busy) goBack();
    else if (step === 'password') {
      token.current = undefined;
      setPassword(''); setRepeat(''); setError(undefined); setStep('code');
    } else changeEmail();
  }

  async function send(command: AccountCommand) {
    if (inFlight.current) return;
    if (!session.snapshot().online) { setError(offline); return; }
    const delivery = command.kind === 'register' || command.kind === 'requestReset' || command.kind === 'resend';
    const verifying = command.kind === 'verifyRegistration' || command.kind === 'verifyReset';
    if ((delivery && Date.now() < sendAt) || (verifying && (blocked || expired || Date.now() < verifyAt)) ||
        ((command.kind === 'confirmReset' || command.kind === 'completeRegistration') && Date.now() < confirmAt)) return;
    Keyboard.dismiss();
    const abort = new AbortController();
    inFlight.current = abort;
    setBusy(true); setError(undefined); setCheck(undefined);
    if (verifying || command.kind === 'resend') setCode('');
    if (command.kind === 'confirmReset' || command.kind === 'completeRegistration') { setPassword(''); setRepeat(''); }
    try {
      const reply = await session.accountRequest(command, abort.signal);
      if (abort.signal.aborted) return;
      const ok = reply.status === (command.kind === 'register' ? 201 : 200);
      const unknown = reply.issue === 'unknown_outcome';
      // The UI uses the same code step/copy for a duplicate registration and
      // accepted delivery; the server's HTTP conflict remains observable.
      const registrationConflict = command.kind === 'register' && reply.status === 409;
      if (delivery && (ok || unknown || registrationConflict || reply.status === 429)) {
        const now = Date.now();
        for (const [key, at] of cooldowns) if (at <= now) cooldowns.delete(key);
        const retry = until(reply.retryAfterSeconds);
        const fallback = now + resendDelay * 1_000;
        cooldowns.set(sendKey, reply.status === 429 ? retry || fallback : Math.max(retry, fallback));
        setStep('code');
        if (ok || unknown || registrationConflict) {
          if (command.kind === 'register') registration.current = ok ? reply.registrationToken : undefined;
          setExpiresAt(ok ? until(reply.expiresInSeconds) : 0); // No TTL in reset/resend responses.
          setBlocked(false); setVerifyAt(0);
        }
        if (ok || registrationConflict) return;
      } else if (verifying) {
        if (ok && command.kind === 'verifyRegistration') return; // Session has admitted the verified owner.
        if (ok && reply.verificationToken) { token.current = reply.verificationToken; setStep('password'); return; }
        if (reply.status === 429) setVerifyAt(until(reply.retryAfterSeconds) || until(resendDelay));
        if (reply.status === 404 || reply.issue === 'verification_code_expired' || reply.issue === 'verification_attempts_exceeded'
            || reply.issue === 'verification_failed' || unknown || ok) setBlocked(true);
        if (unknown) {
          setError(`${uncertain} ${register ? 'Вернитесь ко входу и попробуйте войти по коду из email.' : 'Запросите новый код.'}`);
          return;
        }
      } else if (command.kind === 'completeRegistration') {
        if (ok) { registration.current = undefined; return; }
        if (unknown || reply.issue === 'verification_failed') {
          registration.current = undefined;
          onBack(contact, false, 'Не удалось подтвердить результат. Попробуйте войти с созданным паролем.');
          return;
        }
        if (reply.status === 429) setConfirmAt(until(reply.retryAfterSeconds) || until(resendDelay));
        if (reply.status === 401 || reply.status === 409 || reply.issue === 'invalid_registration_token') {
          registration.current = undefined;
          setStep('code');
        }
      } else if (command.kind === 'confirmReset') {
        if (ok || unknown) {
          token.current = undefined;
          onBack(contact, false, ok ? 'Пароль обновлён. Войдите с новым паролем.'
            : `${uncertain} Попробуйте войти. Если это не удастся, начните восстановление заново.`);
          return;
        }
        if (reply.status === 429) setConfirmAt(until(reply.retryAfterSeconds) || until(resendDelay));
        if (reply.status === 401 || reply.status === 404 || reply.issue === 'invalid_verification_token') {
          token.current = undefined; setBlocked(true); setStep('code');
        }
      }
      if (reply.issue === 'captcha_unavailable' || reply.issue === 'captcha_failed') setCheck(command);
      setError(message(reply, command.kind));
    } finally {
      if (inFlight.current === abort) { inFlight.current = undefined; setBusy(false); }
    }
  }

  const submitContact = () => {
    if (!validEmail || sendWait) return;
    if (register) {
      if (name.trim().length < 2) return;
      void send({ kind: 'register', email: contact, full_name: name.trim(), role, invite_code: invite.trim() || undefined, personal_data_consent: true });
    } else void send({ kind: 'requestReset', contact });
  };
  const submitCode = (digits: string) => {
    void send(register ? { kind: 'verifyRegistration', email: contact, code: digits } : { kind: 'verifyReset', contact, code: digits });
  };
  const submitPassword = () => {
    if (!passwordPattern.test(password) || password !== repeat) return;
    if (register) {
      if (registration.current) void send({ kind: 'completeRegistration', email: contact, registration_token: registration.current, password });
      else {
        setPassword(''); setRepeat(''); setStep('code');
        setError('Не удалось завершить регистрацию. Подтвердите email кодом.');
      }
    } else if (token.current) void send({ kind: 'confirmReset', verification_token: token.current, new_password: password });
  };

  const title = step === 'contact' ? register ? 'Создайте аккаунт' : 'Восстановление пароля'
    : step === 'code' ? register ? 'Подтвердите email' : 'Введите код'
      : register ? 'Создайте пароль' : 'Задайте новый пароль';
  const hint = step === 'contact' && !register ? 'Если восстановление доступно для этого адреса, мы отправим код на email.'
    : step === 'code' ? 'Если код можно отправить, письмо придёт на ' + contact + '.'
    : step === 'password' ? passwordHelp : undefined;
  const cannotSend = !online || busy;
  const mismatched = !!repeat && password !== repeat;
  return <AccessForm testID="account-flow" title={title} hint={hint} back={back}
    step={register ? step === 'contact' ? 1 : 2 : undefined}>
    {step === 'contact' && <>
      {register && <Field label="Имя" testID="account-name" placeholder="Ваше имя" autoComplete="name" maxLength={255}
        value={name} onChangeText={setName} editable={!busy} />}
      <Field label="Email" testID="account-email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email"
        placeholder="name@example.com" invalid={!!email && !validEmail} value={email} onChangeText={setEmail} editable={!busy} />
      {!!email && !validEmail && <Copy kind="error">Введите корректный email.</Copy>}
      {register && <>
        <Field label="Код приглашения" placeholder="Если есть" value={invite} maxLength={64}
          autoCapitalize="none" autoCorrect={false} onChangeText={setInvite} editable={!busy} />
        <AccessChoices<AccountRole> label="Роль" options={[{ value: 'client', label: 'Клиент' }, { value: 'trainer', label: 'Тренер', trainer: true }]}
          value={role} onChange={setRole} disabled={busy} />
      </>}
      <Action label="Далее" tone="primary" busy={busy}
        disabled={cannotSend || !validEmail || !!sendWait || (register && name.trim().length < 2)} onPress={submitContact} />
      {!!sendWait && <Copy kind="muted">Повторите через {sendWait} с.</Copy>}
      {register && <View style={styles.stack}>
        <Copy kind="muted">Нажимая «Далее», вы соглашаетесь на обработку персональных данных.</Copy>
        <Action href={(Platform.OS === 'web' ? '/legal/personal-data.html' : session.origin + '/legal/personal-data.html') as Href}
          newWindow label="Политика обработки персональных данных" tone="accent" appearance="list" />
      </View>}
    </>}
    {step === 'code' && <>
      <CodeField testID="account-code" value={code} onChange={setCode} editable={!cannotSend && !expired && !blocked && !verifyWait}
        error={!!error || expired} onSubmit={submitCode} />
      {expired && !error && <Copy kind="error">Код истёк. Запросите новый код.</Copy>}
      {!!verifyWait && <Copy kind="muted">Подтверждение через {verifyWait} с.</Copy>}
      {sendWait ? <AccessCountdown seconds={sendWait} /> : <Action label="Отправить код снова" tone="accent" appearance="list"
        disabled={cannotSend} onPress={() => void send({ kind: 'resend', contact, purpose })} />}
      <Action label="Изменить email" tone="accent" appearance="list" disabled={busy} onPress={changeEmail} />
      {register && <Action label="Пропустить" tone="quiet" appearance="list" disabled={cannotSend} onPress={() => setSkip(true)} />}
    </>}
    {step === 'password' && <>
      <PasswordField label={register ? 'Пароль' : 'Новый пароль'} testID="account-password" autoComplete="new-password" maxLength={32}
        value={password} onChangeText={setPassword} editable={!busy} />
      <PasswordField label="Повторите пароль" testID="account-password-repeat" autoComplete="new-password" maxLength={32} value={repeat}
        onChangeText={setRepeat} invalid={mismatched} editable={!busy} onSubmitEditing={submitPassword} />
      {mismatched && <Copy kind="error">Пароли не совпадают.</Copy>}
      <Action label={register ? 'Продолжить' : 'Сохранить'} tone="primary" busy={busy}
        disabled={cannotSend || !!confirmWait || !passwordPattern.test(password) || password !== repeat} onPress={submitPassword} />
      {!!confirmWait && <Copy kind="muted">Повторите через {confirmWait} с.</Copy>}
    </>}
    {!online && <AccessNotice error>{offline}</AccessNotice>}
    {error && online && !check && <AccessNotice error>{error}</AccessNotice>}
    {skip && <AccessSheet title="Пропустить подтверждение email?" close={() => setSkip(false)}>
      <Copy kind="muted">Без подтверждённого email для входа понадобится пароль. Адрес можно подтвердить позже.</Copy>
      <Action label="Всё равно пропустить" tone="primary" disabled={cannotSend} onPress={() => { setSkip(false); setStep('password'); }} />
      <Action label="Вернуться к подтверждению" onPress={() => setSkip(false)} />
    </AccessSheet>}
    {check && <AccessSheet title="Проверка безопасности" close={() => setCheck(undefined)}>
      <AccessNotice error>{error}</AccessNotice>
      <Action label="Повторить проверку" tone="primary" disabled={cannotSend} onPress={() => void send(check)} />
      <Action label="Отмена" onPress={() => setCheck(undefined)} />
    </AccessSheet>}
  </AccessForm>;
}
