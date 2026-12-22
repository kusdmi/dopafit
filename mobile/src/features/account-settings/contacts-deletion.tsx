import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import type { AccountProfile, ContactType } from '../../data/account-settings';
import { PasswordField } from '../workout-mvp/access-ui';
import { HomeSheet } from '../workout-mvp/home-ui';
import { Action, Card, Copy, Field, Status, styles, usePalette } from '../workout-mvp/ui';
import { SettingsCodeSheet, SettingsGlyph } from './settings-ui';
import { useSettings } from './shared';

export function useCodeRequest(busy: boolean) {
  const pending = useRef<AbortController | undefined>(undefined);
  const [at, setAt] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => () => { pending.current?.abort(); pending.current = undefined; }, []);
  useEffect(() => {
    if (at <= Date.now()) return;
    const interval = setInterval(() => {
      tick((n) => n + 1);
      if (at <= Date.now()) clearInterval(interval);
    }, 500);
    return () => clearInterval(interval);
  }, [at]);
  async function request(work: (signal: AbortSignal) => Promise<void>) {
    if (busy || pending.current || at > Date.now()) return;
    const abort = new AbortController();
    pending.current = abort;
    try { await work(abort.signal); }
    finally { if (pending.current === abort) pending.current = undefined; }
  }
  return { request, delay: (seconds: number) => setAt(Date.now() + Math.min(86400, Math.max(60, seconds)) * 1_000),
    wait: Math.max(0, Math.ceil((at - Date.now()) / 1_000)) };
}

export function ContactsScreen({ user }: { user: AccountProfile['user'] }) {
  return <><Copy kind="section">Контакты</Copy><Contact type="email" user={user} /><Contact type="phone" user={user} /></>;
}

function Contact({ type, user }: { type: ContactType; user: AccountProfile['user'] }) {
  const { run, busy, clearFeedback } = useSettings();
  const { request, delay, wait } = useCodeRequest(busy);
  const [value, setValue] = useState(user[type] ?? '');
  const [delivery, setDelivery] = useState<{ target: string; expires: number; change: boolean }>();
  const [code, setCode] = useState('');
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [editing, setEditing] = useState(false);
  const email = type === 'email';
  const normalized = email ? value.trim().toLowerCase() : value.trim();
  const valid = email ? /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized) : /^\+\d{10,15}$/.test(normalized);
  const verified = email ? user.email_verified : user.phone_verified;
  const same = normalized === (user[type] ?? '');
  const title = email ? 'Email' : 'Телефон';
  async function send(change: boolean, target?: string) {
    await request(async (signal) => {
      const result = await run({ kind: 'contactRequest', type, value: change ? target : undefined, signal });
      if (signal.aborted) return;
      if (result.kind === 'codeSent' && result.delivery.contact === target) {
        setDelivery({ target, change, expires: Date.now() + result.delivery.expires_in_seconds * 1_000 });
        setCode(''); delay(60);
      } else if (result.kind === 'uncertain' || (result.kind === 'rejected' && result.status === 429)) {
        setDelivery({ target: target!, change, expires: 0 }); setCode('');
        delay(result.kind === 'rejected' ? result.retryAfter : 60);
      }
    });
  }
  const expired = !!delivery?.expires && Date.now() >= delivery.expires;
  return <Card>
    <Copy kind="heading">{title}</Copy>
    <View style={styles.row}>
      <Copy>{user[type] || (email ? 'Email не указан' : 'Телефон не указан')}</Copy>
      {user[type] && <Status tone={verified ? 'success' : 'warning'}>{verified ? 'Подтверждён' : 'Не подтверждён'}</Status>}
    </View>
    {delivery && <SettingsCodeSheet title={email ? delivery.change ? 'Подтвердите новый email' : 'Подтверждение email' : 'Подтверждение телефона'}
      hint={delivery.expires ? `Код отправлен на ${delivery.target}` : `Введите код для ${delivery.target}, если он пришёл.`}
      inputLabel={`Код для ${title}`} value={code} onChange={setCode} expired={expired} wait={wait}
      submitLabel={`Подтвердить ${title}`} submit={() => {
        if (delivery.expires && Date.now() >= delivery.expires) return;
        setCode('');
        void run({ kind: 'contactConfirm', type, target: delivery.target, change: delivery.change, code });
      }} resend={() => void send(delivery.change, delivery.target)}
      close={() => { setDelivery(undefined); setCode(''); }} />}
    {editing ? <>
      <Field label={email ? 'Новый email' : 'Новый телефон'} autoCapitalize="none" autoCorrect={false} keyboardType={email ? 'email-address' : 'phone-pad'}
        value={value} maxLength={255} onChangeText={(text) => { setValue(text); setConfirmRemoval(false); }} editable={!busy} />
      {verified ? <Action label={`Запросить код для нового ${title}`} tone="primary" disabled={busy || !valid || same || !!wait}
        onPress={() => void send(true, normalized)} />
        : <Action label={`Сохранить ${title}`} tone="primary" disabled={busy || !valid || same}
          onPress={() => void run({ kind: 'contactPatch', type, value: normalized })} />}
      <Action label="Отмена" disabled={busy} onPress={() => { clearFeedback(); setEditing(false); }} />
    </> : <>
      <Action label={email ? user.email ? 'Изменить email' : 'Указать email' : user.phone ? 'Изменить телефон' : 'Указать телефон'}
        disabled={busy} onPress={() => { clearFeedback(); setValue(user[type] ?? ''); setEditing(true); }} />
      {user[type] && !verified && <Action label={email ? 'Подтвердить email' : 'Подтвердить телефон'} disabled={busy || !!wait}
        onPress={() => void send(false, user[type]!)} />}
      {!email && user.phone && !verified && <Action label="Удалить телефон" tone="danger" disabled={busy} onPress={() => setConfirmRemoval(true)} />}
      {confirmRemoval && <HomeSheet title="Удалить телефон?" busy={busy} close={() => setConfirmRemoval(false)}>
        <Action label="Подтвердить удаление телефона" tone="danger" disabled={busy}
          onPress={() => void run({ kind: 'contactPatch', type: 'phone', value: null })} />
        <Action label="Отмена" disabled={busy} onPress={() => setConfirmRemoval(false)} />
      </HomeSheet>}
    </>}
  </Card>;
}

export function DeleteAccountScreen() {
  const { run, busy } = useSettings();
  const c = usePalette();
  const { request, delay, wait } = useCodeRequest(busy);
  const [stage, setStage] = useState<'warning' | 'confirm' | 'code' | 'password'>('warning');
  const [value, setValue] = useState('');
  const [expires, setExpires] = useState(0);
  function start() {
    void request(async (signal) => {
      const result = await run({ kind: 'deleteRequest', signal });
      if (signal.aborted) return;
      if (result.kind === 'deletionChallenge') {
        setStage(result.confirmation); setValue('');
        setExpires(result.expiresIn ? Date.now() + result.expiresIn * 1_000 : 0);
        if (result.confirmation === 'code') delay(60);
      } else if (result.kind === 'rejected' && result.status === 429) {
        setStage('code'); setExpires(0); delay(result.retryAfter);
      } else {
        setStage('warning');
        if (result.kind === 'uncertain') delay(60);
      }
    });
  }
  const expired = expires > 0 && Date.now() >= expires;
  const reset = () => { setStage('warning'); setValue(''); setExpires(0); };
  function confirm(confirmation: 'password' | 'code') {
    if (expires > 0 && Date.now() >= expires) return;
    setValue('');
    void run({ kind: 'deleteConfirm', confirmation, value });
  }
  return <>
    {stage !== 'password' && <Card>
      <SettingsGlyph name="trash" color={c.danger} />
      <Copy kind="section">Удаление необратимо</Copy>
      <Copy kind="muted">Аккаунт и ваши данные будут удалены. Восстановить их после удаления нельзя.</Copy>
    </Card>}
    {stage !== 'password' && <Action label="Удалить аккаунт" tone="danger" disabled={busy || stage !== 'warning'}
      onPress={() => setStage('confirm')} />}
    {stage === 'confirm' && <HomeSheet title="Удалить аккаунт?" busy={busy} close={() => setStage('warning')}>
      <Copy>После подтверждения восстановить данные будет невозможно.</Copy>
      <Action label="Начать удаление" tone="danger" disabled={busy || !!wait} onPress={start} />
      <Action label="Отмена" disabled={busy} onPress={() => setStage('warning')} />
    </HomeSheet>}
    {stage === 'code' && <SettingsCodeSheet title="Подтвердите удаление аккаунта" inputLabel="Код для удаления"
      hint="Введите код, отправленный на подтверждённый контакт." value={value} onChange={setValue} expired={expired} wait={wait}
      submitLabel="Подтвердить удаление аккаунта" submit={() => confirm('code')} resend={start} close={reset} danger />}
    {stage === 'password' && <>
      <Copy kind="muted">Подтвердите удаление паролем от аккаунта.</Copy>
      <PasswordField label="Пароль для удаления" autoComplete="current-password" value={value} onChangeText={setValue} editable={!busy} />
      <Action label="Подтвердить удаление аккаунта" tone="danger" disabled={busy || !value} onPress={() => confirm('password')} />
      <Action label="Отмена" disabled={busy} onPress={reset} />
    </>}
    {stage === 'warning' && wait > 0 && <Copy kind="muted">Новый запрос через {wait} с.</Copy>}
  </>;
}
