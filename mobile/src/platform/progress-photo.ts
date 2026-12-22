import { MeasurementError, type PhotoPicker } from '../data/measurements';

export { privatePreview } from './progress-photo-memory';
export const pickProgressPhoto: PhotoPicker = async () => { throw new MeasurementError('picker'); };
export const pickExerciseGif: PhotoPicker | undefined = undefined;
