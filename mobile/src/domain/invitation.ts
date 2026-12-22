// Backend-issued referral codes are opaque and case-sensitive. Allow legacy
// short codes, but never decode path separators or accept a destination URL.
export function invitationCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined;
}
export function invitationCodeFromPath(path: string) {
  return invitationCode(/^\/invite\/([^/]+)\/?$/.exec(path)?.[1]);
}
