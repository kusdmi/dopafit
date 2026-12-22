import { useLocalSearchParams, type Href } from 'expo-router';
import HomeScreen from '../../../app/index';
import { Action, Card, Copy, Frame } from '../../../src/features/workout-mvp/ui';
export default function Harness() {
  const { diagnostics } = useLocalSearchParams<{ diagnostics?: string }>();
  if (diagnostics !== '1') return <HomeScreen />;
  return <Frame><Card><Copy kind="title">DopaFit test harness</Copy>
    {/* Expo's generated types describe one selected root, not both. */}
    <Action href={'/storage-diagnostics' as Href} label="Local storage diagnostics (dev)" />
    <Action href={'/workout-finish-test' as Href} label="Offline workout finish (dev)" />
    <Action href={'/programs-read-test' as Href} label="Офлайн-программы (dev)" />
    <Action href={'/offline-workout-test' as Href} label="Офлайн-тренировка (dev)" />
  </Card></Frame>;
}
