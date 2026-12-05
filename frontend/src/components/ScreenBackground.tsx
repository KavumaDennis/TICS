import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

type Variant = 'blue' | 'slate' | 'green' | 'purple' | 'alerts' | 'recommendations';

/**
 * Translucent category tint overlays that sit above the global blended
 * AppBackgroundLayer without covering the ambient navy-blue gradient grain.
 */
const VARIANT_OVERLAYS: Record<Variant, readonly [string, string, string] | null> = {
  blue: null,
  slate: ['rgba(10, 11, 30, 0.25)', 'rgba(18, 16, 24, 0.35)', 'rgba(10, 11, 30, 0.25)'] as const,
  green: ['rgba(10, 11, 30, 0.18)', 'rgba(15, 36, 25, 0.38)', 'rgba(10, 11, 30, 0.18)'] as const,
  purple: ['rgba(10, 11, 30, 0.18)', 'rgba(26, 16, 51, 0.38)', 'rgba(10, 11, 30, 0.18)'] as const,
  alerts: ['rgba(10, 10, 20, 0.22)', 'rgba(20, 8, 16, 0.36)', 'rgba(10, 10, 20, 0.22)'] as const,
  recommendations: ['rgba(6, 8, 20, 0.20)', 'rgba(5, 24, 16, 0.36)', 'rgba(4, 14, 8, 0.20)'] as const,
};

export default function ScreenBackground({
  children,
  variant = 'blue',
}: PropsWithChildren<{ variant?: Variant }>) {
  const overlay = VARIANT_OVERLAYS[variant];
  if (!overlay) {
    return <View style={{ flex: 1, backgroundColor: 'transparent' }}>{children}</View>;
  }
  return (
    <LinearGradient colors={overlay} style={{ flex: 1 }}>
      {children}
    </LinearGradient>
  );
}
