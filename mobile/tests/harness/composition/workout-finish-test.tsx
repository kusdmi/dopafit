import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Platform } from 'react-native';
import { createAuthApi } from '../../../src/data/api/auth-api';
import { WorkoutApi } from '../../../src/data/api/workout-api';
import { Session, type LocalAccess } from '../../../src/data/session';
import { WorkoutFinishFlow, workoutDatabaseName } from '../data/workout-finish';
import { WorkoutHistoryQuery, type LoadWorkoutHistory } from '../../../src/data/workout-history';
import WorkoutFinishTestScreen from '../features/workout-finish-test/screen';
import { openExistingLocalStorage, openLocalStorage } from '../../../src/platform/local-storage';
import { sessionStorage } from '../../../src/platform/session-storage';
import { readLocalProgramIds } from '../../../src/platform/read-models/history-catalog';

const origin = `http://${Platform.OS === 'android' ? '10.0.2.2' : '127.0.0.1'}:8114`;

export default function WorkoutFinishTest() {
  const [wiring] = useState(() => {
    const session = new Session(createAuthApi(origin), sessionStorage);
    const openWorkout = (access: LocalAccess) => WorkoutFinishFlow.open(session, access, {
      openStorage: openLocalStorage, randomUUID, bindWorkout: (auth) => new WorkoutApi(auth),
    });
    const loadHistory: LoadWorkoutHistory = async (access) => {
      if (!WorkoutHistoryQuery.isCurrent(session, access)) return;
      const storage = await openExistingLocalStorage(workoutDatabaseName, access.owner);
      if (!storage) return WorkoutHistoryQuery.isCurrent(session, access) ? { rows: [] } : undefined;
      const query = new WorkoutHistoryQuery(session, access, storage, readLocalProgramIds);
      let rows;
      try { rows = await query.list(); }
      finally { await storage.close(); }
      if (rows && query.isCurrent()) return { rows, withCatalog: query.withCatalog(rows) };
    };
    return { session, openWorkout, loadHistory };
  });
  return <WorkoutFinishTestScreen {...wiring} />;
}
