import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, type TextInput } from 'react-native';
import type { Session } from '../../data/session';
import { AccessCountdown, AccessForm, AccessNotice, AccessSheet, CodeField, PasswordField } from './access-ui';
import { Action, Copy, Field, useScrollToTop } from './ui';

type Snapshot = ReturnType<Session['snapshot']>;
type Method = 'password' | 'code';
const messages = {
  credentials: 'Неверный email или пароль.',
  password_or_challenge: 'Неверный пароль или подтверждение истекло. Повторите пароль или начните вход заново.',
  invalid_code: 'Неверный код.',
  expired: 'Код или подтверждение истекли. Получите новый код.',
  attempts_exceeded: 'Слишком много неверных попыток. Получите новый код.',
  rate_limited: 'Слишком много запросов. Дождитесь окончания таймера.',
  captcha_unavailable: 'Проверка «Я не робот» обязательна и недоступна здесь. Если она не загружается, попробуйте в поддерживаемом браузере.',
  captcha_failed: 'Проверка «Я не робот» не пройдена. Попробуйте ещё раз.',
  unavailable: 'Не удалось связаться с сервером или завершить запрос. Попробуйте ещё раз.',
  verification_failed: 'Не удалось подтвердить сессию. Войдите заново.',
} satisfies Record<NonNullable<NonNullable<Snapshot['signIn']>['error']>, string>;

export function SignIn({ session, state, seed, recover, notice, back }: {
  session: Session; state: Snapshot; seed?: { email?: string; byCode?: boolean };
  recover?(): void; notice?: string; back?(): void;
}) {
  const [method, setMethod] = useState<Method>(seed?.byCode ? 'code' : 'password');
  const [email, setEmail] = useState(seed?.email ?? '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [checkClosed, setCheckClosed] = useState(false);
  const [resendAttempt, setResendAttempt] = useState(false);
  const [noticeVisible, setNoticeVisible] = useState(!!notice);
  const [, tick] = useState(0);
  const passwordInput = useRef<ComponentRef<typeof TextInput>>(null);
  const scrollToTop = useScrollToTop();
  const step = state.signIn?.step;
  const busy = state.phase === 'login';
  const enteringCode = step?.kind === 'code' || step?.kind === 'code_after_password';
  const passwordAfterCode = step?.kind === 'password_after_code';
  const needsPassword = passwordAfterCode || (!step && method === 'password');
  const secondFactor = step?.kind === 'code_after_password' || passwordAfterCode;
  const error = state.signIn?.error;
  const contact = email.trim();
  const codeRequestAt = step ? undefined : session.codeRequestAt(contact, method);
  const sendAt = Math.max(state.retryAt ?? 0, codeRequestAt ?? 0);
  const now = Date.now();
  const seconds = (until?: number) => Math.max(0, Math.ceil(((until ?? 0) - now) / 1_000));
  const sendWait = seconds(sendAt);
  const verifyWait = seconds(state.signIn?.verifyAt);
  const resendWait = enteringCode ? Math.max(sendWait, seconds(step.resendAt)) : 0;
  const expired = enteringCode && (step.expired === true || now >= step.expiresAt);
  const retryWait = enteringCode ? verifyWait : sendWait;
  const activeError = expired && (!error || error === 'invalid_code') ? 'expired' : error;
  const security = activeError === 'captcha_unavailable' || activeError === 'captcha_failed';
  useEffect(() => { scrollToTop(); }, [step?.kind, method, scrollToTop]);
  useEffect(() => { if (step?.kind === 'code_after_password') setPassword(''); }, [step?.kind]);
  useEffect(() => {
    const deadlines = [sendAt, state.signIn?.verifyAt, ...(enteringCode ? [step.expiresAt, step.resendAt] : [])];
    if (!deadlines.some((until) => until && until > Date.now())) return;
    const timer = setInterval(() => {
      tick((n) => n + 1);
      if (!deadlines.some((until) => until && until > Date.now())) clearInterval(timer);
    }, 500);
    return () => clearInterval(timer);
  }, [sendAt, state.signIn?.verifyAt, step, enteringCode]);

  function reset(next = method) {
    session.cancelSignIn();
    setMethod(next);
    setPassword('');
    setCode('');
    setCheckClosed(false);
    setResendAttempt(false);
  }

  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact);
  const invalidEmail = !!contact && !validEmail;
  const disabled = !state.online || busy || sendWait > 0 || (!step && !validEmail) || (needsPassword && !password);
  function submitCode(digits: string) {
    if (!state.online || busy || expired || verifyWait || session.snapshot().phase !== 'idle') return;
    Keyboard.dismiss();
    void session.verifyCode(digits);
    setCode('');
  }
  function submit() {
    if (disabled || session.snapshot().phase !== 'idle') return;
    setCheckClosed(false);
    setResendAttempt(false);
    setNoticeVisible(false);
    Keyboard.dismiss();
    if (passwordAfterCode) void session.completePassword(password);
    else if (needsPassword) void session.login({ contact, password });
    else void session.requestCode(contact);
  }
  function resend() {
    if (!state.online || busy || resendWait > 0) return;
    if (secondFactor) { reset('password'); return; }
    setCheckClosed(false);
    setResendAttempt(true);
    setCode('');
    void session.resendCode();
  }

  const title = enteringCode ? secondFactor ? 'Подтвердите вход кодом' : 'Введите код'
    : passwordAfterCode ? 'Введите пароль' : method === 'password' ? 'Вход по паролю' : 'Вход в DopaFit';
  const hint = enteringCode ? 'Если для этого адреса доступен вход по коду, письмо придёт на ' + contact + '.'
    : passwordAfterCode ? 'Код подтверждён. Введите пароль для ' + contact + '.'
    : method === 'code' ? 'Введите email, чтобы получить код для входа.' : undefined;
  return <AccessForm testID="mvp-sign-in" title={title} hint={hint}
    back={step || busy ? () => reset() : back && (() => { reset(); back(); })}>
    {noticeVisible && notice && !step && <Copy kind="muted">{notice}</Copy>}
    {!step && <>
      <Field label="Email" testID="mvp-contact" placeholder="name@example.com" keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
        autoComplete="email" invalid={invalidEmail || activeError === 'credentials'}
        value={email} onChangeText={(value) => { session.cancelSignIn(); setEmail(value); }} editable={!busy}
        returnKeyType={needsPassword ? 'next' : 'go'} submitBehavior="submit"
        onSubmitEditing={needsPassword ? () => passwordInput.current?.focus() : submit} />
      {invalidEmail && <Copy kind="error">Введите корректный email.</Copy>}
    </>}
    {enteringCode && <CodeField testID="mvp-code" value={code} error={activeError === 'invalid_code' || expired}
      onChange={setCode} editable={state.online && !busy && !expired && !verifyWait} onSubmit={submitCode} />}
    {needsPassword && <PasswordField label="Пароль" testID="mvp-password" inputRef={passwordInput} autoComplete="current-password" value={password}
      invalid={activeError === 'credentials' || activeError === 'password_or_challenge'}
      onChangeText={setPassword} editable={!busy} returnKeyType="go" onSubmitEditing={submit} />}
    {!state.online && <AccessNotice>Нет интернета. Подключитесь к сети, чтобы войти.</AccessNotice>}
    {activeError && !security && (activeError !== 'rate_limited' || Math.max(retryWait, resendWait) > 0)
      && <AccessNotice error>{messages[activeError]}</AccessNotice>}
    {!enteringCode &&
      <Action label={needsPassword ? 'Войти' : 'Получить код'} tone="primary"
        busy={busy} disabled={disabled} onPress={submit} />}
    {enteringCode && (resendWait ? <AccessCountdown seconds={resendWait} /> : <Action label="Отправить код снова" tone="accent"
      appearance="list" disabled={!state.online || busy} onPress={resend} />)}
    {step && !busy && <Action label="Изменить email" tone="accent" appearance={enteringCode ? 'list' : 'button'} onPress={() => reset()} />}
    {step?.kind === 'code' && !busy && <Action label="Войти по паролю" tone="quiet" appearance="list" onPress={() => reset('password')} />}
    {!step && !busy && <>
      {method === 'password' && recover && <Action label="Забыли пароль?" tone="accent" onPress={recover} />}
      <Action label={method === 'password' ? 'Войти по коду' : 'Войти по паролю'} tone={method === 'code' ? 'accent' : 'quiet'}
        onPress={() => reset(method === 'password' ? 'code' : 'password')} />
    </>}
    {retryWait > 0 && <Copy kind="muted">Повторите через {retryWait} с.</Copy>}
    {security && !checkClosed && <AccessSheet title="Проверка безопасности" close={() => setCheckClosed(true)}>
      <AccessNotice error>{messages[activeError]}</AccessNotice>
      <Action label="Повторить проверку" tone="primary" disabled={resendAttempt ? !state.online || busy || resendWait > 0 : disabled}
        onPress={resendAttempt ? resend : submit} />
      <Action label="Отмена" onPress={() => setCheckClosed(true)} />
    </AccessSheet>}
  </AccessForm>;
}
