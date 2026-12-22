import { smartCaptcha } from '../../platform/smart-captcha';
import type { AccountIssue, AccountReply } from '../account';
import type { AuthIssue, Authenticated, ResponseReader, SessionApi, SettingsIssue, SignInReply } from '../session-api';
import { bearer, jsonBody, jsonRequest, requireApiOrigin } from './http';
import type { components, paths } from './schema';
import type { Login, LoginResult, Profile } from './types';

type Refresh = paths['/api/v1/auth/refresh']['post'];
export type Tokens = Refresh['responses'][200]['content']['application/json'];
type RefreshBody = Refresh['requestBody']['content']['application/json'];
type LogoutBody = paths['/api/v1/auth/logout']['post']['requestBody']['content']['application/json'];
type CaptchaConfig = paths['/api/v1/auth/captcha-config']['get']['responses'][200]['content']['application/json'];
type RequestCode = paths['/api/v1/auth/login/request-code']['post'];
type VerifyCode = paths['/api/v1/auth/login/verify-code']['post'];

function errorReason(body: unknown): unknown {
  if (body && typeof body === 'object' && 'details' in body && body.details && typeof body.details === 'object'
      && 'reason' in body.details) return body.details.reason;
}

function settingsIssue(body: unknown): SettingsIssue | undefined {
  const reason = errorReason(body);
  if (reason === 'invalid_password' || reason === 'invalid_new_password' || reason === 'email_confirmation_required'
      || reason === 'password_required' || reason === 'invalid_verification_code' || reason === 'verification_code_expired'
      || reason === 'verification_attempts_exceeded' || reason === 'captcha_failed') return reason;
}

function accountIssue(body: unknown): AccountIssue | undefined {
  const reason = errorReason(body);
  if (reason === 'captcha_failed' || reason === 'verification_code_expired' || reason === 'verification_attempts_exceeded'
      || reason === 'invalid_verification_code' || reason === 'invalid_verification_token'
      || reason === 'personal_data_consent_required' || reason === 'invalid_new_password' || reason === 'invalid_registration_token') return reason;
}

function authIssue(body: unknown): AuthIssue | undefined {
  const issue = accountIssue(body);
  if (issue === 'captcha_failed' || issue === 'verification_code_expired' || issue === 'verification_attempts_exceeded') return issue;
}

function retryAfter(headers: Headers) {
  const value = headers.get('Retry-After');
  if (value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
}

export async function captchaSubmit<T>(origin: string, signal: AbortSignal, submit: (token?: string) => Promise<T>): Promise<T | undefined> {
  const config = await jsonRequest<CaptchaConfig>(origin, '/api/v1/auth/captcha-config', { signal });
  if (config.status !== 200 || signal.aborted) return;
  const key = config.data?.site_key;
  if (key === null) return submit();
  if (typeof key !== 'string' || !key.trim()) return;
  const token = await smartCaptcha(key, signal);
  if (token && !signal.aborted) return submit(token);
}

export function authApi(origin: string): SessionApi {
  requireApiOrigin(origin);
  return createAuthApi(origin);
}

/** Transport factory for an already-selected environment. No authority is granted here;
 * Session still verifies /me and binds every permit to its owner and generation. */
export function createAuthApi(origin: string): SessionApi {
  async function post<T>(path: `/api/v1/auth/${string}`, body: object): Promise<SignInReply<T>> {
    // Do not cancel a submitted POST on generation retirement: if it completes
    // with a token pair, Session can revoke it instead of adopting it.
    const { status, data, error, headers } = await jsonRequest<T, AuthIssue | undefined>(origin, path, jsonBody(body), authIssue);
    return { status, data, issue: error, retryAfterSeconds: retryAfter(headers) };
  }

  async function withCaptcha<T>(signal: AbortSignal, submit: (token?: string) => Promise<T>): Promise<T | { status: number; issue: 'captcha_unavailable' }> {
    return await captchaSubmit(origin, signal, submit) ?? { status: 0, issue: 'captcha_unavailable' };
  }

  type Schemas = components['schemas'];
  type AccountPath = 'register' | 'register/verify' | 'set-password' | 'resend-code' | 'password-reset/request' | 'verify-code' | 'password-reset/confirm';
  async function accountPost<T>(path: AccountPath, body: object, read: (data: T | undefined) => Partial<AccountReply> & { auth?: Authenticated } = () => ({})) {
    try {
      const { status, data, error, headers } = await jsonRequest<T, AccountIssue | undefined>(origin, `/api/v1/auth/${path}`, jsonBody(body), accountIssue);
      if (status >= 500) return { status, issue: 'unknown_outcome' as const };
      return { status, issue: error, retryAfterSeconds: retryAfter(headers), ...read(data) };
    } catch { return { status: 0, issue: 'unknown_outcome' as const }; }
  }

  return {
    origin,
    async account(input, signal) {
      // Cancel CAPTCHA/config before dispatch, never throw away a late token pair.
      if (signal.aborted) return { status: 0, issue: 'retired' };
      switch (input.kind) {
        case 'register': {
          const { email, full_name, invite_code, personal_data_consent, role } = input;
          return withCaptcha(signal, (captcha_token) => accountPost<Schemas['RegisterResponse']>('register',
            { email, full_name, invite_code, personal_data_consent, role, captcha_token } satisfies Schemas['RegisterRequest'],
            (data) => ({ expiresInSeconds: data?.expires_in_seconds, registrationToken: data?.registration_token })));
        }
        case 'verifyRegistration': return accountPost<Schemas['AuthResponse']>('register/verify',
          { email: input.email, code: input.code } satisfies Schemas['RegisterVerifyRequest'], (auth) => ({ auth }));
        case 'completeRegistration': return accountPost<Schemas['AuthResponse']>('set-password',
          { registration_token: input.registration_token, password: input.password } satisfies Schemas['SetPasswordRequest'], (auth) => ({ auth }));
        case 'resend': return withCaptcha(signal, (captcha_token) => accountPost('resend-code',
          { contact: input.contact, purpose: input.purpose, captcha_token } satisfies Schemas['ResendCodeRequest']));
        case 'requestReset': return withCaptcha(signal, (captcha_token) => accountPost('password-reset/request',
          { contact: input.contact, captcha_token } satisfies Schemas['PasswordResetRequest']));
        case 'verifyReset': return accountPost<Schemas['VerifyCodeResponse']>('verify-code',
          { contact: input.contact, code: input.code, purpose: 'password_reset' } satisfies Schemas['VerifyCodeRequest'],
          (data) => ({ verificationToken: data?.verification_token }));
        case 'confirmReset': return accountPost('password-reset/confirm',
          { verification_token: input.verification_token, new_password: input.new_password } satisfies Schemas['PasswordResetConfirmRequest']);
      }
    },
    accessExpiry,
    request: async <T>(token: string, path: `/api/v1/${string}`, options: RequestInit, read?: ResponseReader<T>) => {
      const { error, ...result } = await jsonRequest(origin, path, bearer(token, options), (body) => ({
        reason: settingsIssue(body), clientLimit: errorReason(body) === 'client_limit',
      }), read);
      return { ...result, ...error };
    },
    login: (input, signal) => withCaptcha(signal, (captcha_token) => post<LoginResult>('/api/v1/auth/login',
      { ...input, captcha_token } satisfies Login)),
    requestCode: (contact, signal) => withCaptcha(signal, (captcha_token) => post<RequestCode['responses'][200]['content']['application/json']>(
      '/api/v1/auth/login/request-code', { contact, captcha_token } satisfies RequestCode['requestBody']['content']['application/json'])),
    verifyCode: (input) => post<VerifyCode['responses'][200]['content']['application/json']>('/api/v1/auth/login/verify-code',
      input satisfies VerifyCode['requestBody']['content']['application/json']),
    me: (token: string) => jsonRequest<Profile>(origin, '/api/v1/users/me', bearer(token)),
    finishOnboarding: (token, input, signal) => jsonRequest<Profile>(origin, '/api/v1/users/me/onboarding',
      bearer(token, { ...jsonBody(input satisfies Schemas['OnboardingRequest']), signal })),
    refresh: (token: string) => jsonRequest<Tokens>(origin, '/api/v1/auth/refresh',
      jsonBody({ refresh_token: token } satisfies RefreshBody)),
    logout: (token: string) => jsonRequest(origin, '/api/v1/auth/logout',
      jsonBody({ refresh_token: token } satisfies LogoutBody)),
  };
}

// exp is only a *negative* check on a token already verified by /users/me.
// Never use a JWT claim to select an owner or grant authorization.
export function accessExpiry(token: string): number {
  try {
    const [header, payload, signature] = token.split('.');
    if (!header || !payload || !signature) return 0;
    const { exp } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: unknown };
    return typeof exp === 'number' && Number.isSafeInteger(exp * 1000) ? exp * 1000 : 0;
  } catch { return 0; }
}
