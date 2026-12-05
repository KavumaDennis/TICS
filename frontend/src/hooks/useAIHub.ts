/**
 * useAIHub.ts
 * Hook that provides data and actions for the AI Hub bottom sheet.
 * Lazy-loads AI data only when the sheet is opened.
 * Caches summary data to avoid refetching while the sheet remains open.
 */
import { useState, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'expo-router';

import { useAssistantStore } from '@/src/store/assistantStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import { useTripStore } from '@/src/store/tripStore';
import { useAIHubStore } from '@/src/store/aiHubStore';
import { usePersonalizedRecommendationStore } from '@/src/store/personalizedRecommendationStore';

import type { ComponentProps } from 'react';
import type { Ionicons } from '@expo/vector-icons';

export type AIHubInsight = {
  text: string;
  icon: ComponentProps<typeof Ionicons>['name'];
  color: string;
};

export type AIHubData = {
  insights: AIHubInsight[];
  tripStatus: 'none' | 'active' | 'local';
  suggestions: string[];
  lastConversation: { text: string; date: string } | null;
  discoveryItem: any | null;
  recentActivities: { label: string; time: string }[];
};

export type AIHubActions = {
  openAssistant: () => void;
  startDiscovering: () => void;
  onSuggestionTap: (suggestion: string) => void;
};

export type UseAIHubReturn = {
  data: AIHubData;
  actions: AIHubActions;
  loading: boolean;
  refresh: () => Promise<void>;
  open: boolean;
  setOpen: (open: boolean) => void;
  handleOpen: () => Promise<void>;
  handleClose: () => void;
};

/**
 * Derive quick insights from authoritative Zustand stores for the active/upcoming trip.
 */
function deriveInsights(activeTripId: string | null): AIHubInsight[] {
  const insights: AIHubInsight[] = [];

  if (activeTripId) {
    // Weather insight from weatherStore.byTripId
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const weatherStore = require('@/src/store/weatherStore').useWeatherStore.getState();
      const activeWeather = weatherStore.byTripId?.[activeTripId];
      if (activeWeather && typeof activeWeather.riskScore === 'number' && activeWeather.riskScore >= 4) {
        insights.push({
          icon: 'rainy-outline',
          color: '#F59E0B',
          text: activeWeather.riskSummary || `Weather advisory in ${activeWeather.location || 'destination'}`,
        });
      } else if (activeWeather?.tempC != null) {
        insights.push({
          icon: 'partly-sunny-outline',
          color: '#60A5FA',
          text: `${activeWeather.location || 'Destination'}: ${Math.round(activeWeather.tempC)}°C${activeWeather.description ? `, ${activeWeather.description}` : ''}.`,
        });
      }
    } catch { /* ignore */ }

    // Flight insight from flightMonitoringStore.byTripId
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const flightStore = require('@/src/store/flightMonitoringStore').useFlightMonitoringStore.getState();
      const activeFlight = flightStore.byTripId?.[activeTripId];
      if (activeFlight?.status === 'canceled') {
        insights.push({
          icon: 'close-circle-outline',
          color: '#EF4444',
          text: `Flight ${activeFlight.flightNumber || ''} is cancelled — tap for recovery options.`,
        });
      } else if (typeof activeFlight?.delayMinutes === 'number' && activeFlight.delayMinutes >= 30) {
        insights.push({
          icon: 'time-outline',
          color: '#F59E0B',
          text: `Flight ${activeFlight.flightNumber || ''} delayed ${activeFlight.delayMinutes} min.`,
        });
      } else if (activeFlight?.gate) {
        insights.push({
          icon: 'airplane-outline',
          color: '#60A5FA',
          text: `Flight ${activeFlight.flightNumber || ''} at Gate ${activeFlight.gate}${activeFlight.terminal ? ` (Terminal ${activeFlight.terminal})` : ''}.`,
        });
      }
    } catch { /* ignore */ }

    // Active alerts insight from alertStore.byTripId / userAlerts
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const alertsStore = require('@/src/store/alertStore').useAlertStore.getState();
      const tripAlerts = alertsStore.alertsByTripId?.[activeTripId] ?? alertsStore.userAlerts ?? [];
      const unreadActive = tripAlerts.filter((a: any) => a.active && !a.read);
      if (unreadActive.length > 0) {
        insights.push({
          icon: 'warning-outline',
          color: '#F59E0B',
          text: `${unreadActive.length} active alert${unreadActive.length > 1 ? 's' : ''}: ${unreadActive[0].title}`,
        });
      }
    } catch { /* ignore */ }

    // Recommendations insight from recommendationStore.byTripId
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const recStore = require('@/src/store/recommendationStore').useRecommendationStore.getState();
      const tripRecs = recStore.byTripId?.[activeTripId] ?? [];
      if (tripRecs.length > 0) {
        insights.push({
          icon: 'bulb-outline',
          color: '#22C55E',
          text: `${tripRecs.length} smart recommendation${tripRecs.length > 1 ? 's' : ''} ready for your trip.`,
        });
      }
    } catch { /* ignore */ }
  }

  if (insights.length === 0) {
    insights.push({
      icon: 'compass-outline',
      color: '#60A5FA',
      text: 'Ask TICS AI about flights, weather, transport, or nearby destinations.',
    });
  }

  return insights.slice(0, 5);
}

/**
 * Derive contextual suggestions based on current trip state.
 */
function deriveSuggestions(tripStatus: 'none' | 'active' | 'local'): string[] {
  switch (tripStatus) {
    case 'active':
      return ['Monitor Trip', 'Flight Status', 'Route Updates', 'Weather', 'AI Recommendations'];
    case 'local':
      return ['Nearby Attractions', 'Fuel Stations', 'Restaurants', 'Traffic', 'Weekend Activities'];
    case 'none':
    default:
      return ['Plan a Trip', 'Explore Nearby', 'Ask AI'];
  }
}

/**
 * Get recent activities from user doc and stores.
 */
function deriveRecentActivities(userDoc: any): { label: string; time: string }[] {
  const activities: { label: string; time: string }[] = [];

  if (userDoc?.lastItineraryCreatedAt) {
    activities.push({
      label: 'Last itinerary created',
      time: new Date(userDoc.lastItineraryCreatedAt).toLocaleDateString(),
    });
  }

  if (userDoc?.lastDestinationViewed) {
    activities.push({
      label: `Viewed ${userDoc.lastDestinationViewed}`,
      time: 'Recently',
    });
  }

  if (userDoc?.lastCoordinatedJourneyAt) {
    activities.push({
      label: 'Coordinated a journey',
      time: new Date(userDoc.lastCoordinatedJourneyAt).toLocaleDateString(),
    });
  }

  const saved = userDoc?.savedDestinations || userDoc?.savedPlaces || [];
  if (Array.isArray(saved) && saved.length > 0) {
    const last = saved[saved.length - 1];
    activities.push({
      label: `Saved ${last.name || last.destinationName || 'a destination'}`,
      time: 'Recently',
    });
  }

  return activities.slice(0, 4);
}

function detectTripStatusFromTrips(trips: any[]): 'none' | 'active' | 'local' {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const hasActive = trips.some((t: any) => {
    if (!t.departureTime) return false;
    const dep = new Date(t.departureTime);
    const end = t.returnTime ? new Date(t.returnTime) : new Date(dep.getTime() + 7 * 24 * 60 * 60 * 1000);
    return dep <= now && end >= now;
  });

  if (hasActive) return 'active';

  const hasLocal = trips.some((t: any) => {
    if (!t.departureTime) return false;
    const dep = new Date(t.departureTime);
    const daysUntil = Math.floor((dep.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
    return daysUntil >= 0 && daysUntil <= 3;
  });

  if (hasLocal || trips.length > 0) return 'local';
  return 'none';
}

export function useAIHub(): UseAIHubReturn {
  const router = useRouter();
  const open = useAIHubStore((s) => s.open);
  const setOpen = useAIHubStore((s) => s.setOpen);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<AIHubData>({
    insights: [],
    tripStatus: 'none',
    suggestions: [],
    lastConversation: null,
    discoveryItem: null,
    recentActivities: [],
  });
  const cacheTimestamp = useRef<number>(0);
  const CACHE_TTL = 60_000; // 1 minute cache

  // Read fresh snapshots via .getState() so `refresh` has a stable identity (`[]`)
  // and can never cause infinite render loops inside callers' useEffect hooks.
  const refresh = useCallback(async () => {
    try {
      const { trips, activeTripId } = useTripStore.getState();
      const userDoc = useUserDocStore.getState().doc;
      const assistantMessages = useAssistantStore.getState().messages;
      const personalizedRecs = usePersonalizedRecommendationStore.getState().recommendations;

      const tripStatus = detectTripStatusFromTrips(trips);
      const focusTripId =
        activeTripId ??
        trips.find((t) => t.status === 'active' || t.status === 'upcoming')?.id ??
        trips[0]?.id ??
        null;
      const insights = deriveInsights(focusTripId);
      const suggestions = deriveSuggestions(tripStatus);

      // Get last conversation
      const lastAssistantMsg = assistantMessages.length > 0
        ? assistantMessages[assistantMessages.length - 1]
        : null;
      const lastConversation = lastAssistantMsg
        ? { text: lastAssistantMsg.text.slice(0, 80), date: 'Recent' }
        : null;

      const discoveryItem = personalizedRecs.length > 0 ? personalizedRecs[0] : null;
      const recentActivities = deriveRecentActivities(userDoc);

      setData({
        insights,
        tripStatus,
        suggestions,
        lastConversation,
        discoveryItem,
        recentActivities,
      });
      cacheTimestamp.current = Date.now();
    } finally {
      setLoading(false);
    }
  }, []);

  // Open handler: refresh if cache is stale
  const handleOpen = useCallback(async () => {
    const now = Date.now();
    if (now - cacheTimestamp.current > CACHE_TTL) {
      await refresh();
    }
    setOpen(true);
  }, [refresh, setOpen]);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, [setOpen]);

  const actions = useMemo<AIHubActions>(() => ({
    openAssistant: () => {
      handleClose();
      router.push('/(tabs)/assistant');
    },
    startDiscovering: () => {
      handleClose();
      // AI Discovery screen — not the generic Explore feed.
      router.push('/explore/discovery');
    },
    onSuggestionTap: (suggestion: string) => {
      handleClose();
      const { trips, activeTripId } = useTripStore.getState();
      const focusTrip =
        trips.find((t) => t.id === activeTripId) ??
        trips.find((t) => t.status === 'active' || t.status === 'upcoming') ??
        trips[0];

      // Route based on suggestion text
      if (suggestion.includes('Trip') || suggestion.includes('Plan')) {
        router.push('/trip/add');
      } else if (suggestion.includes('Explore') || suggestion.includes('Nearby')) {
        router.push('/explore');
      } else if (suggestion.includes('Monitor')) {
        if (focusTrip?.id) router.push(`/monitoring/${focusTrip.id}` as any);
        else router.push('/(tabs)/assistant');
      } else if (suggestion === 'Ask AI') {
        router.push('/(tabs)/assistant');
      } else {
        // Pre-fill and auto-send the tapped contextual prompt in AI Assistant
        const promptMap: Record<string, string> = {
          'Flight Status': 'What is my current flight status, gate, and any delays?',
          'Route Updates': 'Give me the latest route updates and pickup status for my trip.',
          'Weather': "What's the current weather and travel risk at my destination?",
          'AI Recommendations': 'What are your top smart recommendations for my current trip?',
          'Fuel Stations': 'Where are reliable fuel stations and stops along my route?',
          'Restaurants': 'Recommend great local restaurants near me right now.',
          'Traffic': 'How is traffic and airport transfer timing looking right now?',
          'Weekend Activities': 'Suggest great weekend activities and short getaways nearby.',
        };
        const prompt = promptMap[suggestion] ?? `Help me with: ${suggestion}`;
        useAssistantStore.getState().setPendingMessage(prompt, focusTrip?.id ?? null);
        router.push('/(tabs)/assistant');
      }
    },
  }), [handleClose, router]);

  return {
    data,
    actions,
    loading,
    refresh,
    open,
    setOpen,
    handleOpen,
    handleClose,
  };
}

export default useAIHub;