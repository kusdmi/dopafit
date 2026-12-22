import type { AccountRole, VerifiedProfile } from './session-api';

export type Purpose = 'register' | 'password_reset';
export type AccountCommand = { kind: 'register'; email: string; full_name: string; role: AccountRole; invite_code?: string; personal_data_consent: boolean }
  | { kind: 'verifyRegistration'; email: string; code: string }
  | { kind: 'completeRegistration'; email: string; registration_token: string; password: string }
  | { kind: 'resend'; contact: string; purpose: Purpose }
  | { kind: 'requestReset'; contact: string }
  | { kind: 'verifyReset'; contact: string; code: string }
  | { kind: 'confirmReset'; verification_token: string; new_password: string };

export type AccountIssue = 'offline' | 'unavailable' | 'unknown_outcome' | 'retired' | 'captcha_unavailable' | 'captcha_failed'
  | 'verification_code_expired' | 'verification_attempts_exceeded' | 'invalid_verification_code' | 'invalid_verification_token'
  | 'personal_data_consent_required' | 'invalid_new_password' | 'invalid_registration_token' | 'verification_failed';
export type AccountReply = { status: number; issue?: AccountIssue; retryAfterSeconds?: number; expiresInSeconds?: number;
  verificationToken?: string; registrationToken?: string };

export type OnboardingInput = { gender: NonNullable<VerifiedProfile['gender']>; birth_date: string; height: number; weight: number; clients_per_month?: number | null };
export type OnboardingProfile = VerifiedProfile & { role: AccountRole };
export type OnboardingResult = 'unavailable' | 'invalid' | 'uncertain' | 'pending' | 'retired' | 'saved';
