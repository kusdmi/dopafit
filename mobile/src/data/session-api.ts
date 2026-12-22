import type { AccountCommand, AccountReply, OnboardingInput } from './account';

// Application port. The authorized request is constrained to the verified API origin;
// only the adapter sees the bearer and sends HTTP. JSON is the default body reader.
export interface Credentials {
  readonly access_token: string;
  readonly refresh_token: string;
  readonly token_type?: string;
}

type Status<T = unknown> = { status: number; data?: T };
export type SettingsIssue = 'invalid_password' | 'invalid_new_password' | 'email_confirmation_required' | 'password_required'
  | 'invalid_verification_code' | 'verification_code_expired' | 'verification_attempts_exceeded' | 'captcha_failed';
export type AuthorizedResult<T> = Status<T> & { headers: Headers; reason?: SettingsIssue; clientLimit?: boolean };
export type ResponseReader<T> = (response: Response) => Promise<T>;
export type PasswordLogin = { contact: string; password: string; challenge_token?: string };

export type VerifiedProfile = { gender: 'male' | 'female' | null; birth_date: string | null; clients_per_month: number | null };
export type AccountRole = 'client' | 'trainer';
type Identity = { user: { id: string; email?: string | null; email_verified?: boolean; role?: string } };
export type Me = Identity & { onboarding_completed: boolean; profile?: VerifiedProfile };
export type Authenticated = Identity & { tokens: Credentials };
export type PasswordResult = Authenticated | { two_factor_required: true; challenge_token: string; expires_in_seconds: number };
export type CodeResult = { auth?: Authenticated | null; two_factor_required?: boolean; challenge_token?: string | null };
export type CodeDelivery = { expires_in_seconds: number };
export type AuthIssue = 'captcha_unavailable' | 'captcha_failed' | 'verification_code_expired' | 'verification_attempts_exceeded';
export type SignInReply<T> = Status<T> & { issue?: AuthIssue; retryAfterSeconds?: number };

export interface SessionApi {
  readonly origin: string;
  login(input: PasswordLogin, signal: AbortSignal): Promise<SignInReply<PasswordResult>>;
  requestCode(contact: string, signal: AbortSignal): Promise<SignInReply<CodeDelivery>>;
  verifyCode(input: { contact: string; code: string; challenge_token?: string }): Promise<SignInReply<CodeResult>>;
  account?(input: AccountCommand, signal: AbortSignal): Promise<AccountReply & { auth?: Authenticated }>;
  me(access: string): Promise<Status<Me>>;
  finishOnboarding?(access: string, input: OnboardingInput, signal: AbortSignal): Promise<Status<Me>>;
  refresh(refresh: string): Promise<Status<Credentials>>;
  logout(refresh: string): Promise<Status>;
  accessExpiry(token: string): number;
  request<T>(access: string, path: `/api/v1/${string}`, options: RequestInit, read?: ResponseReader<T>): Promise<AuthorizedResult<T>>;
}
