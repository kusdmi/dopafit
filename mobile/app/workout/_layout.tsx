import { lazy, Suspense } from 'react';
import { Frame, Loading } from '../../src/features/workout-mvp/ui';
import { WorkoutRouter } from '../../src/features/workout-mvp/workout-router';

const Workout = lazy(() => import('../../src/composition/workout-mvp'));

export default function WorkoutLayout() {
  // Keep Expo Router's navigation state even while the owner scope is closed or replaced.
  return <WorkoutRouter>
    <Suspense fallback={<Frame><Loading label="Подготавливаем тренировки…" /></Frame>}>
      <Workout />
    </Suspense>
  </WorkoutRouter>;
}
