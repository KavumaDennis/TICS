/**
 * travelWrapped.ts
 * Shared TypeScript types for TICS Travel Wrapped (mobile app).
 */

export interface WrappedCoord {
  lat: number;
  lng: number;
}

export interface WrappedRoute {
  tripId: string;
  title: string;
  from: string;
  to: string;
  fromCode: string | null;
  toCode: string | null;
  fromCoords: WrappedCoord | null;
  toCoords: WrappedCoord | null;
  distanceKm: number;
  airline: string | null;
  departureTime: string;
}

export type WrappedPaletteKey = 'aurora' | 'savannah' | 'midnight' | 'emerald' | 'crimson';

export interface WrappedArchetype {
  title: string;
  tagline: string;
  badgeIcon: string;
  paletteKey: WrappedPaletteKey;
  summary: string;
}

export interface TravelWrappedData {
  year: number;
  userId: string;
  displayName: string;
  mode: 'traveler' | 'dreamer';
  generatedAt: string;
  aiEnhanced: boolean;

  stats: {
    totalTrips: number;
    completedTrips: number;
    upcomingTrips: number;
    daysOnTheRoad: number;
    totalDistanceKm: number;
    earthLapsPercent: number;
    countriesCount: number;
    countriesVisited: string[];
    citiesCount: number;
    citiesVisited: string[];
  };

  routes: WrappedRoute[];
  highlights: {
    topDestination: string | null;
    farthestTrip: {
      title: string;
      from: string;
      to: string;
      distanceKm: number;
    } | null;
    topAirline: string | null;
    busiestMonth: string | null;
    busiestMonthCount: number;
  };

  archetype: WrappedArchetype;

  resilience: {
    disruptionsSurvived: number;
    recoveryPlansCompleted: number;
    estimatedMinutesSaved: number;
    topDisruptionType: string | null;
  };

  lastMile: {
    ridesCompleted: number;
    groundDistanceKm: number;
    groundMinutes: number;
    favoriteOperatorName: string | null;
    travelRequestsCompleted: number;
  };

  wanderlust: {
    savedPlacesCount: number;
    searchesCount: number;
    interactionsCount: number;
    topDreamDestination: string | null;
    topCategories: string[];
    dreamVsRealityLine: string;
  };

  rank: {
    totalXP: number;
    level: number;
    levelTitle: string;
    percentileTop: number;
    companionsCount: number;
    isPro: boolean;
  };

  nextYear: {
    year: number;
    destination: string;
    reason: string;
    bestMonth: string;
    proItineraryTeaser: string[];
  };
}
