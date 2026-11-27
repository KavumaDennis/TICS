/**
 * JourneyFeedScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Dedicated Journey Feed screen with tabs: For You, Trending, Nearby, Weekend,
 * Alerts. Combines events, recommendations, weather, travel advisories,
 * popular destinations, and nearby attractions.
 * Uses dark theme matching TICS app UI.
 * Responsive - no text overflow, cards stay within bounds.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useJourneyFeed } from '@/src/modules/explore/hooks/useJourneyFeed';
import { useExploreAnalytics } from '@/src/modules/explore/hooks/useExploreAnalytics';
import { FeedCardSkeleton } from '@/src/modules/explore/components/LoadingSkeleton';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import { ExploreService } from '@/src/modules/explore/services';
import type { JourneyFeedItem, Destination } from '@/src/modules/explore/types';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useAlertModal } from '@/src/components/AlertModal';
import {
  FilterChip,
  HeaderIconButton,
  ScreenHeader,
  StateView,
} from '@/src/components/ui/TicsPrimitives';

/* ── Types ──────────────────────────────────────────────────────────────────── */

interface JourneyFeedScreenProps {
  onNavigateToDestination: (destination: Destination) => void;
  onCoordinateJourney: (destination: Destination) => void;
  onBack: () => void;
}

type FeedTab = 'for_you' | 'trending' | 'nearby' | 'weekend' | 'alerts';

interface TabConfig {
  key: FeedTab;
  label: string;
  icon: string;
}

/* ── Constants ──────────────────────────────────────────────────────────────── */

const TABS: TabConfig[] = [
  { key: 'for_you', label: 'For You', icon: 'heart-outline' },
  { key: 'trending', label: 'Trending', icon: 'trending-up-outline' },
  { key: 'nearby', label: 'Nearby', icon: 'location-outline' },
  { key: 'weekend', label: 'Weekend', icon: 'sunny-outline' },
  { key: 'alerts', label: 'Alerts', icon: 'warning-outline' },
];

const TYPE_COLORS: Record<string, string> = {
  trending_destination: '#FF6B6B',
  popular_event: '#6C5CE7',
  weather_alert: '#FDCB6E',
  travel_advisory: '#E17055',
  weekend_escape: '#00B894',
  recommended_experience: '#0984E3',
  for_you: '#FD79A8',
  trending_near_you: '#00CEC9',
  seasonal_pick: '#A29BFE',
};

/* ── Screen ─────────────────────────────────────────────────────────────────── */

export function JourneyFeedScreen({
  onNavigateToDestination,
  onCoordinateJourney,
  onBack,
}: JourneyFeedScreenProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<FeedTab>('for_you');
  const { items, loading, refreshing, hasMore, refresh, loadMore } = useJourneyFeed();
  const analytics = useExploreAnalytics();
  const { modal: alertModal, showAlert } = useAlertModal();

  const handleItemPress = useCallback((item: JourneyFeedItem) => {
    analytics.trackFeedItemViewed(item.id, item.type);
    if (item.eventId) {
      router.push(`/explore/event/${item.eventId}`);
      return;
    }
    if (item.destinationId) {
      onNavigateToDestination({ id: item.destinationId, name: item.title } as Destination);
    }
  }, [analytics, onNavigateToDestination, router]);

  const handleCoordinate = useCallback(async (item: JourneyFeedItem) => {
    analytics.trackCoordinateJourney(item.destinationId, item.title);

    if (!item.destinationId) {
      showAlert(
        'Journey Unavailable',
        'This update is not linked to a destination, so there is nothing to coordinate yet.',
        [{ text: 'OK', style: 'primary' }],
      );
      return;
    }

    try {
      const result = await ExploreService.getDestinationById(item.destinationId);
      if (result.data) {
        onCoordinateJourney(result.data);
        return;
      }
    } catch (err) {
      console.warn('[JourneyFeedScreen] Failed to load destination for coordinate:', err);
    }

    showAlert(
      'Journey Unavailable',
      'We could not load this destination’s details. Open it first, then coordinate the journey from there.',
      [{ text: 'OK', style: 'primary' }],
    );
  }, [analytics, onCoordinateJourney, showAlert]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (activeTab === 'for_you') return item.type === 'for_you' || item.type === 'recommended_experience';
      if (activeTab === 'trending') return item.type === 'trending_destination' || item.type === 'popular_event' || item.type === 'trending_near_you';
      if (activeTab === 'nearby') return item.type === 'trending_near_you';
      if (activeTab === 'weekend') return item.type === 'weekend_escape' || item.type === 'seasonal_pick';
      if (activeTab === 'alerts') return item.type === 'weather_alert' || item.type === 'travel_advisory';
      return true;
    });
  }, [items, activeTab]);

  /* ── Render Feed Card ────────────────────────────────────────────────── */

  const renderFeedCard = useCallback(({ item }: { item: JourneyFeedItem }) => {
    const typeColor = item.badge?.color || TYPE_COLORS[item.type] || '#3B82F6';
    const rawBadgeLabel = typeof item.badge === 'string' ? item.badge : item.badge?.label;
    const badgeLabel =
      rawBadgeLabel && rawBadgeLabel.trim().length > 0
        ? rawBadgeLabel.replace(/^\s*[^a-zA-Z0-9]+/, '').trim() || 'Trending'
        : 'Trending';
    return (
      <TouchableOpacity
        className="mx-4 mt-4 rounded-2xl bg-white/[0.06] border border-white/[0.12] overflow-hidden"
        onPress={() => handleItemPress(item)}
        activeOpacity={0.9}
      >
        <View style={{ position: 'relative' }}>
          <FallbackImage
            uri={item.imageUrl}
            style={{ width: '100%', height: 168 }}
            resizeMode="cover"
          />
          {item.badge && (
            <View
              className="absolute top-2.5 left-2.5 flex-row items-center gap-1 rounded-full px-2.5 py-1"
              style={{ backgroundColor: typeColor }}
            >
              <Ionicons name="flame" size={11} color="#FFFFFF" />
              <SafeText className="text-white text-[10px] font-sharetech">{badgeLabel}</SafeText>
            </View>
          )}
        </View>
        <View className="p-3.5">
          <SafeText className="text-tics-text text-base mb-1 font-sharetech" numberOfLines={2} ellipsizeMode="tail">{item.title}</SafeText>
          <SafeText className="text-slate-400 text-[13px] leading-[18px] mb-3 font-sharetech" numberOfLines={3} ellipsizeMode="tail">{item.description}</SafeText>
          <TouchableOpacity
            className="bg-tics-amber/40 border border-tics-amber/35 rounded-full py-2.5 items-center flex-row justify-center gap-1.5"
            onPress={() => handleCoordinate(item)}
          >
            <Ionicons name="compass-outline" size={15} color="#FFFFFF" />
            <SafeText className="text-white text-[13px] font-sharetech px-1" numberOfLines={1} ellipsizeMode="tail">
              {item.cta.label || 'Coordinate Journey'}
            </SafeText>
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
    );
  }, [handleItemPress, handleCoordinate]);

  /* ── Loading State ───────────────────────────────────────────────────── */

  if (loading && !items.length) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader title="Journey Feed" subtitle="Curated travel updates" onBack={onBack} />
        <FeedCardSkeleton />
      </View>
    );
  }

  /* ── Main Render ─────────────────────────────────────────────────────── */

  return (
    <View className="flex-1 bg-[#0a0b1e]">
      <ScreenHeader
        title="Journey Feed"
        subtitle={`${filteredItems.length} update${filteredItems.length === 1 ? '' : 's'}`}
        onBack={onBack}
        rightActions={
          <HeaderIconButton
            icon="refresh-outline"
            onPress={refresh}
            accessibilityLabel="Refresh journey feed"
          />
        }
      />

      <View className="border-b border-white/[0.08]">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8, gap: 8 }}
        >
          {TABS.map((tab) => (
            <FilterChip
              key={tab.key}
              label={tab.label}
              icon={tab.icon as keyof typeof Ionicons.glyphMap}
              active={activeTab === tab.key}
              onPress={() => setActiveTab(tab.key)}
            />
          ))}
        </ScrollView>
      </View>

      <FlatList
        data={filteredItems}
        renderItem={renderFeedCard}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="#3B82F6" />
        }
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        ListFooterComponent={
          hasMore ? (
            <View className="py-4 items-center">
              <ActivityIndicator size="small" color="#3B82F6" />
            </View>
          ) : null
        }
        ListEmptyComponent={
          !loading ? (
            <StateView
              icon="newspaper-outline"
              title="No feed items for this tab"
              message="Try another tab or refresh to discover new travel updates."
              actionLabel={activeTab !== 'for_you' ? 'Show For You' : 'Refresh'}
              onAction={activeTab !== 'for_you' ? () => setActiveTab('for_you') : refresh}
            />
          ) : null
        }
      />
      {alertModal}
    </View>
  );
}