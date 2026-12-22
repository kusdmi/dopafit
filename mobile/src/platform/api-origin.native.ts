import { requireNativeApiOrigin } from '../data/api/http';

export function apiOrigin(): string {
  return requireNativeApiOrigin(process.env.EXPO_PUBLIC_API_ORIGIN);
}
