import { File } from 'expo-file-system';
import { MeasurementError, type PhotoPicker } from '../data/measurements';
import { privatePreview } from './progress-photo-memory';

export { privatePreview };
const pick = (mime: string): PhotoPicker => async (signal) => {
  if (signal.aborted) return;
  // UIDocumentPicker uses asCopy; the result is a private temporary copy, not the original.
  let result: File | File[];
  try { result = await File.pickFileAsync(undefined, mime); }
  catch (error) {
    if (signal.aborted || (error && typeof error === 'object' && 'code' in error && error.code === 'ERR_FILE_PICKING_CANCELLED')) return;
    throw new MeasurementError('picker');
  }
  if (Array.isArray(result)) throw new MeasurementError('picker');
  const dispose = () => { try { result.delete(); } catch { /* OS owns cleanup of the temporary picker copy. */ } };
  if (signal.aborted) { dispose(); return; }
  return { file: result, dispose };
};
export const pickProgressPhoto = pick('image/*');
export const pickExerciseGif = pick('image/gif');
