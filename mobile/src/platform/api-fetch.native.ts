import { fetch } from 'expo/fetch';

// Expo implements redirect: 'error' natively, but not RequestInit.cache.
// Force a fresh reply and keep auth/API responses out of NSURLCache/OkHttp caches.
export const apiFetch = (url: string, init: RequestInit) => {
  const headers = new Headers(init.headers);
  headers.set('Cache-Control', 'no-cache, no-store');
  return fetch(url, { ...init, headers });
};
