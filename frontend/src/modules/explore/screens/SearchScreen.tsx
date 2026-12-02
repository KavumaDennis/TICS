/**
 * SearchScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Explore Search with autocomplete, recent searches, working type/sort filters,
 * result count, race-guarded search, error state, FallbackImage, and Ionicons.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  FlatList,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSearch } from '@/src/modules/explore/hooks/useSearch';
import { SafeText } from '@/src/components/responsive/SafeText';
import { SearchField } from '@/src/components/SearchField';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import { FilterChip, StateView } from '@/src/components/ui/TicsPrimitives';
import {
  filterAndSortSearchResults,
  type SearchSortOption,
  type SearchTypeFilter,
} from '@/src/utils/moduleFilters';

interface SearchScreenProps {
  initialQuery?: string;
  onNavigateToDestination: (destination: any) => void;
  onNavigateToEvent: (eventId: string) => void;
  onBack: () => void;
}

export function SearchScreen({
  initialQuery,
  onNavigateToDestination,
  onNavigateToEvent,
  onBack,
}: SearchScreenProps) {
  const insets = useSafeAreaInsets();
  const {
    query,
    results,
    suggestions,
    recentSearches,
    loading,
    error,
    hasSearched,
    setQuery,
    performSearch,
    clearSearch,
    clearHistory,
  } = useSearch();

  const [typeFilter, setTypeFilter] = useState<SearchTypeFilter>('all');
  const [sortBy, setSortBy] = useState<SearchSortOption>('relevance');

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
      void performSearch(initialQuery);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  const handleSubmit = () => {
    if (query.trim()) {
      void performSearch(query.trim());
    }
  };

  const filteredResults = useMemo(
    () => filterAndSortSearchResults(results, { typeFilter, sortBy }),
    [results, typeFilter, sortBy],
  );

  const counts = useMemo(() => {
    const events = results.filter((r) => r.type === 'event').length;
    return { all: results.length, destination: results.length - events, event: events };
  }, [results]);

  const hasActiveFilter = typeFilter !== 'all' || sortBy !== 'relevance';

  return (
    <KeyboardAvoidingView
      style={{ paddingTop: Math.max(insets.top, 8) }}
      className="flex-1 bg-[#0a0b1e] px-2"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Search Header */}
      <View className="p-1.5 flex-row items-center gap-2 bg-tics-amber/25 border border-tics-amber/15 rounded-full mb-2">
        <TouchableOpacity
          onPress={onBack}
          accessibilityLabel="Go back"
          className="h-[44px] w-[44px] items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/25"
        >
          <Ionicons name="chevron-back" size={20} color="#F8FAFC" />
        </TouchableOpacity>
        <View className="flex-1">
          <SearchField
            value={query}
            onChangeText={setQuery}
            onClear={() => {
              clearSearch();
              setTypeFilter('all');
              setSortBy('relevance');
            }}
            onSubmit={handleSubmit}
            placeholder="Search destinations, cities, events..."
            autoFocus={!initialQuery}
            loading={loading}
          />
        </View>
      </View>

      {/* Recent Searches */}
      {query.length === 0 && !hasSearched && recentSearches.length > 0 && (
        <View className="px-2 mt-3">
          <View className="flex-row justify-between items-center mb-2">
            <SafeText className="text-[15px] text-tics-text font-sharetech">Recent Searches</SafeText>
            <TouchableOpacity onPress={() => void clearHistory()}>
              <SafeText className="text-[12px] text-tics-blue font-sharetech">Clear all</SafeText>
            </TouchableOpacity>
          </View>
          {recentSearches.map((search, index) => (
            <TouchableOpacity
              key={`${search}-${index}`}
              className="flex-row items-center py-3 px-2 border-b border-white/[0.06] gap-3"
              onPress={() => {
                setQuery(search);
                void performSearch(search);
              }}
            >
              <Ionicons name="time-outline" size={16} color="#94A3B8" />
              <SafeText className="text-[14px] text-tics-text font-sharetech flex-1">{search}</SafeText>
              <Ionicons name="arrow-up-outline" size={14} color="#64748B" style={{ transform: [{ rotate: '45deg' }] }} />
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Autocomplete Suggestions */}
      {suggestions.length > 0 && !hasSearched && (
        <FlatList
          data={suggestions}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <TouchableOpacity
              className="flex-row items-center py-3 px-3 border-b border-white/[0.06] gap-3"
              onPress={() => {
                setQuery(item.text);
                void performSearch(item.text);
              }}
            >
              <View className="w-8 h-8 rounded-full bg-white/[0.06] items-center justify-center">
                <Ionicons
                  name={item.icon === 'history' ? 'time-outline' : 'location-outline'}
                  size={15}
                  color="#60A5FA"
                />
              </View>
              <View className="flex-1">
                <SafeText className="text-[14px] text-tics-text font-sharetech">{item.text}</SafeText>
                {item.subtext ? (
                  <SafeText className="text-[11px] text-slate-400 mt-0.5 font-sharetech">{item.subtext}</SafeText>
                ) : null}
              </View>
            </TouchableOpacity>
          )}
          className="mt-1"
        />
      )}

      {/* Loading */}
      {loading && (
        <StateView variant="loading" title="Searching destinations..." />
      )}

      {/* Error */}
      {!loading && error && (
        <StateView
          variant="error"
          icon="cloud-offline-outline"
          title="Search failed"
          message={error}
          actionLabel="Retry"
          onAction={handleSubmit}
        />
      )}

      {/* Filter & Sort Controls when results exist */}
      {hasSearched && !loading && !error && results.length > 0 && (
        <View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ maxHeight: 46 }}
            contentContainerStyle={{ paddingHorizontal: 4, paddingVertical: 4, gap: 8, alignItems: 'center' }}
          >
            <FilterChip label="All" count={counts.all} active={typeFilter === 'all'} onPress={() => setTypeFilter('all')} />
            <FilterChip label="Destinations" count={counts.destination} active={typeFilter === 'destination'} icon="compass-outline" onPress={() => setTypeFilter('destination')} />
            <FilterChip label="Events" count={counts.event} active={typeFilter === 'event'} icon="calendar-outline" onPress={() => setTypeFilter('event')} />
            <View className="w-px h-5 bg-white/10 mx-0.5" />
            <FilterChip
              label={sortBy === 'relevance' ? 'Sort: Relevance' : sortBy === 'rating' ? 'Sort: Top Rated' : 'Sort: A–Z'}
              active
              tone="neutral"
              icon="swap-vertical-outline"
              onPress={() =>
                setSortBy(sortBy === 'relevance' ? 'rating' : sortBy === 'rating' ? 'name' : 'relevance')
              }
            />
          </ScrollView>

          <View className="flex-row items-center justify-between px-2 py-1.5">
            <SafeText className="text-[12px] text-tics-muted font-sharetech">
              {filteredResults.length} result{filteredResults.length !== 1 ? 's' : ''}
            </SafeText>
            {hasActiveFilter && (
              <TouchableOpacity
                onPress={() => {
                  setTypeFilter('all');
                  setSortBy('relevance');
                }}
              >
                <SafeText className="text-[11px] text-tics-blue font-sharetech">Reset filters</SafeText>
              </TouchableOpacity>
            )}
          </View>
        </View>
      )}

      {/* Results */}
      {hasSearched && !loading && !error && filteredResults.length > 0 && (
        <FlatList
          data={filteredResults}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <TouchableOpacity
              className="flex-row bg-white/[0.05] rounded-3xl mb-3 overflow-hidden border border-white/10"
              onPress={() => {
                if (item.type === 'event') {
                  onNavigateToEvent(item.id);
                } else {
                  onNavigateToDestination(item);
                }
              }}
              activeOpacity={0.85}
            >
              <FallbackImage
                uri={item.imageUrl || null}
                subject={{
                  name: item.name,
                  city: item.city,
                  country: item.country,
                  type: item.type,
                  category: item.type,
                  coordinates: item.coordinates,
                }}
                category={item.type}
                seed={item.name}
                className="w-[100px] h-[112px]"
                resizeMode="cover"
              />
              <View className="flex-1 p-3 justify-center">
                <View className="flex-row items-center justify-between gap-2">
                  <SafeText className="flex-1 text-[15px] text-tics-text font-sharetech" numberOfLines={1}>
                    {item.name}
                  </SafeText>
                  {item.rating > 0 && (
                    <View className="flex-row items-center gap-1 bg-amber-500/15 border border-amber-400/30 px-2 py-0.5 rounded-full">
                      <Ionicons name="star" size={11} color="#FBBF24" />
                      <SafeText className="text-[11px] text-amber-300 font-sharetech">
                        {item.rating.toFixed(1)}
                      </SafeText>
                    </View>
                  )}
                </View>
                {(item.city || item.country) && (
                  <View className="flex-row items-center gap-1 mt-1.5">
                    <Ionicons name="location-outline" size={13} color="#94A3B8" />
                    <SafeText className="flex-1 text-[12px] text-tics-muted font-sharetech" numberOfLines={1}>
                      {[item.city, item.country].filter(Boolean).join(', ')}
                    </SafeText>
                  </View>
                )}
                <View className="flex-row items-center gap-2 mt-2">
                  <View className="flex-row items-center gap-1 bg-tics-blue/20 px-2 py-0.5 rounded-full">
                    <Ionicons name={item.type === 'event' ? 'calendar-outline' : 'compass-outline'} size={11} color="#60A5FA" />
                    <SafeText className="text-[10px] text-blue-300 capitalize font-sharetech">{item.type}</SafeText>
                  </View>
                  {item.description ? (
                    <SafeText className="flex-1 text-[11px] text-slate-400 font-sharetech" numberOfLines={1}>
                      {item.description}
                    </SafeText>
                  ) : null}
                </View>
              </View>
            </TouchableOpacity>
          )}
          className="mt-1"
          contentContainerStyle={{ paddingBottom: 40 }}
        />
      )}

      {/* No Results */}
      {hasSearched && !loading && !error && filteredResults.length === 0 && (
        <StateView
          variant="empty"
          icon="search-outline"
          title="No Results Found"
          message={
            hasActiveFilter
              ? 'No results match your active filters. Try resetting filters or searching another term.'
              : `No destinations or events matched "${query}".`
          }
          actionLabel={hasActiveFilter ? 'Reset filters' : 'Clear search'}
          onAction={() => {
            if (hasActiveFilter) {
              setTypeFilter('all');
              setSortBy('relevance');
            } else {
              clearSearch();
            }
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
}
