/**
 * EventsScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Events & Festivals screen with unified TICS dark theme, working date/trending
 * filters & sort controls, result count, and clean empty/loading states.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useCallback, useMemo } from 'react';
import { View, ScrollView, TouchableOpacity, RefreshControl } from 'react-native';
import { useEvents } from '@/src/modules/explore/hooks/useEvents';
import { EventCard } from '@/src/modules/explore/components/EventCard';
import { ExploreScreenSkeleton } from '@/src/modules/explore/components/LoadingSkeleton';
import type { Event } from '@/src/modules/explore/types';
import { SafeText } from '@/src/components/responsive/SafeText';
import { FilterChip, ScreenHeader, StateView } from '@/src/components/ui/TicsPrimitives';

interface EventsScreenProps {
  onNavigateToEvent: (eventId: string) => void;
  onCoordinateJourney: (event: Event) => void;
  onBack: () => void;
}

type SortOption = 'date' | 'popularity' | 'rating';
type FilterOption = 'all' | 'upcoming' | 'this_week' | 'this_month' | 'trending';

const FILTER_LABELS: Record<FilterOption, string> = {
  all: 'All',
  upcoming: 'Upcoming',
  this_week: 'This Week',
  this_month: 'This Month',
  trending: 'Trending',
};

export function EventsScreen({
  onNavigateToEvent,
  onCoordinateJourney,
  onBack,
}: EventsScreenProps) {
  const { events, loading, refresh, loadMore } = useEvents({ global: true });
  const [sortBy, setSortBy] = useState<SortOption>('date');
  const [filterBy, setFilterBy] = useState<FilterOption>('all');

  const handleEventPress = useCallback((event: Event) => {
    onNavigateToEvent(event.id);
  }, [onNavigateToEvent]);

  const handleCoordinatePress = useCallback((event: Event) => {
    onCoordinateJourney(event);
  }, [onCoordinateJourney]);

  const filteredEvents = useMemo(() => {
    const now = new Date();
    const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const monthFromNow = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const filtered = events.filter((event) => {
      if (filterBy === 'all') return true;
      const eventDate = new Date(event.startDate);
      switch (filterBy) {
        case 'upcoming':
          return eventDate > now;
        case 'this_week':
          return eventDate >= now && eventDate <= weekFromNow;
        case 'this_month':
          return eventDate >= now && eventDate <= monthFromNow;
        case 'trending':
          return Boolean(event.trending);
        default:
          return true;
      }
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'popularity') return (b.popularity || 0) - (a.popularity || 0);
      if (sortBy === 'rating') return (b.rating || 0) - (a.rating || 0);
      return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
    });
  }, [events, filterBy, sortBy]);

  if (loading && !events.length) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader title="Events & Festivals" onBack={onBack} />
        <ExploreScreenSkeleton />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-[#0a0b1e]">
      <ScreenHeader
        title="Events & Festivals"
        subtitle={`${filteredEvents.length} ${filteredEvents.length === 1 ? 'event' : 'events'} in view`}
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
          <FilterChip label="Soonest" icon="calendar-outline" active={sortBy === 'date'} onPress={() => setSortBy('date')} />
          <FilterChip label="Popular" icon="trending-up-outline" active={sortBy === 'popularity'} onPress={() => setSortBy('popularity')} />
          <FilterChip label="Top Rated" icon="star-outline" active={sortBy === 'rating'} onPress={() => setSortBy('rating')} />
        </ScrollView>

        {/* Filter Options */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 10, gap: 8, alignItems: 'center' }}
        >
          {(['all', 'upcoming', 'this_week', 'this_month', 'trending'] as FilterOption[]).map((filter) => (
            <FilterChip
              key={filter}
              label={FILTER_LABELS[filter]}
              active={filterBy === filter}
              tone={filter === 'trending' && filterBy === filter ? 'warning' : 'accent'}
              onPress={() => setFilterBy(filter)}
            />
          ))}
        </ScrollView>

        {filteredEvents.length > 0 ? (
          <View>
            {filteredEvents.map((event) => (
              <EventCard
                key={event.id}
                event={event}
                onPress={handleEventPress}
                onCoordinatePress={handleCoordinatePress}
              />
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
            icon="calendar-outline"
            title="No events found"
            message={
              filterBy !== 'all'
                ? 'No events match this timeframe filter.'
                : 'No upcoming events are currently available.'
            }
            actionLabel={filterBy !== 'all' ? 'Show all events' : 'Refresh'}
            onAction={() => (filterBy !== 'all' ? setFilterBy('all') : void refresh())}
          />
        )}
      </ScrollView>
    </View>
  );
}
