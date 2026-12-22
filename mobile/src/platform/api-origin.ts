/** Called after mounting; importing this module during static export is safe. */
export function apiOrigin(): string {
  if (typeof window === 'undefined') throw new Error('Browser API origin unavailable');
  return window.location.origin;
}
