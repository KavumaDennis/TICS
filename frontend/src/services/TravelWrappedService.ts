/**
 * TravelWrappedService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Fetches/generates TICS Travel Wrapped via Cloud Functions with:
 *  • AsyncStorage caching for instant replay & offline support
 *  • Graceful client-side Firestore aggregation fallback when offline or before
 *    Cloud Functions are deployed
 *  • Public share link creation (`/wrapped/:token`) + native Share sheet helper
 * ─────────────────────────────────────────────────────────────────────────────
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Share } from 'react-native';
import { httpsCallable } from 'firebase/functions';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { getFirebaseFirestore, getFirebaseFunctions } from '@/src/firebase/firebaseApp';
import { ExplorerLevelService } from '@/src/services/profile/ExplorerLevelService';
import { isProActive } from '@/src/utils/proStatus';
import type {
  TravelWrappedData,
  WrappedArchetype,
  WrappedCoord,
  WrappedRoute,
} from '@/src/types/travelWrapped';

const CACHE_PREFIX = 'tics_travel_wrapped_v1';
const WEB_PORTAL_BASE = (
  process.env.EXPO_PUBLIC_WEB_PORTAL_URL || 'https://tics-portal.web.app'
).replace(/\/$/, '');

const PLACE_COORDS: Record<string, { lat: number; lng: number; country: string; city: string }> = {
  EBB: { lat: 0.0424, lng: 32.4435, country: 'UG', city: 'Entebbe' },
  KAMPALA: { lat: 0.3476, lng: 32.5825, country: 'UG', city: 'Kampala' },
  NBO: { lat: -1.3192, lng: 36.9278, country: 'KE', city: 'Nairobi' },
  MBA: { lat: -4.0348, lng: 39.5942, country: 'KE', city: 'Mombasa' },
  KGL: { lat: -1.9686, lng: 30.1395, country: 'RW', city: 'Kigali' },
  DAR: { lat: -6.8781, lng: 39.2026, country: 'TZ', city: 'Dar es Salaam' },
  ZNZ: { lat: -6.222, lng: 39.2249, country: 'TZ', city: 'Zanzibar' },
  ADD: { lat: 8.9779, lng: 38.7993, country: 'ET', city: 'Addis Ababa' },
  JNB: { lat: -26.1392, lng: 28.246, country: 'ZA', city: 'Johannesburg' },
  CPT: { lat: -33.9648, lng: 18.6017, country: 'ZA', city: 'Cape Town' },
  DXB: { lat: 25.2532, lng: 55.3657, country: 'AE', city: 'Dubai' },
  DOH: { lat: 25.2731, lng: 51.6081, country: 'QA', city: 'Doha' },
  LHR: { lat: 51.47, lng: -0.4543, country: 'GB', city: 'London' },
  AMS: { lat: 52.3105, lng: 4.7683, country: 'NL', city: 'Amsterdam' },
  CDG: { lat: 49.0097, lng: 2.5479, country: 'FR', city: 'Paris' },
  JFK: { lat: 40.6413, lng: -73.7781, country: 'US', city: 'New York' },
  BWINDI: { lat: -1.0333, lng: 29.6833, country: 'UG', city: 'Bwindi' },
  JINJA: { lat: 0.4479, lng: 33.2026, country: 'UG', city: 'Jinja' },
  MURCHISON: { lat: 2.2783, lng: 31.685, country: 'UG', city: 'Murchison Falls' },
};

const CITY_LOOKUP: Record<string, string> = {
  entebbe: 'EBB',
  kampala: 'KAMPALA',
  uganda: 'EBB',
  nairobi: 'NBO',
  kenya: 'NBO',
  mombasa: 'MBA',
  kigali: 'KGL',
  rwanda: 'KGL',
  'dar es salaam': 'DAR',
  zanzibar: 'ZNZ',
  'addis ababa': 'ADD',
  johannesburg: 'JNB',
  'cape town': 'CPT',
  dubai: 'DXB',
  doha: 'DOH',
  london: 'LHR',
  amsterdam: 'AMS',
  paris: 'CDG',
  'new york': 'JFK',
  bwindi: 'BWINDI',
  jinja: 'JINJA',
  murchison: 'MURCHISON',
};

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function cacheKey(uid: string, year: number): string {
  return `${CACHE_PREFIX}_${uid}_${year}`;
}

function haversineKm(a: WrappedCoord, b: WrappedCoord): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

function resolvePlace(
  raw?: string | null,
  airport?: { airportCode?: string; city?: string; countryCode?: string } | null,
): { code: string | null; coords: WrappedCoord | null; country: string | null; city: string | null } {
  const code = airport?.airportCode?.trim().toUpperCase();
  if (code && PLACE_COORDS[code]) {
    const p = PLACE_COORDS[code]!;
    return { code, coords: { lat: p.lat, lng: p.lng }, country: p.country, city: airport?.city || p.city };
  }
  const label = (raw || '').trim();
  if (label) {
    const match = label.match(/\b([A-Z]{3})\b/);
    if (match && PLACE_COORDS[match[1]!]) {
      const p = PLACE_COORDS[match[1]!]!;
      return { code: match[1]!, coords: { lat: p.lat, lng: p.lng }, country: p.country, city: p.city };
    }
    const lower = label.toLowerCase();
    for (const [needle, key] of Object.entries(CITY_LOOKUP)) {
      if (lower.includes(needle) && PLACE_COORDS[key]) {
        const p = PLACE_COORDS[key]!;
        return { code: key.length === 3 ? key : null, coords: { lat: p.lat, lng: p.lng }, country: p.country, city: p.city };
      }
    }
  }
  return {
    code: code || null,
    coords: null,
    country: airport?.countryCode?.trim().toUpperCase() || null,
    city: airport?.city?.trim() || (label ? label.split(',')[0]?.trim() || null : null),
  };
}

function pickTop(counts: Record<string, number>): { key: string | null; count: number } {
  let best: string | null = null;
  let max = 0;
  for (const [k, v] of Object.entries(counts)) {
    if (v > max) {
      best = k;
      max = v;
    }
  }
  return { key: best, count: max };
}

function parseMs(val: any): number | null {
  if (!val) return null;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?._seconds === 'number') return val._seconds * 1000;
  return null;
}

function randomToken(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = '';
  for (let i = 0; i < 22; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

/**
 * Local Firestore aggregation fallback so Travel Wrapped works seamlessly
 * even offline or before Cloud Functions deployment.
 */
async function computeWrappedLocally(uid: string, year: number): Promise<TravelWrappedData> {
  const db = getFirebaseFirestore();
  const [userSnap, tripsSnap, assignSnap, reqSnap, recSnap, savedSnap, searchSnap] = await Promise.all([
    getDoc(doc(db, 'users', uid)).catch(() => null),
    getDocs(query(collection(db, 'trips'), where('userId', '==', uid))).catch(() => null),
    getDocs(query(collection(db, 'assignments'), where('travelerId', '==', uid))).catch(() => null),
    getDocs(query(collection(db, 'travelRequests'), where('travelerId', '==', uid))).catch(() => null),
    getDocs(query(collection(db, 'recoveryPlans'), where('travelerId', '==', uid))).catch(() => null),
    getDocs(query(collection(db, 'savedPlaces'), where('userId', '==', uid))).catch(() => null),
    getDocs(query(collection(db, 'searchHistory'), where('userId', '==', uid))).catch(() => null),
  ]);

  const userData: any = userSnap?.exists() ? userSnap.data() : {};
  const displayName =
    String(userData?.name || '').trim() ||
    String(userData?.email || '').split('@')[0] ||
    'TICS Explorer';

  const yearTrips: Array<Record<string, any> & { id: string }> = (tripsSnap?.docs ?? [])
    .map((d): Record<string, any> & { id: string } => ({ ...(d.data() as Record<string, any>), id: d.id }))
    .filter((t) => {
      const ms = parseMs(t.departureTime) ?? parseMs(t.arrivalTime) ?? parseMs(t.createdAt);
      return ms != null && new Date(ms).getFullYear() === year;
    });

  const countriesSet = new Set<string>();
  const citiesSet = new Set<string>();
  const destCounts: Record<string, number> = {};
  const airlineCounts: Record<string, number> = {};
  const monthCounts: Record<string, number> = {};
  const companions = new Set<string>();

  let completedTrips = 0;
  let upcomingTrips = 0;
  let daysOnTheRoad = 0;
  let totalDistanceKm = 0;
  const routes: WrappedRoute[] = [];
  let farthestTrip: TravelWrappedData['highlights']['farthestTrip'] = null;
  const now = Date.now();

  for (const t of yearTrips) {
    const depMs = parseMs(t.departureTime);
    const arrMs = parseMs(t.arrivalTime);
    const st = String(t.status || '').toLowerCase();

    if (st === 'completed' || (arrMs != null && arrMs < now && st !== 'canceled' && st !== 'cancelled')) {
      completedTrips++;
    } else if (st !== 'canceled' && st !== 'cancelled') {
      upcomingTrips++;
    }

    daysOnTheRoad += depMs && arrMs && arrMs > depMs
      ? Math.max(1, Math.min(90, Math.round((arrMs - depMs) / 86_400_000)))
      : 1;

    if (depMs) {
      const m = MONTHS[new Date(depMs).getMonth()]!;
      monthCounts[m] = (monthCounts[m] || 0) + 1;
    }

    const fromP = resolvePlace(t.from, t.departureAirport);
    const toP = resolvePlace(t.to, t.destinationAirport);
    if (toP.country) countriesSet.add(toP.country);
    if (toP.city) {
      citiesSet.add(toP.city);
      destCounts[toP.city] = (destCounts[toP.city] || 0) + 1;
    }
    if (typeof t.airline === 'string' && t.airline.trim()) {
      airlineCounts[t.airline.trim()] = (airlineCounts[t.airline.trim()] || 0) + 1;
    }
    if (Array.isArray(t.companionUids)) {
      t.companionUids.forEach((c: any) => {
        if (typeof c === 'string' && c && c !== uid) companions.add(c);
      });
    }

    let distKm = typeof t.distanceKm === 'number' && t.distanceKm > 0 ? Math.round(t.distanceKm) : 0;
    if (!distKm && fromP.coords && toP.coords) distKm = haversineKm(fromP.coords, toP.coords);
    if (!distKm && t.from && t.to && t.from !== t.to) distKm = 680;
    totalDistanceKm += distKm;

    const route: WrappedRoute = {
      tripId: t.id,
      title: String(t.title || `${t.from || 'Origin'} → ${t.to || 'Destination'}`),
      from: fromP.city || String(t.from || 'Origin'),
      to: toP.city || String(t.to || 'Destination'),
      fromCode: fromP.code,
      toCode: toP.code,
      fromCoords: fromP.coords,
      toCoords: toP.coords,
      distanceKm: distKm,
      airline: typeof t.airline === 'string' && t.airline.trim() ? t.airline.trim() : null,
      departureTime: typeof t.departureTime === 'string' ? t.departureTime : new Date().toISOString(),
    };
    routes.push(route);

    if (!farthestTrip || distKm > farthestTrip.distanceKm) {
      farthestTrip = { title: route.title, from: route.from, to: route.to, distanceKm: distKm };
    }
  }

  if (countriesSet.size === 0 && Array.isArray(userData?.visitedCountries)) {
    userData.visitedCountries.forEach((c: any) => {
      if (typeof c === 'string' && c.trim()) countriesSet.add(c.trim().toUpperCase());
    });
  }

  let disruptionsSurvived = 0;
  let recoveryPlansCompleted = 0;
  let estimatedMinutesSaved = 0;
  (recSnap?.docs ?? []).forEach((d) => {
    const data = d.data();
    const ms = parseMs(data.createdAt || data.updatedAt);
    if (ms && new Date(ms).getFullYear() !== year) return;
    disruptionsSurvived++;
    if (data.status === 'completed' || data.status === 'accepted') {
      recoveryPlansCompleted++;
      estimatedMinutesSaved += 75;
    } else {
      estimatedMinutesSaved += 35;
    }
  });

  let ridesCompleted = 0;
  let groundMeters = 0;
  let groundSeconds = 0;
  const opCounts: Record<string, number> = {};
  (assignSnap?.docs ?? []).forEach((d) => {
    const data = d.data();
    const ms = parseMs(data.completedAt || data.updatedAt || data.createdAt);
    if (ms && new Date(ms).getFullYear() !== year) return;
    if (data.status === 'completed') {
      ridesCompleted++;
      groundMeters += typeof data.finalDistanceMeters === 'number' ? data.finalDistanceMeters : 18_500;
      groundSeconds += typeof data.rideDurationSeconds === 'number' ? data.rideDurationSeconds : 1800;
    }
    if (typeof data.operatorName === 'string' && data.operatorName.trim()) {
      opCounts[data.operatorName.trim()] = (opCounts[data.operatorName.trim()] || 0) + 1;
    }
  });

  let travelRequestsCompleted = 0;
  (reqSnap?.docs ?? []).forEach((d) => {
    const data = d.data();
    if (data.status === 'completed' || data.status === 'confirmed') travelRequestsCompleted++;
    if (typeof data.operatorName === 'string' && data.operatorName.trim()) {
      opCounts[data.operatorName.trim()] = (opCounts[data.operatorName.trim()] || 0) + 1;
    }
  });

  const savedNames: string[] = [];
  const catCounts: Record<string, number> = {};
  (savedSnap?.docs ?? []).forEach((d) => {
    const data = d.data();
    const n = String(data.name || data.title || data.destinationName || '').trim();
    if (n) savedNames.push(n);
    const cat = String(data.category || '').trim();
    if (cat) catCounts[cat] = (catCounts[cat] || 0) + 1;
  });

  const searchTerms: Record<string, number> = {};
  (searchSnap?.docs ?? []).forEach((d) => {
    const term = String(d.data().query || d.data().term || '').trim();
    if (term.length >= 3) searchTerms[term] = (searchTerms[term] || 0) + 1;
  });

  const topDreamDestination = pickTop(searchTerms).key || savedNames[0] || null;
  const topCategories = Object.entries(catCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
  const mode: 'traveler' | 'dreamer' = yearTrips.length > 0 || ridesCompleted > 0 ? 'traveler' : 'dreamer';

  const totalXP = typeof userData?.totalXP === 'number' ? userData.totalXP : 0;
  const xpInfo = ExplorerLevelService.calculate(totalXP);
  const levelTitle = ExplorerLevelService.getLevelTitle(xpInfo.level);
  const percentileTop = Math.max(
    1,
    Math.min(45, Math.round(50 - Math.min(48, yearTrips.length * 6 + totalXP / 250 + countriesSet.size * 3))),
  );

  const archetype: WrappedArchetype =
    mode === 'dreamer'
      ? {
          title: 'The Horizon Architect',
          tagline: 'Mapping tomorrow’s legendary routes today.',
          badgeIcon: 'compass',
          paletteKey: 'aurora',
          summary:
            savedNames.length > 0
              ? `You bookmarked ${savedNames.length} dream destination${savedNames.length === 1 ? '' : 's'}—your compass is locked in for ${year + 1}.`
              : 'Every unforgettable trip begins with curiosity. You set your sights on new horizons with TICS.',
        }
      : disruptionsSurvived >= 2
        ? {
            title: 'The Unshakeable Navigator',
            tagline: 'Delays tried. You arrived anyway.',
            badgeIcon: 'shield-checkmark',
            paletteKey: 'crimson',
            summary: `Navigating ${disruptionsSurvived} travel disruptions with ease, nothing stood between you and touchdown.`,
          }
        : totalDistanceKm >= 15_000 || countriesSet.size >= 4
          ? {
              title: 'The Continental Voyager',
              tagline: 'Time zones are just suggestions.',
              badgeIcon: 'earth',
              paletteKey: 'midnight',
              summary: `Covering ${totalDistanceKm.toLocaleString()} km across ${Math.max(1, countriesSet.size)} countries, you made every boarding pass count.`,
            }
          : {
              title: 'The Savannah Strategist',
              tagline: 'Purposeful journeys, zero wasted miles.',
              badgeIcon: 'airplane',
              paletteKey: 'savannah',
              summary: `${yearTrips.length} journey${yearTrips.length === 1 ? '' : 's'} and ${daysOnTheRoad} days in motion—you travel with rhythm and intention.`,
            };

  const nextDest = topDreamDestination || (countriesSet.has('UG') ? 'Zanzibar, Tanzania' : 'Bwindi Impenetrable Forest, Uganda');
  const busiest = pickTop(monthCounts);

  return {
    year,
    userId: uid,
    displayName,
    mode,
    generatedAt: new Date().toISOString(),
    aiEnhanced: false,
    stats: {
      totalTrips: yearTrips.length,
      completedTrips,
      upcomingTrips,
      daysOnTheRoad,
      totalDistanceKm,
      earthLapsPercent: Math.round((totalDistanceKm / 40_075) * 100),
      countriesCount: countriesSet.size,
      countriesVisited: Array.from(countriesSet),
      citiesCount: citiesSet.size,
      citiesVisited: Array.from(citiesSet),
    },
    routes: routes.slice(0, 20),
    highlights: {
      topDestination: pickTop(destCounts).key,
      farthestTrip,
      topAirline: pickTop(airlineCounts).key,
      busiestMonth: busiest.key,
      busiestMonthCount: busiest.count,
    },
    archetype,
    resilience: {
      disruptionsSurvived,
      recoveryPlansCompleted,
      estimatedMinutesSaved,
      topDisruptionType: disruptionsSurvived > 0 ? 'flight_delay' : null,
    },
    lastMile: {
      ridesCompleted,
      groundDistanceKm: Math.round(groundMeters / 1000),
      groundMinutes: Math.round(groundSeconds / 60),
      favoriteOperatorName: pickTop(opCounts).key,
      travelRequestsCompleted,
    },
    wanderlust: {
      savedPlacesCount: savedNames.length,
      searchesCount: searchSnap?.size ?? 0,
      interactionsCount: 0,
      topDreamDestination,
      topCategories,
      dreamVsRealityLine: topDreamDestination
        ? `You kept coming back to ${topDreamDestination}—make it your headline trip for ${year + 1}.`
        : `You turned curiosity into momentum. Bookmark places in Explore to shape your ${year + 1} route.`,
    },
    rank: {
      totalXP,
      level: xpInfo.level,
      levelTitle,
      percentileTop,
      companionsCount: companions.size,
      isPro: isProActive(userData),
    },
    nextYear: {
      year: year + 1,
      destination: nextDest,
      reason: topDreamDestination
        ? `Your ${year} bookmarks and searches point straight to ${nextDest}.`
        : `A fresh chapter with seamless TICS flight monitoring and vetted local operators.`,
      bestMonth: 'July',
      proItineraryTeaser: [
        `Day 1: VIP airport touchdown & private TICS operator transfer in ${nextDest}`,
        `Day 2: Guided signature excursion timed around optimal weather windows`,
        `Day 3: Local culinary stop & stress-free departure with live flight shield`,
      ],
    },
  };
}

export const TravelWrappedService = {
  /**
   * Load cached Travel Wrapped immediately if available in AsyncStorage.
   */
  async getCached(uid: string, year: number): Promise<TravelWrappedData | null> {
    try {
      const raw = await AsyncStorage.getItem(cacheKey(uid, year));
      return raw ? (JSON.parse(raw) as TravelWrappedData) : null;
    } catch {
      return null;
    }
  },

  /**
   * Fetch or generate Travel Wrapped for the given year.
   * Prefers the server-authoritative Cloud Function (which includes Gemini AI
   * archetype generation) and falls back cleanly to Firestore local aggregation.
   */
  async fetchOrGenerate(
    uid: string,
    year: number,
    options: { forceRefresh?: boolean } = {},
  ): Promise<TravelWrappedData> {
    const { forceRefresh = false } = options;

    if (!forceRefresh) {
      // 1. Check Firestore server-cached snapshot first (fast read)
      try {
        const db = getFirebaseFirestore();
        const snap = await getDoc(doc(db, 'users', uid, 'wrapped', String(year)));
        if (snap.exists()) {
          const data = snap.data() as TravelWrappedData;
          await AsyncStorage.setItem(cacheKey(uid, year), JSON.stringify(data)).catch(() => null);
          return data;
        }
      } catch {
        // Proceed to callable
      }
    }

    // 2. Call server Cloud Function
    try {
      const fn = httpsCallable<
        { year: number; forceRefresh: boolean },
        { ok: boolean; wrapped: TravelWrappedData }
      >(getFirebaseFunctions(), 'generateTravelWrapped');
      const res = await fn({ year, forceRefresh });
      if (res.data?.ok && res.data.wrapped) {
        await AsyncStorage.setItem(cacheKey(uid, year), JSON.stringify(res.data.wrapped)).catch(() => null);
        return res.data.wrapped;
      }
    } catch {
      // Cloud Function not deployed yet or offline — fall back silently to local Firestore aggregation
    }

    // 3. Fallback: local Firestore aggregation
    const localData = await computeWrappedLocally(uid, year);
    await AsyncStorage.setItem(cacheKey(uid, year), JSON.stringify(localData)).catch(() => null);
    return localData;
  },

  /**
   * Create a public share link (`/wrapped/:token`) and return its full URL.
   */
  async createShareLink(uid: string, wrapped: TravelWrappedData): Promise<{ token: string; url: string }> {
    try {
      const fn = httpsCallable<
        { year: number; kind: 'traveler' },
        { ok: boolean; token: string; sharePath: string }
      >(getFirebaseFunctions(), 'createWrappedShareLink');
      const res = await fn({ year: wrapped.year, kind: 'traveler' });
      if (res.data?.ok && res.data.token) {
        return {
          token: res.data.token,
          url: `${WEB_PORTAL_BASE}${res.data.sharePath}`,
        };
      }
    } catch {
      // Cloud Function not deployed yet — write sanitized share link directly to Firestore
    }

    // Direct Firestore fallback (permitted by `wrappedShareLinks/{token}` owner create rule)
    const db = getFirebaseFirestore();
    const token = randomToken();
    const expiresAt = new Date(Date.now() + 90 * 86_400_000).toISOString();
    await setDoc(doc(db, 'wrappedShareLinks', token), {
      ownerId: uid,
      kind: 'traveler',
      year: wrapped.year,
      active: true,
      views: 0,
      expiresAt,
      snapshot: {
        kind: 'traveler',
        year: wrapped.year,
        displayName: wrapped.displayName.split(' ')[0],
        mode: wrapped.mode,
        stats: wrapped.stats,
        highlights: wrapped.highlights,
        archetype: wrapped.archetype,
        resilience: wrapped.resilience,
        lastMile: {
          ridesCompleted: wrapped.lastMile.ridesCompleted,
          groundDistanceKm: wrapped.lastMile.groundDistanceKm,
          favoriteOperatorName: wrapped.lastMile.favoriteOperatorName,
        },
        wanderlust: {
          savedPlacesCount: wrapped.wanderlust.savedPlacesCount,
          topDreamDestination: wrapped.wanderlust.topDreamDestination,
        },
        rank: {
          level: wrapped.rank.level,
          levelTitle: wrapped.rank.levelTitle,
          percentileTop: wrapped.rank.percentileTop,
        },
        nextYear: {
          year: wrapped.nextYear.year,
          destination: wrapped.nextYear.destination,
        },
      },
      createdAt: serverTimestamp(),
    });

    return { token, url: `${WEB_PORTAL_BASE}/wrapped/${token}` };
  },

  /**
   * Open the native OS share sheet with a viral-ready Travel Wrapped message + link.
   */
  async shareWrapped(uid: string, wrapped: TravelWrappedData): Promise<{ url: string }> {
    const { url } = await this.createShareLink(uid, wrapped);
    const headline =
      wrapped.mode === 'traveler'
        ? `✈️ My ${wrapped.year} TICS Travel Wrapped: ${wrapped.stats.totalDistanceKm.toLocaleString()} km across ${Math.max(1, wrapped.stats.countriesCount)} countr${wrapped.stats.countriesCount === 1 ? 'y' : 'ies'}!`
        : `🌍 My ${wrapped.year} TICS Wanderlust Wrapped: ${wrapped.wanderlust.savedPlacesCount} dream spots mapped!`;

    const message = [
      headline,
      `🧭 Archetype: ${wrapped.archetype.title} — "${wrapped.archetype.tagline}"`,
      wrapped.resilience.disruptionsSurvived > 0
        ? `🛡️ Disruptions survived with TICS Shield: ${wrapped.resilience.disruptionsSurvived}`
        : `🏆 Top ${wrapped.rank.percentileTop}% of TICS Explorers`,
      `✨ Next up in ${wrapped.nextYear.year}: ${wrapped.nextYear.destination}`,
      '',
      `View my full Travel Passport: ${url}`,
    ].join('\n');

    await Share.share({
      title: `My ${wrapped.year} TICS Travel Wrapped`,
      message,
      url,
    });

    return { url };
  },
};
