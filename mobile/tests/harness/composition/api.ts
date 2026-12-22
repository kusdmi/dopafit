import { Platform } from 'react-native';
import { createAuthApi } from '../../../src/data/api/auth-api';
import { ProgramsApi } from '../../../src/data/api/programs-api';
import { openPersonalWorkout } from '../../../src/composition/personal-workout';

export const testOrigin = `http://${Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1'}:8114`;
export const openTestWorkout = () => openPersonalWorkout(createAuthApi(testOrigin));

// Model a pre-admission download without a test branch in the product client.
class ReadOnlyPrograms extends ProgramsApi {
  override async loadDownload(id: string) {
    const result = await super.loadDownload(id);
    return result.kind === 'available' ? { kind: result.kind, tree: result.tree } : result;
  }
}
export const openReadOnlyTestWorkout = () => openPersonalWorkout(createAuthApi(testOrigin), ReadOnlyPrograms);
