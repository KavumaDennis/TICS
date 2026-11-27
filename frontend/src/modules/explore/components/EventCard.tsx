/**
 * EventCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Reusable event card using FallbackImage and Ionicons (no emojis, no hardcoded
 * fake weather).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import { View, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Event } from '@/src/modules/explore/types';
import { formatDateRange, truncateText } from '@/src/modules/explore/utils';
import { SafeText } from '@/src/components/responsive/SafeText';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import { TrendingBadge } from '@/src/modules/explore/components/TrendingBadge';

interface EventCardProps {
  event: Event;
  onPress: (event: Event) => void;
  onCoordinatePress?: (event: Event) => void;
  onSavePress?: (event: Event) => void;
  isSaved?: boolean;
  compact?: boolean;
  showDistance?: boolean;
  distance?: number;
}

export function EventCard({
  event,
  onPress,
  onCoordinatePress,
  onSavePress,
  isSaved = false,
  compact = false,
  showDistance = false,
  distance,
}: EventCardProps) {
  const imageUrl = event.images?.[0]?.url || null;
  const dateRange = formatDateRange(event.startDate, event.endDate);
  const locationText = [event.venue?.name, event.city, event.country].filter(Boolean).join(', ');

  if (compact) {
    return (
      <TouchableOpacity
        className="w-[160] h-[200] rounded-[17px] overflow-hidden mr-2.5 bg-[#121332]"
        onPress={() => onPress(event)}
        activeOpacity={0.85}
      >
        <FallbackImage uri={imageUrl} className="w-full h-full" resizeMode="cover" />
        <View className="absolute bottom-1 left-1 right-1 p-2.5 bg-[#0a0b1e]/85 border border-tics-amber/40 rounded-2xl">
          <SafeText className="text-white text-sm font-sharetech" numberOfLines={1}>
            {event.title}
          </SafeText>
          <SafeText className="text-slate-300 text-[11px] font-sharetech mt-0.5" numberOfLines={1}>
            {[event.city, event.country].filter(Boolean).join(', ') || 'Location TBC'}
          </SafeText>
          <View className="flex-row items-center gap-1 mt-0.5">
            <Ionicons name="calendar-outline" size={10} color="#93C5FD" />
            <SafeText className="text-slate-300 text-[10px] font-sharetech" numberOfLines={1}>
              {dateRange}
            </SafeText>
          </View>
        </View>
        {event.trending && (
          <View className="absolute top-2 right-2">
            <TrendingBadge type="trending" size="small" />
          </View>
        )}
      </TouchableOpacity>
    );
  }

  return (
    <TouchableOpacity
      className="mb-4 rounded-3xl overflow-hidden bg-white/[0.05] border border-white/12"
      onPress={() => onPress(event)}
      activeOpacity={0.9}
    >
      <View className="relative">
        <FallbackImage uri={imageUrl} className="w-full h-[180]" resizeMode="cover" />
        {event.category ? (
          <View className="absolute top-3 left-3 bg-[#3B82F6]/90 rounded-full px-2.5 py-1">
            <SafeText className="text-white text-[10px] font-sharetech uppercase">
              {event.category}
            </SafeText>
          </View>
        ) : null}
        {event.trending && (
          <View className="absolute top-3 right-3">
            <TrendingBadge type="trending" size="small" />
          </View>
        )}
      </View>

      <View className="p-4">
        <SafeText className="text-tics-text text-lg font-sharetech" numberOfLines={1}>
          {event.title}
        </SafeText>

        {locationText ? (
          <View className="flex-row items-center gap-1.5 mt-1.5">
            <Ionicons name="location-outline" size={14} color="#94A3B8" />
            <SafeText className="text-tics-muted font-sharetech text-[12px] flex-1" numberOfLines={1}>
              {locationText}
            </SafeText>
          </View>
        ) : null}

        <View className="flex-row items-center gap-4 mt-2">
          <View className="flex-row items-center gap-1.5">
            <Ionicons name="calendar-outline" size={14} color="#60A5FA" />
            <SafeText className="text-slate-300 font-sharetech text-[12px]">{dateRange}</SafeText>
          </View>
          {showDistance && distance !== undefined && (
            <View className="flex-row items-center gap-1">
              <Ionicons name="navigate-outline" size={13} color="#94A3B8" />
              <SafeText className="text-slate-400 font-sharetech text-[12px]">
                {distance.toFixed(1)} km
              </SafeText>
            </View>
          )}
        </View>

        {(event.shortDescription || event.description) ? (
          <SafeText className="text-tics-muted font-sharetech text-[13px] mt-2 leading-5" numberOfLines={2}>
            {truncateText(event.shortDescription || event.description, 110)}
          </SafeText>
        ) : null}

        {(onCoordinatePress || onSavePress) && (
          <View className="flex-row items-center gap-2 mt-3.5">
            {onCoordinatePress && (
              <TouchableOpacity
                className="flex-1 bg-tics-amber/35 border border-tics-amber/35 rounded-full py-3.5 items-center flex-row justify-center gap-1.5"
                onPress={() => onCoordinatePress(event)}
              >
                <Ionicons name="navigate-outline" size={15} color="#FFFFFF" />
                <SafeText className="text-white text-[13px] font-sharetech">Coordinate Journey</SafeText>
              </TouchableOpacity>
            )}
            {onSavePress && (
              <TouchableOpacity
                className="w-11 h-11 rounded-full bg-white/10 border border-white/15 items-center justify-center"
                onPress={() => onSavePress(event)}
              >
                <Ionicons
                  name={isSaved ? 'bookmark' : 'bookmark-outline'}
                  size={18}
                  color={isSaved ? '#22C55E' : '#F8FAFC'}
                />
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    </TouchableOpacity>
  );
}
