/**
 * CategoryScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Expanded category page with featured, trending, popular, nearby, weekend,
 * recommended, upcoming events, related categories, pagination, filtering,
 * and sorting. Never falls back to hardcoded sample data.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { ExploreService } from '@/src/modules/explore/services';
import { ExploreEngine } from '@/src/modules/explore/services/ExploreEngine';
import { enrichDestinations } from '@/src/modules/explore/services/discovery/DestinationImageService';
import { getCurrentPosition } from '@/src/services/LocationService';
import { DestinationCard } from '@/src/modules/explore/components/DestinationCard';
import { SectionHeader } from '@/src/modules/explore/components/SectionHeader';
import { ExploreScreenSkeleton } from '@/src/modules/explore/components/LoadingSkeleton';
import { DestinationCache } from '@/src/modules/explore/services/discovery/DestinationCache';
import { categoryMatchesKeywords } from '@/src/modules/explore/services/discovery/CategoryDiscoveryEngine';
import { isExploreFirestoreMode } from '@/src/modules/explore/config/exploreConfig';
import { useSavedPlaces } from '@/src/modules/explore/hooks/useSavedPlaces';
import type { ExploreCategory, Destination, Event } from '@/src/modules/explore/types';
import { SafeText } from '@/src/components/responsive/SafeText';
import { FilterChip, ScreenHeader, StateView } from '@/src/components/ui/TicsPrimitives';
import {
  filterAndSortDestinations,
  type DestinationSortOption,
} from '@/src/utils/moduleFilters';

/* ── Screen ──────────────────────────────────────────────────────────────────── */

interface CategoryScreenProps {
  category: ExploreCategory;
  onNavigateToDestination: (destination: Destination) => void;
  onCoordinateJourney: (destination: Destination) => void;
  onBack: () => void;
}

export function CategoryScreen({
  category,
  onNavigateToDestination,
  onCoordinateJourney,
  onBack,
}: CategoryScreenProps) {
  const router = useRouter();
  const { isSaved, toggleSave } = useSavedPlaces();
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<DestinationSortOption>('popularity');
  const [minRating, setMinRating] = useState<number>(0);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      // First check in-memory cache for API-derived destinations matching this category
      const cachedAll: Destination[] = DestinationCache.getAll();
      // Keyword matching: category slugs are plural ("beaches", "museums")
      // while dynamic OSM destinations carry singular types ("beach",
      // "museum") and broad travel categories ("Nature", "Culture", ...).
      // categoryMatchesKeywords() compares against a keyword map built from
      // the actual OSM vocabulary (with stem fallback), so dynamic OSM places
      // reliably appear under their category.
      const cachedForCategory = cachedAll.filter((d: Destination) => {
        const hay = [
          d.name,
          (d as any).type,
          ...(d.categories || []),
          ...((d as any).tags || []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return categoryMatchesKeywords(category.slug, hay);
      });

      // Then also try Firestore for curated destinations
      const [destResult, eventResult] = await Promise.all([
        ExploreService.loadDestinationsByCategory(category.slug, isRefresh ? undefined : cursor ?? undefined),
        ExploreService.loadEvents({ category: category.slug, pageSize: 5 }),
      ]);

      const firestoreDestinations = destResult.data && destResult.data.length > 0
        ? destResult.data
        : [];

      // Merge: prefer Firestore unique IDs, fill gaps with cache
      const combined = [...firestoreDestinations];
      const existingIds = new Set(firestoreDestinations.map(d => d.id));
      for (const cached of cachedForCategory) {
        if (!existingIds.has(cached.id)) {
          combined.push(cached);
        }
      }

      if (isRefresh) {
        setDestinations(combined);
      } else {
        setDestinations((prev) => {
          const merged = [...prev, ...combined];
          const unique = new Map<string, Destination>();
          for (const d of merged) unique.set(d.id, d);
          return Array.from(unique.values());
        });
      }

      // LIVE OSM FETCH — the DestinationCache only holds what the last
      // discover() run cached, so most categories start thin or empty. When
      // the merged result is thin, query OSM live around the user's real
      // location and keep the places that actually belong to this category.
      //
      // RELEASE GUARD — Firestore mode: NO live OSM fetch. The Firestore
      // dataset is the complete category source, so a thin category simply
      // shows what Firestore has (it never fans out to Overpass/Places).
      if (combined.length < 5 && !isExploreFirestoreMode()) {
        try {
          const pos = await getCurrentPosition();
          if (pos) {
            const osmItems = await ExploreEngine.getNearbyPlaces({
              lat: pos.latitude,
              lng: pos.longitude,
              radiusKm: 100,
              pageSize: 30,
            });
            const osmDestinations = osmItems
              .filter((item) => {
                const text = [
                  item.name, (item as any).type, (item as any).travelCategory, ...(item.tags || []),
                ]
                  .filter(Boolean)
                  .join(' ');
                return categoryMatchesKeywords(category.slug, text);
              })
              .map((item) => ({
                id: item.destinationId || item.id,
                name: item.name,
                slug: item.name?.toLowerCase().replace(/\s+/g, '-') || '',
                description: item.description || '',
                country: '',
                countryCode: '',
                city: '',
                coordinates: item.coordinates,
                images: item.imageUrl ? [{ url: item.imageUrl, caption: '', credit: '' }] : [],
                categories: [((item as any).travelCategory || category.name)],
                travelTips: [],
                nearbyAirport: null,
                nearbyHotels: [],
                nearbyAttractions: [],
                weatherSummary: null,
                bestSeason: '',
                bestTimeToVisit: '',
                popularity: item.rating || 0,
                rating: item.rating || 0,
                reviewCount: item.reviewCount || 0,
                reviews: [],
                travelRequirements: [],
                emergencyContacts: [],
                currency: '',
                language: '',
                timezone: '',
                timezoneOffset: '',
                estimatedBudget: null,
                topAttractions: [],
                relatedDestinationIds: [],
                featured: false,
                trending: false,
                active: true,
                createdAt: new Date(),
                updatedAt: new Date(),
              } as Destination));

            if (osmDestinations.length > 0) {
              // Resolve real photos for the dynamic category places.
              await enrichDestinations(osmDestinations).catch(() => undefined);
              setDestinations((prev) => {
                const unique = new Map<string, Destination>();
                for (const d of [...prev, ...osmDestinations]) unique.set(d.id, d);
                return Array.from(unique.values());
              });
              setHasMore(true);
              console.log(`[CategoryScreen] live OSM added ${osmDestinations.length} destinations for "${category.slug}"`);
            }
          }
        } catch (osmErr) {
          console.warn('[CategoryScreen] live OSM category fetch failed:', osmErr);
        }
      }
      setEvents(eventResult.data || []);
      setHasMore(destResult.hasMore || false);
      setCursor(destResult.lastCursor);
      setError(null);
    } catch (err: any) {
      console.error('[CategoryScreen] Error:', err);
      setError(err?.message ?? 'Could not load destinations in this category.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [category.slug, category.name, cursor]);

  useEffect(() => {
    loadData(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category.slug]);

  const sortedDestinations = useMemo(
    () => filterAndSortDestinations(destinations, { sortBy, minRating }),
    [destinations, sortBy, minRating],
  );

  if (loading && !destinations.length) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader title={category.name} onBack={onBack} />
        <ExploreScreenSkeleton />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-[#0a0b1e]">
      <ScreenHeader
        title={category.name}
        subtitle={`${sortedDestinations.length} destination${sortedDestinations.length !== 1 ? 's' : ''}`}
        onBack={onBack}
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => loadData(true)} tintColor="#3B82F6" />
        }
        contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 32 }}
      >
        {category.description ? (
          <View className="px-2 pb-2">
            <SafeText className="text-sm text-tics-muted font-sharetech leading-5">
              {category.description}
            </SafeText>
          </View>
        ) : null}

        {/* Sort & Rating Filter Chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingVertical: 8, gap: 8, alignItems: 'center' }}
        >
          <FilterChip label="Popular" icon="trending-up-outline" active={sortBy === 'popularity'} onPress={() => setSortBy('popularity')} />
          <FilterChip label="Top Rated" icon="star-outline" active={sortBy === 'rating'} onPress={() => setSortBy('rating')} />
          <FilterChip label="A–Z" icon="text-outline" active={sortBy === 'name'} onPress={() => setSortBy('name')} />
          <View className="w-px h-5 bg-white/10 mx-0.5" />
          <FilterChip
            label="4.0+ Rated"
            icon="star"
            tone="warning"
            active={minRating >= 4}
            onPress={() => setMinRating(minRating >= 4 ? 0 : 4)}
          />
        </ScrollView>

        {error && !destinations.length ? (
          <StateView
            variant="error"
            title="Could not load category"
            message={error}
            actionLabel="Retry"
            onAction={() => loadData(true)}
          />
        ) : sortedDestinations.length > 0 ? (
          <View>
            <SectionHeader title={`All ${category.name}`} subtitle={`${sortedDestinations.length} destinations`} />
            {sortedDestinations.map((dest) => (
              <DestinationCard
                key={dest.id}
                destination={dest}
                onPress={onNavigateToDestination}
                onCoordinatePress={onCoordinateJourney}
                onSavePress={(d) => void toggleSave(d)}
                isSaved={isSaved(dest.id)}
              />
            ))}
            {hasMore && (
              <TouchableOpacity
                className="mx-2 mt-2 bg-tics-amber/25 border border-tics-amber/30 rounded-full py-3.5 items-center"
                onPress={() => loadData()}
              >
                <SafeText className="text-sm text-tics-text font-sharetech">Load More</SafeText>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <StateView
            variant="empty"
            icon="search-outline"
            title="No destinations found"
            message={
              minRating > 0
                ? 'No destinations match the 4.0+ rating filter in this category.'
                : 'No destinations available in this category yet.'
            }
            actionLabel={minRating > 0 ? 'Clear rating filter' : 'Refresh'}
            onAction={() => {
              if (minRating > 0) setMinRating(0);
              else void loadData(true);
            }}
          />
        )}

        {/* Upcoming Events */}
        {events.length > 0 && (
          <View className="mt-6">
            <SectionHeader title="Upcoming Events" />
            {events.slice(0, 3).map((event) => (
              <TouchableOpacity
                key={event.id}
                onPress={() => router.push(`/explore/event/${event.id}` as any)}
                className="mx-1 mb-3 p-4 bg-white/[0.05] border border-white/12 rounded-3xl"
              >
                <SafeText className="text-base text-tics-text font-sharetech">{event.title}</SafeText>
                <View className="flex-row items-center gap-3 mt-1.5">
                  <View className="flex-row items-center gap-1">
                    <Ionicons name="calendar-outline" size={13} color="#60A5FA" />
                    <SafeText className="text-xs text-tics-muted font-sharetech">
                      {new Date(event.startDate).toLocaleDateString()}
                    </SafeText>
                  </View>
                  {(event.city || event.country) && (
                    <View className="flex-row items-center gap-1">
                      <Ionicons name="location-outline" size={13} color="#94A3B8" />
                      <SafeText className="text-xs text-slate-400 font-sharetech">
                        {[event.city, event.country].filter(Boolean).join(', ')}
                      </SafeText>
                    </View>
                  )}
                </View>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}