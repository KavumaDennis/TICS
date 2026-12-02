/**
 * TrendingBadge.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Semantic badge component for trending, event, popular, and featured status
 * using Ionicons (zero decorative emojis).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { type ComponentProps } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeText } from '@/src/components/responsive/SafeText';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

interface TrendingBadgeProps {
  type?: 'trending' | 'event' | 'popular' | 'featured';
  size?: 'small' | 'medium';
}

const BADGE_CONFIG: Record<string, { bgColor: string; icon: IoniconName; label: string }> = {
  trending: { bgColor: 'bg-orange-500/90', icon: 'flame-outline', label: 'Trending' },
  event: { bgColor: 'bg-[#3B82F6]/90', icon: 'calendar-outline', label: 'Event' },
  popular: { bgColor: 'bg-emerald-600/90', icon: 'star-outline', label: 'Popular' },
  featured: { bgColor: 'bg-purple-600/90', icon: 'sparkles-outline', label: 'Featured' },
};

export function TrendingBadge({ type = 'trending', size = 'small' }: TrendingBadgeProps) {
  const config = BADGE_CONFIG[type] ?? BADGE_CONFIG.trending;
  const isSmall = size === 'small';

  return (
    <View
      className={`${config.bgColor} rounded-full ${isSmall ? 'px-2 py-0.5' : 'px-2.5 py-1'} flex-row items-center gap-1 max-w-full`}
    >
      <Ionicons name={config.icon} size={isSmall ? 10 : 12} color="#FFFFFF" />
      <SafeText
        numberOfLines={1}
        className={`text-white ${isSmall ? 'text-[10px]' : 'text-xs'} font-sharetech shrink`}
      >
        {config.label}
      </SafeText>
    </View>
  );
}
