import { BlurTargetView as ExpoBlurTargetView, BlurView as ExpoBlurView, type BlurViewProps } from 'expo-blur';
import type { ComponentProps, ComponentRef, ComponentType, Ref, RefObject } from 'react';
import type { View } from 'react-native';

// expo-blur 58.0.6 resolves transitive React types that infer never for RN 0.88
// function-component refs. Adapt that declaration at the package boundary;
// both native components still receive the same real View handle at runtime.
type Target = ComponentRef<typeof View>;
export const BlurTargetView = ExpoBlurTargetView as ComponentType<
  Omit<ComponentProps<typeof ExpoBlurTargetView>, 'ref'> & { ref?: Ref<Target> }>;
export const BlurView = ExpoBlurView as ComponentType<
  Omit<BlurViewProps, 'blurTarget'> & { blurTarget?: RefObject<Target | null> }>;
