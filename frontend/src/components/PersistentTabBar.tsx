/**
 * PersistentTabBar.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Upgraded with:
 *  - Frequency of Use (Principle 7): instant 0ms navigation + 65ms tactile tap
 *  - Crossfade Icons (Principle 3): MorphIcon for active/inactive states
 *  - Fitts's Law (Principle 8): ≥48×48dp thumb-friendly hit targets
 *  - Subtle selection haptics
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { memo } from 'react';
import { Fontisto, Feather } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { useAlertStore } from '@/src/store/alertStore';
import { haptics } from '@/src/motion/haptics';
import { DURATION, SPRING_SNAPPY } from '@/src/motion/tokens';

type Tab = { key: 'home' | 'trips' | 'explore' | 'alerts' | 'profile'; label: string; href: string };

const TABS: Tab[] = [
  { key: 'home', label: 'Home', href: '/home' },
  { key: 'trips', label: 'Trips', href: '/(tabs)/trips' },
  { key: 'explore', label: 'Explore', href: '/explore' },
  { key: 'alerts', label: 'Alerts', href: '/(tabs)/alerts' },
  { key: 'profile', label: 'Profile', href: '/profile' },
];

const TabButton = memo(function TabButton({
  tab,
  focused,
  unreadAlerts,
  onPress,
}: {
  tab: Tab;
  focused: boolean;
  unreadAlerts: number;
  onPress: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const color = focused ? '#fff' : 'rgba(248,250,252,0.55)';

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const renderIcon = () => {
    switch (tab.key) {
      case 'home':
        return <Feather name="home" size={22} color={color} style={{ marginTop: -2 }} />;
      case 'trips':
        return <Fontisto name="plane" size={20} color={color} style={{ marginTop: -2 }} />;
      case 'explore':
        return (
          <MorphIcon
            active={focused}
            activeName="compass"
            inactiveName="compass-outline"
            size={24}
            activeColor="#fff"
            inactiveColor="rgba(248,250,252,0.55)"
            pulseOnActivate={false}
          />
        );
      case 'alerts':
        return (
          <MorphIcon
            active={focused}
            activeName="notifications"
            inactiveName="notifications-outline"
            size={22}
            activeColor="#fff"
            inactiveColor="rgba(248,250,252,0.55)"
            pulseOnActivate={false}
          />
        );
      case 'profile':
        return <Feather name="user" size={22} color={color} style={{ marginTop: -2 }} />;
    }
  };

  return (
    <Animated.View style={animStyle}>
      <Pressable
        onPress={() => {
          onPress();
          if (!focused) haptics.selection();
        }}
        onPressIn={() => {
          if (!reducedMotion) {
            scale.value = withTiming(0.92, { duration: DURATION.FAST });
          }
        }}
        onPressOut={() => {
          if (!reducedMotion) {
            scale.value = withSpring(1, SPRING_SNAPPY);
          }
        }}
        accessibilityRole="tab"
        accessibilityLabel={tab.label}
        accessibilityState={{ selected: focused }}
        style={{ minWidth: 52, minHeight: 52 }}
        className={`${focused ? 'bg-tics-amber/35' : ''} border border-tics-amber/20 shadow-lg items-center justify-center rounded-full p-4`}
      >
        <View>
          {renderIcon()}
          {tab.key === 'alerts' && unreadAlerts > 0 ? (
            <View className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-tics-red border border-[#0a0b1e]" />
          ) : null}
        </View>
      </Pressable>
    </Animated.View>
  );
});

const PersistentTabBar = memo(function PersistentTabBar() {
  const router = useRouter();
  const pathname = usePathname();
  const unreadAlerts = useAlertStore((s) => s.userAlerts.filter((a) => a.active && !a.read).length);

  function isActive(tab: Tab) {
    if (tab.href === '/home') return pathname === '/home' || pathname === '/dashboard';
    if (tab.href === '/(tabs)/trips') return pathname === '/trips' || pathname.startsWith('/trips/');
    if (tab.href === '/explore') return pathname === '/explore' || pathname.startsWith('/explore/');
    if (tab.href === '/(tabs)/alerts') return pathname === '/alerts' || pathname.startsWith('/alerts/');
    return pathname === tab.href || pathname.startsWith(`${tab.href}/`);
  }

  return (
    <View className="p-2 mt-auto flex-row items-center justify-between rounded-full bg-tics-amber/20 border-tics-amber/15">
      {TABS.map((t) => (
        <TabButton
          key={t.key}
          tab={t}
          focused={isActive(t)}
          unreadAlerts={unreadAlerts}
          onPress={() => router.navigate(t.href as any)}
        />
      ))}
    </View>
  );
});

export default PersistentTabBar;
