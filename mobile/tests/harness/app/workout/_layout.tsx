import Workout from '../../../../src/composition/workout-mvp';
import { WorkoutRouter } from '../../../../src/features/workout-mvp/workout-router';
import { openTestWorkout } from '../../composition/api';

export default function HarnessWorkout() {
  return <WorkoutRouter><Workout open={openTestWorkout} /></WorkoutRouter>;
}
