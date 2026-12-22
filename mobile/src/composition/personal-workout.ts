import { randomUUID } from 'expo-crypto';
import { authApi } from '../data/api/auth-api';
import type { SessionApi } from '../data/session-api';
import { apiOrigin } from '../platform/api-origin';
import { AccountCalendar } from '../data/account-calendar';
import { HomeDashboard } from '../data/home-dashboard';
import { AccountCalendarApi } from '../data/api/account-calendar-api';
import { HomeDashboardApi } from '../data/api/home-dashboard-api';
import { accountSettingsApi } from '../data/api/account-settings-api';
import { AccountSettings } from '../data/account-settings';
import { MeasurementsApi } from '../data/api/measurements-api';
import { ProgramsApi, ReceivedProgramsApi } from '../data/api/programs-api';
import { TrainerClientApi } from '../data/api/trainer-client-api';
import { TrainerWorkspaceApi } from '../data/api/trainer-workspace-api';
import { ProgramEditorApi } from '../data/api/program-editor-api';
import { WorkoutReads } from '../data/api/workout-reads';
import { WorkoutApi } from '../data/api/workout-api';
import { Measurements } from '../data/measurements';
import { OfflineWorkoutFlow } from '../data/offline-workout';
import { ProgramQueries } from '../data/programs/queries';
import { receivedScope } from '../data/programs/models';
import { TrainerClientFlow } from '../data/trainer-client';
import { TrainerWorkspace } from '../data/trainer-workspace';
import { ProgramEditor } from '../data/programs/editor';
import { Session, type LocalAccess } from '../data/session';
import { openLocalStorage } from '../platform/local-storage';
import { firstLaunch } from '../platform/first-launch';
import { pickExerciseGif, pickProgressPhoto } from '../platform/progress-photo';
import { openProgramStorage } from '../platform/read-models';
import { exportWorkoutSummary } from '../platform/workout-summary-export';
import { initialInstallSnapshot, installSnapshot, promptAppInstall, subscribeInstall } from '../platform/app-install';
import { readPushPermission } from '../platform/push-device';
import { copy, referralQr } from '../platform/referral-sharing';

const settingsDevice = { subscribeInstall, installSnapshot, initialInstallSnapshot, promptInstall: promptAppInstall,
  readPushPermission, copy, referralQr };

export async function openPersonalWorkout(api: SessionApi = authApi(apiOrigin()), PersonalPrograms = ProgramsApi) {
  const storage = await openProgramStorage();
  const session = new Session(api, storage.sessionStorage);
  const clock = { randomUUID, now: () => Date.now() };
  const openPrograms = (access: LocalAccess) => new ProgramQueries(access, storage.bind(access), () => {
    const auth = session.authorization(access.owner);
    return auth ? { current: auth.canSend, source: new PersonalPrograms(auth, clock) } : undefined;
  });
  const openReceived = (access: LocalAccess) => new ProgramQueries(access, storage.bind(access, receivedScope), () => {
    const auth = session.authorization(access.owner);
    return auth ? { current: auth.canSend, source: new ReceivedProgramsApi(auth, clock) } : undefined;
  }, clock.now, receivedScope);
  const openWorkout = (access: LocalAccess) => {
    const received = openReceived(access);
    const own = openPrograms(access);
    return OfflineWorkoutFlow.open(session, access, storage.bind, {
      ...clock, openStorage: openLocalStorage, transport: (auth) => new WorkoutApi(auth), reads: (auth) => new WorkoutReads(auth),
      refreshOwnProgram: (id) => own.download(id),
      received: { store: storage.bind(access, receivedScope), refresh: (id) => received.download(id) },
    });
  };
  const openConnections = (access: LocalAccess) => new TrainerClientFlow(access, () => {
    const auth = session.authorization(access.owner);
    return auth ? { owner: auth.owner, current: auth.canSend, source: new TrainerClientApi(auth) } : undefined;
  }, () => session.snapshot().online, storage.bind(access).checkSelection);
  const openTrainerWorkspace = (access: LocalAccess) => new TrainerWorkspace(access, () => {
    const auth = session.authorization(access.owner);
    return auth ? { owner: auth.owner, current: auth.canSend, source: new TrainerWorkspaceApi(auth) } : undefined;
  }, storage.bind(access).checkSelection);
  const openEditor = (access: LocalAccess, queries: ProgramQueries, flow: OfflineWorkoutFlow) => {
    const store = storage.bind(access);
    return new ProgramEditor(access, () => {
      const auth = session.authorization(access.owner);
      return auth ? { current: auth.canSend, source: new ProgramEditorApi(auth, clock) } : undefined;
    }, () => session.snapshot().online, { coordinate: store.withProgramNetwork,
      withSelection: store.withPilotSelection, checkSelection: store.checkSelection, removeConfirmedProgram: store.removeConfirmedProgram,
      invalidateAdmission: store.invalidateAdmission, activeDays: async (id) =>
        (await flow.drafts()).filter((row) => row.programId === id).map((row) => row.day), refreshCatalog: async (id) => {
        const result = await queries.refreshCatalog();
        if (result !== 'saved') return result;
        return (await queries.list())?.entries.some((entry) => entry.id === id) ? 'saved' : 'unavailable';
      } }, randomUUID, pickExerciseGif);
  };
  const openMeasurements = (access: LocalAccess) => new Measurements(access, () => {
    const auth = session.authorization(access.owner);
    return auth ? { current: auth.canSend, source: new MeasurementsApi(auth) } : undefined;
  }, storage.bind(access).checkSelection, pickProgressPhoto, randomUUID);
  const openAccountSettings = (access: LocalAccess) => {
    const store = storage.bind(access);
    return new AccountSettings(access, session, () => {
      const auth = session.authorization(access.owner);
      if (!auth) return;
      return { owner: auth.owner, canSend: auth.canSend, source: accountSettingsApi(auth, async (start) => {
        const { request } = await store.withPilotSelection(async () => {
          // Permission and CAPTCHA can outlive an owner switch in another tab.
          await store.checkSelection();
          if (!auth.canSend()) throw new Error('settings-permit-retired');
          const request = start();
          void request.catch(() => undefined);
          return { request };
        });
        return request;
      }) };
    }, store.checkSelection);
  };
  const openAccountCalendar = (access: LocalAccess) => new AccountCalendar(access, () => {
    const auth = session.authorization(access.owner);
    return auth ? { current: auth.canSend, source: new AccountCalendarApi(auth) } : undefined;
  }, storage.bind(access).checkSelection);
  const openHomeDashboard = (access: LocalAccess) => {
    const store = storage.bind(access);
    return new HomeDashboard(access, () => {
      const auth = session.authorization(access.owner);
      return auth ? { current: auth.canSend, source: new HomeDashboardApi(auth) } : undefined;
    }, store.checkSelection, store);
  };
  return { session, firstLaunch, settingsDevice, exportWorkoutSummary, openAccountCalendar, openHomeDashboard, openAccountSettings, openPrograms, openReceived, openConnections, openTrainerWorkspace, openEditor, openWorkout, openMeasurements,
    close: async () => { session.dispose(); await storage.close(); } };
}
