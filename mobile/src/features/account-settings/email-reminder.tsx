import { useEffect, useRef, useState } from 'react';
import type { AccountProfile, AccountSettings } from '../../data/account-settings';
import { AccessCountdown, AccessNotice, AccessSheet, CodeField } from '../workout-mvp/access-ui';
import { Action, Copy } from '../workout-mvp/ui';
import { useCodeRequest } from './contacts-deletion';
import { settingsError } from './shared';

export function EmailReminder({ account, available }: { account: AccountSettings; available: boolean }) {
  const [user, setUser] = useState<AccountProfile['user']>();
  const [closed, setClosed] = useState(false);
  const [expiresAt, setExpiresAt] = useState<number>();
  const [expired, setExpired] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef(false);
  const { request, delay, wait } = useCodeRequest(busy);
  useEffect(() => {
    if (!available || closed) return;
    let live = true;
    void account.read('profile').then((profile) => { if (live && profile) setUser(profile.user); });
    return () => { live = false; };
  }, [account, available, closed]);
  useEffect(() => {
    setExpired(false);
    if (!expiresAt || closed) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [closed, expiresAt]);

  if (!available || closed || !user || user.email_verified || !account.access.isCurrent()) return null;
  const email = user.email;
  const deadline = user.verification_deadline_at ? Date.parse(user.verification_deadline_at) : NaN;
  const days = Math.ceil((deadline - Date.now()) / 86_400_000);
  const close = () => { if (!lock.current) { setClosed(true); setCode(''); } };

  function send() {
    if (!email || lock.current) return;
    void request(async (signal) => {
      lock.current = true; setBusy(true); setError(undefined);
      try {
        const result = await account.write({ kind: 'contactRequest', type: 'email', signal });
        if (signal.aborted || !account.access.isCurrent()) return;
        if (result.kind === 'codeSent' && result.delivery.contact === email) {
          setExpiresAt(Date.now() + result.delivery.expires_in_seconds * 1_000);
          setCode(''); delay(60);
        } else if (result.kind === 'uncertain' || (result.kind === 'rejected' && result.status === 429)) {
          setExpiresAt(0); delay(result.kind === 'rejected' ? result.retryAfter : 60);
          setError(result.kind === 'uncertain' ? 'Отправка кода не подтверждена. Проверьте почту.' : settingsError(result));
        } else setError(settingsError(result) ?? 'Не удалось запросить код.');
      } finally { lock.current = false; setBusy(false); }
    });
  }

  async function confirm(digits: string) {
    if (!email || lock.current || (!!expiresAt && Date.now() >= expiresAt)) return;
    lock.current = true; setBusy(true); setError(undefined);
    try {
      const result = await account.write({ kind: 'contactConfirm', type: 'email', target: email, change: false, code: digits });
      if (!account.access.isCurrent()) return;
      if (result.kind === 'saved') { setClosed(true); setCode(''); }
      else if (result.kind === 'uncertain') {
        const profile = await account.read('profile');
        if (profile?.user.email_verified) { setClosed(true); setCode(''); }
        else setError(settingsError(result));
      } else setError(settingsError(result) ?? 'Не удалось подтвердить email.');
      setCode('');
    } finally { lock.current = false; setBusy(false); }
  }

  return <AccessSheet title={email ? 'Подтвердите email' : 'Добавьте email'} close={close}>
    {error && <AccessNotice error>{error}</AccessNotice>}
    {!email ? <>
      <Copy kind="muted">Добавьте адрес для входа по коду и восстановления пароля.</Copy>
      <Action href={{ pathname: '/workout/account', params: { section: 'contacts' } }} label="Указать email" tone="primary" onPress={close} />
    </> : expiresAt === undefined ? <>
      <Copy kind="muted">Подтвердите адрес, чтобы получать коды для входа и восстанавливать пароль.</Copy>
      {Number.isFinite(days) && days > 0 && <Copy kind="muted">{'Осталось дней: ' + days}</Copy>}
      <Action label="Подтвердить сейчас" tone="primary" busy={busy} onPress={send} />
    </> : <>
      <Copy kind="muted">{'Код для подтверждения: ' + email}</Copy>
      <CodeField value={code} onChange={setCode} error={!!error || expired} editable={!busy && !expired} onSubmit={(digits) => void confirm(digits)} />
      {expired && <AccessNotice error>Срок действия кода истёк.</AccessNotice>}
      {wait ? <AccessCountdown seconds={wait} /> : <Action label="Отправить код снова" tone="accent" appearance="list" disabled={busy} onPress={send} />}
    </>}
    <Action label="Позже" disabled={busy} onPress={close} />
  </AccessSheet>;
}
