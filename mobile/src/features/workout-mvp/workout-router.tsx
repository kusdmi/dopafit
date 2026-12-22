import { Navigator, Slot } from 'expo-router';
import { createContext, useContext, type ReactNode } from 'react';
import type { WorkoutHostProps } from './navigation';

const FrameOutlet = createContext<WorkoutHostProps['renderFrame'] | null>(null);

export function workoutTabSettings(_anchor: string): { anchor: string } | undefined { return undefined; }

export function WorkoutRouter({ children }: { children: ReactNode }) {
  return <Navigator>{children}</Navigator>;
}

export function WorkoutHost({ renderFrame }: WorkoutHostProps) {
  return <FrameOutlet.Provider value={renderFrame}><Slot /></FrameOutlet.Provider>;
}

export function WorkoutTab() {
  const renderFrame = useContext(FrameOutlet);
  // The navigator must stay mounted while its Frame displays the sign-in form.
  return <Navigator>{renderFrame?.(<Slot />)}</Navigator>;
}
