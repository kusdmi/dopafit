import { Slot } from 'expo-router';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { Platform } from 'react-native';

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Manrope400: require('../assets/fonts/manrope-400.ttf'),
    Manrope500: require('../assets/fonts/manrope-500.ttf'),
    Manrope700: require('../assets/fonts/manrope-700.ttf'),
    Manrope800: require('../assets/fonts/manrope-800.ttf'),
  });
  if (Platform.OS !== 'web' && !loaded && !error) return null;
  return (
    <>
      <StatusBar style="auto" />
      <Slot />
    </>
  );
}
