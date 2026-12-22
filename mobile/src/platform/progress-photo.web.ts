import { MeasurementError, type PhotoPicker } from '../data/measurements';
import { photoMimes, type PhotoMime } from '../domain/measurements';

const pick = (accept: string): PhotoPicker => (signal) => new Promise((resolve, reject) => {
  if (signal.aborted) { resolve(undefined); return; }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.hidden = true;
  const cleanup = () => { signal.removeEventListener('abort', cancel); input.remove(); };
  const cancel = () => { cleanup(); resolve(undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  input.oncancel = cancel;
  input.onchange = () => {
    const file = input.files?.[0];
    cleanup();
    resolve(file && { file, dispose() { /* File owned by the selection only. */ } });
  };
  document.body.append(input);
  try { input.click(); } catch { cleanup(); reject(new MeasurementError('picker')); }
});
export const pickProgressPhoto = pick(photoMimes.join(','));
export const pickExerciseGif = pick('image/gif');

export function privatePreview(mime: PhotoMime, bytes: ArrayBuffer) {
  const uri = URL.createObjectURL(new Blob([bytes], { type: mime }));
  return { uri, dispose: () => URL.revokeObjectURL(uri) };
}
