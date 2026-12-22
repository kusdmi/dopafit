import type { PhotoMime } from '../domain/measurements';

export function privatePreview(mime: PhotoMime, bytes: ArrayBuffer) {
  // iOS uses an in-memory data URI, never a saved image or an authenticated network URL.
  const data = new Uint8Array(bytes);
  let binary = '';
  for (let offset = 0; offset < data.length; offset += 8192) binary += String.fromCharCode(...data.subarray(offset, offset + 8192));
  return { uri: `data:${mime};base64,${btoa(binary)}`, dispose() { /* no external resource */ } };
}
