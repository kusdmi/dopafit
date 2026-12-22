import { File } from 'expo-file-system';
import { MeasurementError, type PhotoPicker } from '../data/measurements';

export { privatePreview } from './progress-photo-memory';
const pickImage = (mimeTypes: string): PhotoPicker => async (signal) => {
  if (signal.aborted) return;
  try {
    const picked = await File.pickFileAsync({ mimeTypes });
    if (picked.canceled || signal.aborted) return;
    // Android returns a document reference. Leave the user's original file in place.
    return { file: picked.result, dispose() {} };
  } catch {
    if (!signal.aborted) throw new MeasurementError('picker');
  }
};
export const pickProgressPhoto = pickImage('image/*');
export const pickExerciseGif = pickImage('image/gif');
