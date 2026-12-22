import type { Metadata } from 'expo-router/server';
import { Redirect } from 'expo-router';

export function generateMetadata(): Metadata {
  return { title: 'DopaFit' };
}

export default function HomeScreen() {
  return <Redirect href={{ pathname: '/workout/home', params: { entry: '1' } }} />;
}
