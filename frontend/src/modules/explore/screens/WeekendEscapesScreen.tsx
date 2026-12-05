/**
 * WeekendEscapesScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Weekend Escapes screen in unified TICS dark theme with working filters,
 * sorting, saved place sync, and clean empty/loading states.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useCallback, useMemo } from 'react';
import { View, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useWeekendEscapes } from '@/src/modules/explore/hooks/useWeekendEscapes';
import { DestinationCard } from '@/src/modules/explore/components/DestinationCard';
import { ExploreScreenSkeleton } from '@/src/modules/explore/components/LoadingSkeleton';
import { useSavedPlaces } from '@/src/modules/explore/hooks/useSavedPlaces';
import type { Destination } from '@/src/modules/explore/types';
import { SafeText } from '@/src/components/responsive/SafeText';
import { FilterChip, ScreenHeader, StateView, type IoniconName } from '@/src/components/ui/TicsPrimitives';

interface WeekendEscapesScreenProps {
  onNavigateToDestination: (destination: Destination) => void;
  onCoordinateJourney: (destination: Destination) => void;
  onBack: () => void;
  userLocation?: { lat: number; lng: number };
}

type SortOption = 'distance' | 'rating' | 'popularity';
type FilterOption = 'all' | 'day_trip' | 'weekend' | 'road_trip' | 'adventure';

const FILTER_LABELS: Record<FilterOption, string> = {
  all: 'All',
  day_trip: 'Day Trip',
  weekend: 'Weekend',
  road_trip: 'Road Trip',
  adventure: 'Adventure',
};

function getTypeIcon(type: string): IoniconName {
  switch (type) {
    case 'day_trip': return 'sunny-outline';
    case 'weekend': return 'calendar-outline';
    case 'road_trip': return 'car-outline';
    case 'adventure': return 'compass-outline';
    default: return 'location-outline';
  }
}

export function WeekendEscapesScreen({
  onNavigateToDestination,
  onCoordinateJourney,
  onBack,
  userLocation,
}: WeekendEscapesScreenProps) {
  const { escapes, loading, refresh, loadMore } = useWeekendEscapes(userLocation);
  const { isSaved, toggleSave } = useSavedPlaces();
  const [sortBy, setSortBy] = useState<SortOption>('distance');
  const [filterBy, setFilterBy] = useState<FilterOption>('all');

  const handleDestinationPress = useCallback((destination: Destination) => {
    onNavigateToDestination(destination);
  }, [onNavigateToDestination]);

  const handleCoordinatePress = useCallback((destination: Destination) => {
    onCoordinateJourney(destination);
  }, [onCoordinateJourney]);

  const filteredEscapes = useMemo(() => {
    const valid = escapes.filter((e) => Boolean(e && e.destination));
    const base = filterBy === 'all' ? valid : valid.filter((e) => e.type === filterBy);
    return [...base].sort((a, b) => {
      if (sortBy === 'rating') return (b.destination.rating || 0) - (a.destination.rating || 0);
      if (sortBy === 'popularity') return (b.destination.popularity || 0) - (a.destination.popularity || 0);
      return (a.distance ?? Number.POSITIVE_INFINITY) - (b.distance ?? Number.POSITIVE_INFINITY);
    });
  }, [escapes, filterBy, sortBy]);

  if (loading && !escapes.length) {
    return (
      <View className="flex-1">
        <ScreenHeader title="Weekend Escapes" onBack={onBack} />
        <ExploreScreenSkeleton />
      </View>
    );
  }

  return (
    <View className="flex-1">
      <ScreenHeader
        title="Weekend Escapes"
        subtitle={`${filteredEscapes.length} ${filteredEscapes.length === 1 ? 'escape' : 'escapes'} nearby`}
        onBack={onBack}
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={refresh} tintColor="#3B82F6" />
        }
        contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 32 }}
      >
        {/* Sort Options */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingVertical: 6, gap: 8, alignItems: 'center' }}
        >
          <FilterChip label="Nearest" icon="location-outline" active={sortBy === 'distance'} onPress={() => setSortBy('distance')} />
          <FilterChip label="Top Rated" icon="star-outline" active={sortBy === 'rating'} onPress={() => setSortBy('rating')} />
          <FilterChip label="Popular" icon="trending-up-outline" active={sortBy === 'popularity'} onPress={() => setSortBy('popularity')} />
        </ScrollView>

        {/* Filter Options */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 10, gap: 8, alignItems: 'center' }}
        >
          {(['all', 'day_trip', 'weekend', 'road_trip', 'adventure'] as FilterOption[]).map((filter) => (
            <FilterChip
              key={filter}
              label={FILTER_LABELS[filter]}
              icon={filter === 'all' ? 'apps-outline' : getTypeIcon(filter)}
              active={filterBy === filter}
              onPress={() => setFilterBy(filter)}
            />
          ))}
        </ScrollView>

        {filteredEscapes.length > 0 ? (
          <View>
            {filteredEscapes.map((escape) => (
              <View key={escape.id} className="mb-4">
                <View className="flex-row justify-between items-center mb-1.5 px-2">
                  <View className="flex-row items-center gap-1.5">
                    <Ionicons name={getTypeIcon(escape.type)} size={14} color="#60A5FA" />
                    <SafeText className="text-xs text-blue-300 font-sharetech">
                      {FILTER_LABELS[escape.type as FilterOption] || escape.type}
                    </SafeText>
                  </View>
                  <View className="flex-row items-center gap-1">
                    <Ionicons name="location-outline" size={13} color="#94A3B8" />
                    <SafeText className="text-xs text-tics-muted font-sharetech">
                      {Number.isFinite(escape.distance) ? `${escape.distance.toFixed(1)} km` : 'Nearby'}
                      {escape.travelTime ? ` · ${escape.travelTime}` : ''}
                    </SafeText>
                  </View>
                </View>

                <DestinationCard
                  destination={escape.destination}
                  onPress={handleDestinationPress}
                  onCoordinatePress={handleCoordinatePress}
                  onSavePress={(d) => void toggleSave(d)}
                  isSaved={isSaved(escape.destination.id)}
                />

                {escape.reason ? (
                  <View className="mx-2 -mt-2 mb-2 px-3.5 py-2.5 bg-tics-blue/10 border border-tics-blue/20 rounded-2xl flex-row items-center gap-2">
                    <Ionicons name="bulb-outline" size={14} color="#93C5FD" />
                    <SafeText className="text-xs text-tics-muted font-sharetech flex-1 leading-4">
                      {escape.reason}
                    </SafeText>
                  </View>
                ) : null}
              </View>
            ))}

            <TouchableOpacity
              className="mx-2 mt-2 bg-tics-amber/25 border border-tics-amber/30 rounded-full py-3.5 items-center"
              onPress={loadMore}
            >
              <SafeText className="text-sm text-tics-text font-sharetech">Load More</SafeText>
            </TouchableOpacity>
          </View>
        ) : (
          <StateView
            variant="empty"
            icon="sunny-outline"
            title="No weekend escapes found"
            message={
              filterBy !== 'all'
                ? 'No escapes match this category filter.'
                : 'Enable location or refresh to discover short getaways nearby.'
            }
            actionLabel={filterBy !== 'all' ? 'Show all' : 'Refresh'}
            onAction={() => (filterBy !== 'all' ? setFilterBy('all') : void refresh())}
          />
        )}
      </ScrollView>
    </View>
  );
}
