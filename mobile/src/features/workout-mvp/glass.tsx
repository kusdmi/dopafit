import { BlurView } from './blur';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { createContext, useContext, useEffect, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { usePalette, useThemeMode } from './theme';

export const GlassTarget = createContext<RefObject<ComponentRef<typeof View> | null> | null>(null);

export function GlassSurface({ children, style, clear = false, matte = false }: {
  children: ReactNode; style?: StyleProp<ViewStyle>; clear?: boolean; matte?: boolean;
}) {
  const palette = usePalette();
  const theme = useThemeMode();
  const target = useContext(GlassTarget);
  const [reduceTransparency, setReduceTransparency] = useState(true);
  useEffect(() => {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
    let subscribed = true;
    const accessibility = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency);
    void AccessibilityInfo.isReduceTransparencyEnabled().then((enabled) => {
      if (subscribed) setReduceTransparency(enabled);
    }).catch(() => {});
    return () => { subscribed = false; accessibility.remove(); };
  }, []);

  const iosGlass = !matte && !reduceTransparency && Platform.OS === 'ios'
    && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
  const androidGlass = !matte && !reduceTransparency && Platform.OS === 'android' && Number(Platform.Version) >= 31 && target;
  const borderColor = iosGlass || androidGlass ? palette.glassStroke : palette.divider;
  const borderRadius = StyleSheet.flatten(style)?.borderRadius;
  return <View style={[styles.surface, { borderColor, backgroundColor: iosGlass || androidGlass ? undefined : palette.surface }, style]}>
    {iosGlass && <GlassView pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius }]}
      colorScheme={theme} tintColor={palette.glassIOS} glassEffectStyle={clear ? 'clear' : 'regular'} />}
    {androidGlass && <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <BlurView style={StyleSheet.absoluteFill} blurTarget={target} blurMethod="dimezisBlurViewSdk31Plus"
        tint={theme} intensity={65} blurReductionFactor={3} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.glassAndroid }]} />
    </View>}
    {children}
  </View>;
}

const styles = StyleSheet.create({
  surface: { borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
});
