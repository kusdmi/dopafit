import { useEffect, useState } from 'react';
import { OfflineWorkoutPanel } from '../features/offline-workout/panel';
import ProgramsReadScreen, { type WorkoutPanelProps } from '../features/programs-read/screen';
import { Copy, Frame } from '../../../src/features/workout-mvp/ui';
import { openReadOnlyTestWorkout, openTestWorkout } from './api';

async function wire(pilot: boolean) {
  const wiring = await (pilot ? openTestWorkout : openReadOnlyTestWorkout)();
  const WorkoutPanel = (props: WorkoutPanelProps) => <OfflineWorkoutPanel {...props} open={wiring.openWorkout} />;
  return { ...wiring, WorkoutPanel: pilot ? WorkoutPanel : undefined };
}

export default function ProgramsReadTest({ pilot = false }: { pilot?: boolean }) {
  const [wiring, setWiring] = useState<Awaited<ReturnType<typeof wire>>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let mounted: Awaited<ReturnType<typeof wire>> | undefined;
    void wire(pilot).then(async (value) => {
      if (!live) { await value.close(); return; }
      mounted = value;
      setWiring(value);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; void mounted?.close().catch(() => undefined); };
  }, [pilot]);
  if (!wiring) return <Frame><Copy kind={failed ? 'error' : 'body'}>
    {failed ? 'Хранилище программ недоступно.' : 'Открываем хранилище программ…'}
  </Copy></Frame>;
  return <ProgramsReadScreen session={wiring.session} openPrograms={wiring.openPrograms} WorkoutPanel={wiring.WorkoutPanel} />;
}
