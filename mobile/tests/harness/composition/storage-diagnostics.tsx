import { Platform } from 'react-native';
import { runStorageContract } from '../../storage/contract';
import { runHistoryContract } from '../../storage/history-contract';
import { runPilotContract } from '../../storage/pilot-contract';
import { driver } from '../../storage/driver';
import { runSyncContract } from '../../sync/contract';
import { createTabFixture } from '../../sync/tab-fixture';
import { localDiagnostics } from '../data/storage-diagnostics';
import StorageDiagnosticsScreen from '../features/storage-diagnostics/screen';
import { openLocalStorage } from '../../../src/platform/local-storage';

const dependencies = {
  ...localDiagnostics(openLocalStorage),
  storageChecks: () => runStorageContract(driver),
  historyChecks: () => runHistoryContract(driver),
  pilotChecks: () => runPilotContract(driver),
  syncChecks: () => runSyncContract(driver),
  mountTabFixture: Platform.OS === 'web' ? () => {
    globalThis.dopafitSyncTab = createTabFixture(openLocalStorage);
    return () => { globalThis.dopafitSyncTab = undefined; };
  } : undefined,
};

export default function StorageDiagnostics() {
  return <StorageDiagnosticsScreen dependencies={dependencies} />;
}
