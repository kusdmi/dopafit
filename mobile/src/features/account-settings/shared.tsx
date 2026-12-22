import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { AccountCommand, AccountSettings, InstallState, SettingsDevice, SettingsOutcome, SettingsReadback, SettingsReadModels } from '../../data/account-settings';
import { Action, Card, Copy, Loading } from '../workout-mvp/ui';

export type AccountRoute = { account: AccountSettings; online: boolean; authorized: boolean; preference?: string;
  onTheme(theme: string): void; onLocalTheme?(theme: string): void; onLogout?(): void; settingsDevice?: SettingsDevice; install?: InstallState };
export const AccountRouteContext = createContext<AccountRoute | null>(null);
export type SettingsRoute = AccountRoute & { settingsDevice: SettingsDevice; install: InstallState };
type Actions = SettingsRoute & { version: number; busy: boolean; codeRetryAt: number; readback?: SettingsReadback; error?: string;
  showErrorInSheet(show: boolean): void;
  run(command: AccountCommand): Promise<SettingsOutcome>; clearFeedback(): void };
export const SettingsContext = createContext<Actions | null>(null);
export function useSettings() {
  const settings = useContext(SettingsContext);
  if (!settings) throw new Error('Account settings must have an owner scope');
  return settings;
}

type Key = keyof SettingsReadModels;
export function ServerRead<K extends Key>({ name, id = '', children, fallback }: {
  name: K; id?: string; children(value: SettingsReadModels[K]): ReactNode; fallback?: ReactNode;
}) {
  const { account, version, readback } = useSettings();
  const [retry, setRetry] = useState(0);
  // Remount forms only after a new usable server snapshot. Late reads do not seed a new draft.
  return <Read key={`${name}:${id}:${version}:${retry}`} account={account} name={name} id={id}
    initial={readback?.get(name, id)} retry={() => setRetry((n) => n + 1)} fallback={fallback}>{children}</Read>;
}

function Read<K extends Key>({ account, name, id, initial, retry, children, fallback }: {
  account: AccountSettings; name: K; id: string; initial?: SettingsReadModels[K]; retry(): void; children(data: SettingsReadModels[K]): ReactNode; fallback?: ReactNode;
}) {
  // Capture the readback only at mount; an unrelated write beginning on this screen
  // must not discard the currently displayed GET result.
  const [seed] = useState(() => initial);
  const [result, setResult] = useState<{ data?: SettingsReadModels[K] } | undefined>(() => seed === undefined ? undefined : { data: seed });
  useEffect(() => {
    if (seed !== undefined) return;
    let live = true;
    void account.read(name, id).then((data) => { if (live && account.access.isCurrent()) setResult({ data }); });
    return () => { live = false; };
  }, [account, name, id, seed]);
  if (!account.access.isCurrent()) return null;
  if (!result) return <><Loading label="Читаем данные аккаунта…" />{fallback}</>;
  return result.data === undefined ? <><Card><Copy kind="error">Не удалось прочитать данные с сервера.</Copy>
    <Action label="Перечитать данные" onPress={retry} /></Card>{fallback}</> : children(result.data);
}

const byReason = {
  invalid_password: 'Текущий пароль неверен.', invalid_new_password: 'Новый пароль не соответствует требованиям.',
  email_confirmation_required: 'Сначала подтвердите email.', password_required: 'Сначала задайте пароль.',
  invalid_verification_code: 'Неверный код.', verification_code_expired: 'Срок действия кода истёк. Запросите новый.',
  verification_attempts_exceeded: 'Лимит попыток исчерпан. Запросите новый код.', captcha_failed: 'Проверка CAPTCHA не пройдена.',
};
export function settingsError(result: SettingsOutcome) {
  if (result.kind === 'uncertain') return 'Сервер не подтвердил действие. Данные будут перечитаны. Проверьте результат перед повтором.';
  if (result.kind === 'offline') return 'Без сети изменения не отправляются.';
  if (result.kind === 'unavailable') return 'Действие недоступно. Проверьте подключение, сессию или CAPTCHA.';
  if (result.kind !== 'rejected') return;
  if (result.reason) return byReason[result.reason];
  switch (result.status) {
    case 401: return 'Сессия больше не подтверждена.';
    case 403: return 'Сервер не разрешил действие.';
    case 404: return 'Данные больше недоступны.';
    case 409: return 'Данные изменились. Перечитайте их перед повтором.';
    case 429: return result.retryAfter > 0 ? `Слишком много запросов. Повторите не ранее чем через ${result.retryAfter} с.` : 'Слишком много запросов. Попробуйте позже.';
    default: return 'Сервер отклонил запрос. Проверьте введённые данные.';
  }
}
