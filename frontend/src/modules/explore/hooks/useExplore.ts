/**
 * useExplore.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Main explore hook that orchestrates loading categories, destinations,
 * trending, recommendations, recently viewed, journey feed, events,
 * weekend escapes, and nearby places.
 *
 * Uses cache-first progressive loading + single-discovery orchestration:
 * 1. Read cache immediately → render cached data
 * 2. One DiscoveryOrchestrator.discover() call → distribute results to sections
 * 3. Each section updates its own loading state independently
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuthStore } from '@/src/store/useAuthStore';
import { ExploreEngine, DiscoveryOrchestrator } from '@/src/modules/explore/services';
import { ExploreCacheService } from '@/src/modules/explore/services/ExploreCacheService';
import { DiscoveryContextBuilder } from '@/src/modules/explore/services/ai-discovery/DiscoveryContextBuilder';
import { DiscoveryPersonalizationService } from '@/src/modules/explore/services/ai-discovery/DiscoveryPersonalizationService';
import { withTimeout, PROVIDER_TIMEOUTS } from '@/src/modules/explore/utils/withTimeout';
import { markStart, markEnd, logTiming, logPerformanceSummary } from '@/src/modules/explore/utils/performance';
import type {
  ExploreCategory,
  Destination,
  ExploreRecommendation,
  Event,
  WeekendEscape,
  NearbyItem,
  ExploreState,
} from '@/src/modules/explore/types';

/* ── Types ──────────────────────────────────────────────────────────────────── */

export interface ExploreLoadingState {
  initial: boolean;
  nearby: boolean;
  trending: boolean;
  popular: boolean;
  categories: boolean;
  recommendations: boolean;
  events: boolean;
  weekendEscapes: boolean;
}

interface UseExploreReturn extends ExploreState {
  loading: boolean;
  sectionLoading: ExploreLoadingState;
  refresh: () => Promise<void>;
  loadMoreTrending: () => Promise<void>;
  saveDestination: (destinationId: string) => Promise<boolean>;
  unsaveDestination: (destinationId: string) => Promise<boolean>;
}

/* ── Initial State ──────────────────────────────────────────────────────────── */

const INITIAL_STATE: ExploreState = {
  categories: [],
  trending: [],
  popular: [],
  featured: [],
  recommendations: [],
  recentlyViewed: [],
  nearby: [],
  events: [],
  weekendEscapes: [],
  loading: true,
  error: null,
};

const INITIAL_SECTION_LOADING: ExploreLoadingState = {
  initial: true,
  nearby: true,
  trending: true,
  popular: true,
  categories: true,
  recommendations: true,
  events: true,
  weekendEscapes: true,
};

/* ── Hook ───────────────────────────────────────────────────────────────────── */

export function useExplore(userLocation?: { lat: number; lng: number }): UseExploreReturn {
  const [state, setState] = useState<ExploreState>(INITIAL_STATE);
  const [sectionLoading, setSectionLoading] = useState<ExploreLoadingState>(INITIAL_SECTION_LOADING);
  const [trendingCursor, setTrendingCursor] = useState<string | null>(null);
  const loadingRef = useRef(false);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const discoverPromiseRef = useRef<Promise<any> | null>(null);
  const discoveryKeyRef = useRef<string>('');

  const user = useAuthStore((s: any) => s.user);
  const userId = user?.uid ?? '';

  const lat = userLocation?.lat;
  const lng = userLocation?.lng;

  /* ── Cache-First Load ─────────────────────────────────────────────────────── */

  const loadFromCache = useCallback(async () => {
    markStart('cache');
    const [
      cachedCategories,
      cachedTrending,
      cachedPopular,
      cachedNearby,
      cachedEvents,
      cachedWeekendEscapes,
      cachedRecommendations,
      cachedRecentlyViewed,
    ] = await Promise.all([
      ExploreCacheService.getCachedCategories(),
      ExploreCacheService.getCachedTrending(lat, lng),
      ExploreCacheService.getCachedPopular(),
      ExploreCacheService.getCachedNearby(lat, lng),
      ExploreCacheService.getCachedEvents(lat, lng),
      ExploreCacheService.getCachedWeekendEscapes(lat, lng),
      ExploreCacheService.getCachedRecommendations(),
      ExploreCacheService.getCachedRecentlyViewed(),
    ]);
    markEnd('cache');

    const hasAnyData = Boolean(
      cachedCategories?.length ||
      cachedTrending?.length ||
      cachedPopular?.length ||
      cachedNearby?.length ||
      cachedEvents?.length ||
      cachedWeekendEscapes?.length ||
      cachedRecommendations?.length ||
      cachedRecentlyViewed?.length
    );

    if (hasAnyData) {
      setState((prev) => ({
        ...prev,
        categories: cachedCategories ?? prev.categories,
        trending: cachedTrending ?? prev.trending,
        popular: cachedPopular ?? prev.popular,
        nearby: cachedNearby ?? prev.nearby,
        events: cachedEvents ?? prev.events,
        weekendEscapes: cachedWeekendEscapes ?? prev.weekendEscapes,
        recommendations: cachedRecommendations ?? prev.recommendations,
        recentlyViewed: cachedRecentlyViewed ?? prev.recentlyViewed,
        loading: false,
        error: null,
      }));

      setSectionLoading((prev) => ({
        ...prev,
        initial: false,
        categories: !cachedCategories?.length,
        trending: !cachedTrending?.length,
        popular: !cachedPopular?.length,
        nearby: !cachedNearby?.length,
        events: !cachedEvents?.length,
        weekendEscapes: !cachedWeekendEscapes?.length,
        recommendations: !cachedRecommendations?.length,
      }));

      logTiming('firstContent', 0);
      console.log('[useExplore] ✅ Cached data rendered immediately');
    }

    return hasAnyData;
  }, [lat, lng]);

  /* ── Single Discovery Call (shared across all sections) ──────────────────── */
  // This runs DiscoveryOrchestrator.discover() ONCE and distributes results
  // to each independent section loader.

  const getDiscovery = useCallback(() => {
    // Key the shared promise by location so a no-location discovery is never
    // reused once GPS resolves, and vice-versa.
    const key =
      typeof lat === 'number' && typeof lng === 'number'
        ? `explore:${lat.toFixed(2)}:${lng.toFixed(2)}`
        : 'explore:none';

    if (discoverPromiseRef.current && discoveryKeyRef.current === key) {
      return discoverPromiseRef.current;
    }

    // Location changed (or first run): previous discovery is obsolete.
    discoverPromiseRef.current = null;
    discoveryKeyRef.current = key;

    // The orchestrator runs its providers in parallel and already degrades
    // gracefully per-provider (Promise.allSettled internally), so a generous
    // budget is safe. Cached UI renders before this resolves either way.
    // LIVE EVIDENCE: with a slow/flaky Overpass the OSM-backed sections
    // legitimately need up to ~32-36s (provider budget 32s, section budgets
    // 36s), plus up to ~15s of bounded image enrichment (STEP 5). This
    // wrapper MUST exceed the sum, otherwise the WHOLE discovery is killed
    // and every Explore section renders empty (the exact "all sections
    // blank" regression seen on device).
    const promise = withTimeout(
      DiscoveryOrchestrator.discover({ location: userLocation }),
      60_000,
      'discovery'
    ).catch((err) => {
      console.warn('[useExplore] Discovery failed:', err);
      return {
        categories: [] as ExploreCategory[],
        trending: [] as Destination[],
        popular: [] as Destination[],
        events: [] as Event[],
        nearby: [] as NearbyItem[],
        weekendEscapes: [] as WeekendEscape[],
        computedAt: Date.now(),
        providersUsed: [] as string[],
      };
    });

    discoverPromiseRef.current = promise;
    return promise;
  }, [userLocation, lat, lng]);

  /* ── Progressive Section Loaders (all share getDiscovery) ────────────────── */

  const loadNearby = useCallback(async () => {
    if (!lat || !lng) {
      setSectionLoading((prev) => ({ ...prev, nearby: false }));
      return;
    }
    markStart('nearby');
    try {
      const result = await getDiscovery();
      if (result && result.nearby.length > 0) {
        setState((prev) => ({ ...prev, nearby: result.nearby }));
        await ExploreCacheService.setCachedNearby(result.nearby, lat, lng);
      }
    } catch (err) {
      console.warn('[useExplore] Nearby load failed:', err);
    } finally {
      markEnd('nearby');
      setSectionLoading((prev) => ({ ...prev, nearby: false }));
    }
  }, [lat, lng, getDiscovery]);

  const loadTrending = useCallback(async () => {
    markStart('trending');
    try {
      const result = await getDiscovery();
      if (result && result.trending.length > 0) {
        setState((prev) => ({ ...prev, trending: result.trending }));
        await ExploreCacheService.setCachedTrending(result.trending, lat, lng);
      }
    } catch (err) {
      console.warn('[useExplore] Trending load failed:', err);
    } finally {
      markEnd('trending');
      setSectionLoading((prev) => ({ ...prev, trending: false }));
    }
  }, [lat, lng, getDiscovery]);

  const loadPopular = useCallback(async () => {
    markStart('popular');
    try {
      const result = await getDiscovery();
      if (result && result.popular.length > 0) {
        setState((prev) => ({ ...prev, popular: result.popular }));
        await ExploreCacheService.setCachedPopular(result.popular);
      }
    } catch (err) {
      console.warn('[useExplore] Popular load failed:', err);
    } finally {
      markEnd('popular');
      setSectionLoading((prev) => ({ ...prev, popular: false }));
    }
  }, [getDiscovery]);

  const loadCategories = useCallback(async () => {
    markStart('categories');
    try {
      const result = await getDiscovery();
      if (result && result.categories.length > 0) {
        setState((prev) => ({ ...prev, categories: result.categories }));
        await ExploreCacheService.setCachedCategories(result.categories);
      }
    } catch (err) {
      console.warn('[useExplore] Categories load failed:', err);
    } finally {
      markEnd('categories');
      setSectionLoading((prev) => ({ ...prev, categories: false }));
    }
  }, [getDiscovery]);

  const loadEvents = useCallback(async () => {
    markStart('events');
    try {
      const result = await getDiscovery();
      if (result && result.events.length > 0) {
        setState((prev) => ({ ...prev, events: result.events }));
        await ExploreCacheService.setCachedEvents(result.events, lat, lng);
      }
    } catch (err) {
      console.warn('[useExplore] Events load failed:', err);
    } finally {
      markEnd('events');
      setSectionLoading((prev) => ({ ...prev, events: false }));
    }
  }, [lat, lng, getDiscovery]);

  const loadWeekendEscapes = useCallback(async () => {
    markStart('weekendEscapes');
    try {
      const result = await getDiscovery();
      if (result && result.weekendEscapes.length > 0) {
        setState((prev) => ({ ...prev, weekendEscapes: result.weekendEscapes }));
        await ExploreCacheService.setCachedWeekendEscapes(result.weekendEscapes, lat, lng);
      }
    } catch (err) {
      console.warn('[useExplore] Weekend escapes load failed:', err);
    } finally {
      markEnd('weekendEscapes');
      setSectionLoading((prev) => ({ ...prev, weekendEscapes: false }));
    }
  }, [lat, lng, getDiscovery]);

  const loadRecommendations = useCallback(async () => {
    markStart('recommendations');
    try {
      let recommendations: ExploreRecommendation[] = [];
      if (userId) {
        const result = await withTimeout(
          ExploreEngine.loadRecommendations(userId),
          PROVIDER_TIMEOUTS.FIRESTORE,
          'recommendations'
        );
        recommendations = result;
      }
      if (recommendations.length === 0) {
        const discovery = await getDiscovery();
        const topTrendingIds = new Set<string>(
          (discovery.trending as Destination[]).slice(0, 4).map((d: Destination) => d.id)
        );
        const pool: Destination[] = [
          ...(discovery.popular as Destination[]),
          ...(discovery.trending as Destination[]),
        ].filter((d: Destination, i: number, arr: Destination[]) => arr.findIndex((x) => x.id === d.id) === i);

        if (pool.length > 0) {
          // Personalize locally using the user's real profile interests, saved
          // places, past trips, and interaction history so "Recommended For You"
          // is genuinely tailored instead of a verbatim copy of Trending.
          const [context, prefs] = await Promise.all([
            DiscoveryContextBuilder.buildContext({
              userId: userId || undefined,
              location: userLocation,
            }).catch(() => null),
            DiscoveryPersonalizationService.getPreferences(userId || undefined).catch(() => []),
          ]);

          const userInterests = new Set(
            [
              ...(context?.interests || []),
              ...(context?.travelPreferences || []),
              ...(context?.preferredTravelStyles || []),
            ].map((s) => s.toLowerCase())
          );
          const savedSet = new Set((context?.savedPlaces || []).map((s) => s.toLowerCase()));
          const visitedSet = new Set((context?.previousTrips || []).map((s) => s.toLowerCase()));
          const prefWeights = new Map(prefs.map((p) => [p.category.toLowerCase(), p.weight]));

          const scored = pool
            .map((dest: Destination) => {
              const cats = (dest.categories || []).map((c: string) => c.toLowerCase());
              let score = (dest.rating || 4.0) * 12;
              let matchedInterest: string | null = null;

              for (const cat of cats) {
                if (userInterests.has(cat)) {
                  score += 28;
                  if (!matchedInterest) matchedInterest = cat;
                }
                const w = prefWeights.get(cat) || 0;
                if (w > 0) {
                  score += Math.min(20, w * 2);
                  if (!matchedInterest) matchedInterest = cat;
                }
              }

              // Penalize places the user already visited or already sees at top of Trending
              if (visitedSet.has(dest.name.toLowerCase())) score -= 25;
              if (topTrendingIds.has(dest.id)) score -= 18;
              if (savedSet.has(dest.name.toLowerCase())) score += 6;

              const primaryCat = dest.categories?.[0];
              const reason = matchedInterest
                ? `Matches your ${matchedInterest} interest`
                : dest.country && context?.currentCountry && dest.country === context.currentCountry
                  ? `Top pick in ${dest.country}`
                  : primaryCat
                    ? `Curated for ${primaryCat} lovers`
                    : (dest.rating || 0) >= 4.6
                      ? 'Top-rated pick for you'
                      : 'Picked for your travel style';

              return { dest, score, reason, matchedInterest };
            })
            .sort((a, b) => b.score - a.score)
            .slice(0, 10);

          recommendations = scored.map(({ dest, score, reason, matchedInterest }, index) => ({
            id: `rec_${dest.id}`,
            destinationId: dest.id,
            type: matchedInterest ? 'for_you' : index < 4 ? 'for_you' : 'popular_nearby',
            title: dest.name,
            description: dest.description || `Explore ${dest.name}`,
            reason,
            reasonCategory: matchedInterest ? 'interest' : 'adventure',
            score: Math.max(50, Math.min(99, Math.round(score))),
            expiresAt: null,
            destination: dest,
          }));
        }
        // LAST-RESORT OSM SEED — if both trending and popular came back empty
        // (engine timeouts, no Firestore fallback data, etc.) but the OSM
        // pipeline delivered nearby places, build Recommendations directly
        // from the live OSM results so the "Recommended For You" section
        // never silently disappears.
        if (recommendations.length === 0 && discovery.nearby.length > 0) {
          console.log(`[useExplore] Recommender empty — seeding ${Math.min(discovery.nearby.length, 10)} recommendations from live OSM nearby data`);
          recommendations = discovery.nearby.slice(0, 10).map((place: NearbyItem, index: number) => ({
            id: `nearby-rec-${place.id}`,
            destinationId: place.id,
            type: 'trending_near_you' as const,
            title: place.name,
            description: place.description || `Explore ${place.name}`,
            reason: `Popular spot near you (${Math.round(place.distance)}km away)`,
            reasonCategory: 'location' as const,
            score: 100 - index * 5,
            expiresAt: null,
            destination: {
              id: place.id,
              name: place.name,
              slug: place.name.toLowerCase().replace(/\s+/g, '-'),
              description: place.description || '',
              country: '',
              countryCode: '',
              city: '',
              coordinates: place.coordinates,
              images: place.imageUrl ? [{ url: place.imageUrl, caption: '', credit: '' }] : [],
              categories: (place as any).tags || ['attraction'],
              travelTips: [],
              nearbyAirport: null,
              nearbyHotels: [],
              nearbyAttractions: [],
              weatherSummary: null,
              bestSeason: '',
              bestTimeToVisit: '',
              popularity: place.rating || 0,
              rating: place.rating || 0,
              reviewCount: place.reviewCount || 0,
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
            } as Destination,
          }));
        }
      }
      if (recommendations.length > 0) {
        setState((prev) => ({ ...prev, recommendations }));
        await ExploreCacheService.setCachedRecommendations(recommendations);
      }
    } catch (err) {
      console.warn('[useExplore] Recommendations load failed:', err);
    } finally {
      markEnd('recommendations');
      setSectionLoading((prev) => ({ ...prev, recommendations: false }));
    }
  }, [userId, userLocation, getDiscovery]);

  /* ── Main Load (Cache-First + Single Discovery) ───────────────────────────── */

  const loadExploreData = useCallback(async (isRefresh = false) => {
    if (loadingRef.current && !isRefresh) return;
    loadingRef.current = true;

    const requestId = ++requestIdRef.current;

    // Phase 1: Read cache immediately
    const hasCached = await loadFromCache();

    // Phase 2: Fire all section loads independently (share one discovery call)
    const sectionPromises = [
      loadNearby(),
      loadTrending(),
      loadPopular(),
      loadCategories(),
      loadEvents(),
      loadWeekendEscapes(),
      loadRecommendations(),
    ];

    Promise.allSettled(sectionPromises).then(() => {
      if (requestId === requestIdRef.current) {
        setSectionLoading((prev) => ({ ...prev, initial: false }));
        logPerformanceSummary();
      }
    });

    if (!hasCached) {
      const checkFirstContent = setInterval(() => {
        if (requestId !== requestIdRef.current) {
          clearInterval(checkFirstContent);
          return;
        }
        setState((prev) => {
          if (!prev.loading) {
            clearInterval(checkFirstContent);
            return prev;
          }
          const hasContent = prev.categories.length > 0 || prev.trending.length > 0 || prev.nearby.length > 0;
          if (hasContent) {
            clearInterval(checkFirstContent);
            return { ...prev, loading: false };
          }
          return prev;
        });
      }, 100);

      setTimeout(() => {
        clearInterval(checkFirstContent);
        setState((prev) => ({ ...prev, loading: false }));
      }, 10_000);
    } else {
      setState((prev) => ({ ...prev, loading: false }));
    }

    // NOTE: the shared discovery promise is NOT reset here. It is keyed by
    // location inside getDiscovery(), so concurrent section loaders and any
    // overlapping run reuse the same in-flight discovery instead of starting
    // duplicate TrendingEngine / WeekendEscape / Events executions.
    loadingRef.current = false;
  }, [loadFromCache, loadNearby, loadTrending, loadPopular, loadCategories, loadEvents, loadWeekendEscapes, loadRecommendations]);

  /* ── Load on mount ────────────────────────────────────────────────────────── */

  useEffect(() => {
    if (hasLoadedOnceRef.current) return;
    hasLoadedOnceRef.current = true;
    loadExploreData();
  }, [loadExploreData]);

  /* ── Re-fetch when userLocation becomes available ─────────────────────────── */

  const prevLocationRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const locationKey = userLocation ? `${userLocation.lat},${userLocation.lng}` : undefined;
    if (locationKey !== prevLocationRef.current) {
      prevLocationRef.current = locationKey;
      if (locationKey) {
        loadExploreData(true);
      }
    }
  }, [userLocation, loadExploreData]);

  /* ── Refresh ──────────────────────────────────────────────────────────────── */

  const refresh = useCallback(async () => {
    console.log('[useExplore] Refreshing in background (existing data stays visible)');
    await loadExploreData(true);
  }, [loadExploreData]);

  /* ── Load More Trending ───────────────────────────────────────────────────── */

  const loadMoreTrending = useCallback(async () => {
    if (!trendingCursor) return;
    try {
      const result = await ExploreEngine.loadDestinations({ trending: true, cursor: trendingCursor });
      if (result.data.length) {
        setState((prev) => ({ ...prev, trending: [...prev.trending, ...result.data] }));
        setTrendingCursor(result.lastCursor);
      }
    } catch (err) {
      console.error('[useExplore] Error loading more trending:', err);
    }
  }, [trendingCursor]);

  /* ── Save/Unsave Destination ──────────────────────────────────────────────── */

  const saveDestination = useCallback(async (destinationId: string): Promise<boolean> => {
    if (!userId) return false;
    const success = await ExploreEngine.saveDestination(userId, destinationId);
    if (success) ExploreEngine.trackAnalyticsEvent(userId, 'destination_saved', { destinationId });
    return success;
  }, [userId]);

  const unsaveDestination = useCallback(async (destinationId: string): Promise<boolean> => {
    if (!userId) return false;
    return ExploreEngine.unsaveDestination(userId, destinationId);
  }, [userId]);

  /* ── Return ───────────────────────────────────────────────────────────────── */

  return {
    ...state,
    sectionLoading,
    refresh,
    loadMoreTrending,
    saveDestination,
    unsaveDestination,
  };
}