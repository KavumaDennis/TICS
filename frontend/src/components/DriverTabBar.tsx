/**
 * DriverTabBar.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Persistent bottom navigation bar for Driver Mode so all 3 Driver screens
 * (Dashboard, Active Ride, Driver Profile) remain visible and accessible even
 * when the driver has no active pickup assigned.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { memo } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';

import { SafeText } from '@/src/components/responsive/SafeText';
import { haptics } from '@/src/motion/haptics';

type DriverTabKey = 'dashboard' | 'assignment' | 'profile';

type DriverTab = {
  key: DriverTabKey;
  label: string;
  href: string;
  activeIcon: keyof typeof Ionicons.glyphMap;
  inactiveIcon: keyof typeof Ionicons.glyphMap;
};

const DRIVER_TABS: DriverTab[] = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    href: '/driver',
    activeIcon: 'speedometer',
    inactiveIcon: 'speedometer-outline',
  },
  {
    key: 'assignment',
    label: 'Active Ride',
    href: '/driver/assignment/active',
    activeIcon: 'navigate',
    inactiveIcon: 'navigate-outline',
  },
  {
    key: 'profile',
    label: 'Profile',
    href: '/driver/onboarding',
    activeIcon: 'person',
    inactiveIcon: 'person-outline',
  },
];

interface DriverTabBarProps {
  activeAssignmentId?: string | null;
  activeCount?: number;
}

const DriverTabBar = memo(function DriverTabBar({
  activeAssignmentId,
  activeCount = 0,
}: DriverTabBarProps) {
  const router = useRouter();
  const pathname = usePathname();

  function isActive(tab: DriverTab) {
    if (tab.key === 'dashboard') {
      return pathname === '/driver' || pathname === '/driver/';
    }
    if (tab.key === 'assignment') {
      return pathname.startsWith('/driver/assignment');
    }
    if (tab.key === 'profile') {
      return pathname.startsWith('/driver/onboarding');
    }
    return false;
  }

  return (
    <View className="mt-2 flex-row items-center justify-between gap-2 rounded-full border border-tics-amber/15 bg-tics-amber/20 p-2">
      {DRIVER_TABS.map((tab) => {
        const focused = isActive(tab);
        const targetHref =
          tab.key === 'assignment' && activeAssignmentId
            ? `/driver/assignment/${activeAssignmentId}`
            : tab.href;

        return (
          <Pressable
            key={tab.key}
            onPress={() => {
              if (!focused) {
                haptics.selection();
                router.replace(targetHref as any);
              }
            }}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: focused }}
            style={{ minHeight: 48 }}
            className={`flex-1 flex-row items-center justify-center gap-2 rounded-full border px-3 py-5 active:opacity-80 ${
              focused
                ? 'border-tics-amber/30 bg-tics-amber/35'
                : 'border-tics-amber/45 bg-transparent'
            }`}
          >
            <View>
              <Ionicons
                name={focused ? tab.activeIcon : tab.inactiveIcon}
                size={18}
                color={focused ? '#ffffff' : '#ffffff'}
              />
              {tab.key === 'assignment' && activeCount > 0 ? (
                <View className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-[#0a0b1e] bg-emerald-400" />
              ) : null}
            </View>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className={`text-[12px] ${focused ? 'text-tics-text' : 'text-tics-text'}`}
              numberOfLines={1}
            >
              {tab.label}
            </SafeText>
          </Pressable>
        );
      })}
    </View>
  );
});

export default DriverTabBar;
