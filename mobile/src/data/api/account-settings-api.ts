import type { AccountCommand, MutationReply, SettingsSource } from '../account-settings';
import type { ServerAuthorization } from '../session';
import { registerPushDevice } from '../../platform/push-device';
import { captchaSubmit } from './auth-api';
import { jsonBody } from './http';
import type { components, paths } from './schema';

type S = components['schemas'];
type Path = keyof paths;

export function accountSettingsApi(auth: ServerAuthorization,
  dispatch: <T>(start: () => Promise<T>) => Promise<T>): SettingsSource {
  const send = (path: Path, method: 'POST' | 'PUT' | 'PATCH', body?: object, signal?: AbortSignal) => dispatch(async () => {
    if (signal?.aborted) return 'captcha_unavailable' as const;
    return auth.request<unknown>(path, body ? { ...jsonBody(body), method } : { method });
  });
  const tickets = '/api/v1/support/tickets';
  const get = <T>(path: Path) => auth.request<T>(path, { cache: 'no-store' });
  async function protectedPost(signal: AbortSignal, submit: (token?: string) => Promise<MutationReply>): Promise<MutationReply> {
    let dispatched = false;
    try {
      return await captchaSubmit<MutationReply>(auth.owner.apiEnvironment, signal, async (token) => {
        if (!auth.canSend() || signal.aborted) return 'captcha_unavailable';
        dispatched = true;
        return submit(token);
      }) ?? 'captcha_unavailable';
    } catch (error) {
      if (dispatched) throw error;
      return 'captcha_unavailable';
    }
  }
  return {
    profile: () => get<S['MeWithOnboardingOut']>('/api/v1/users/me'),
    preferences: () => get<S['SettingsOut']>('/api/v1/users/me/settings'),
    notifications: () => get<S['NotificationSettingsOut']>('/api/v1/notifications/settings'),
    subscription: () => get<S['SubscriptionStatusOut']>('/api/v1/subscriptions/status'),
    referrals: () => get<S['ReferralInfoOut']>('/api/v1/referrals/me'),
    tickets: () => get<S['TicketOut'][]>(tickets),
    ticket: (id) => auth.request<S['TicketDetailOut']>(`${tickets}/${id}`),
    async write(command: AccountCommand): Promise<MutationReply> {
      switch (command.kind) {
        case 'profile': {
          const { first_name, last_name, middle_name, gender, birth_date, city, injuries } = command.patch;
          return send('/api/v1/users/me', 'PATCH', { first_name, last_name, middle_name, gender, birth_date, city, injuries } satisfies S['UpdateMeRequest']);
        }
        case 'password': return send('/api/v1/users/me/change-password', 'POST', {
          current_password: command.current, new_password: command.next,
        } satisfies S['ChangePasswordRequest']);
        case 'requestCode': return protectedPost(command.signal, (captcha_token) =>
          send('/api/v1/users/me/login-method/request-code', 'POST', { captcha_token } satisfies S['LoginMethodCodeRequest'], command.signal));
        case 'contactPatch': return send('/api/v1/users/me', 'PATCH', { [command.type]: command.value } satisfies S['UpdateMeRequest']);
        case 'contactRequest': return protectedPost(command.signal, (captcha_token) => command.value
          ? send('/api/v1/users/me/contact/change-request', 'POST', { type: command.type, new_contact: command.value, captcha_token } satisfies S['ContactChangeRequest'], command.signal)
          : send('/api/v1/users/me/contact/verify-request', 'POST', { type: command.type, captcha_token } satisfies S['ContactVerifyRequest'], command.signal));
        case 'contactConfirm': return command.change
          ? send('/api/v1/users/me/contact/change-confirm', 'POST', { type: command.type, code: command.code } satisfies S['ContactChangeConfirmRequest'])
          : send('/api/v1/users/me/contact/verify-confirm', 'POST', { type: command.type, code: command.code } satisfies S['ContactVerifyConfirmRequest']);
        case 'deleteRequest': return protectedPost(command.signal, (captcha_token) =>
          send('/api/v1/users/me/delete-request', 'POST', { captcha_token } satisfies S['DeleteAccountRequest'], command.signal));
        case 'deleteConfirm': return send('/api/v1/users/me/delete-confirm', 'POST',
          { [command.confirmation]: command.value } satisfies S['DeleteAccountConfirmRequest']);
        case 'registerDevice': {
          const registration = await registerPushDevice().catch(() => undefined);
          if (!registration || !auth.canSend()) return 'device_unavailable';
          return send('/api/v1/notifications/push-token', 'POST', registration satisfies S['PushTokenRequest']);
        }
        case 'method': return send('/api/v1/users/me/login-method', 'PUT', {
          method: command.method, code: command.code,
        } satisfies S['SetLoginMethodRequest']);
        case 'theme': return send('/api/v1/users/me/settings', 'PUT', { theme: command.theme } satisfies S['UpdateSettingsRequest']);
        case 'notification': return send('/api/v1/notifications/settings', 'PATCH', {
          [command.key]: command.value,
        } satisfies S['NotificationSettingsUpdate']);
        case 'activate': return send('/api/v1/subscriptions/activate', 'POST');
        case 'autoRenew': return send('/api/v1/subscriptions/auto-renew', 'POST', { enabled: command.enabled } satisfies S['AutoRenewRequest']);
        case 'createTicket': return send(tickets, 'POST', { subject: command.subject, message: command.message } satisfies S['TicketCreateRequest']);
        case 'reply': return dispatch(() => auth.request<unknown>(`${tickets}/${command.ticketId}/replies`, jsonBody({ body: command.body } satisfies S['ReplyCreateRequest'])));
      }
    },
  };
}
