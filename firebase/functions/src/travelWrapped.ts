/**
 * travelWrapped.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * TICS Year in Travel ("Travel Wrapped") & Operator Year Wrapped Engine.
 *
 * Server-authoritative Cloud Functions:
 *  • `generateTravelWrapped`   — Aggregates a traveler's full year across trips,
 *      recovery plans, last-mile assignments, saved places, search history, and
 *      XP, enriches with a Gemini AI archetype & 2027 prediction, and caches the
 *      immutable snapshot at `users/{uid}/wrapped/{year}`.
 *  • `generateOperatorWrapped` — Aggregates an operator's year across pickups,
 *      travel requests, recovery assists, reviews, and fleet metrics, cached at
 *      `operators/{uid}/wrapped/{year}`.
 *  • `createWrappedShareLink`  — Generates a sanitized public share token at
 *      `wrappedShareLinks/{token}` for WhatsApp/IG/Web viral sharing.
 *  • `getPublicWrappedShare`   — Public token lookup (no auth required) for the
 *      Web Portal `/wrapped/:token` preview page.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as admin from 'firebase-admin';
import * as crypto from 'crypto';
import { logger } from 'firebase-functions';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { GEMINI_API_KEY } from './secrets';

/* ─── Shared Types ────────────────────────────────────────────────────────── */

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

export interface WrappedArchetype {
  title: string;
  tagline: string;
  badgeIcon: string;
  paletteKey: 'aurora' | 'savannah' | 'midnight' | 'emerald' | 'crimson';
  summary: string;
}

export interface TravelWrappedData {
  year: number;
  userId: string;
  displayName: string;
  mode: 'traveler' | 'dreamer';
  generatedAt: string;
  aiEnhanced: boolean;

  // Slide 1: Headline numbers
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

  // Slide 2: Routes & Map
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

  // Slide 3: AI Archetype
  archetype: WrappedArchetype;

  // Slide 4: TICS Signature — Disruptions Survived
  resilience: {
    disruptionsSurvived: number;
    recoveryPlansCompleted: number;
    estimatedMinutesSaved: number;
    topDisruptionType: string | null;
  };

  // Slide 5: Last-Mile & Ground Miles
  lastMile: {
    ridesCompleted: number;
    groundDistanceKm: number;
    groundMinutes: number;
    favoriteOperatorName: string | null;
    travelRequestsCompleted: number;
  };

  // Slide 6: Dream vs. Reality
  wanderlust: {
    savedPlacesCount: number;
    searchesCount: number;
    interactionsCount: number;
    topDreamDestination: string | null;
    topCategories: string[];
    dreamVsRealityLine: string;
  };

  // Slide 7: Crew & Explorer Rank
  rank: {
    totalXP: number;
    level: number;
    levelTitle: string;
    percentileTop: number; // e.g. 8 => "Top 8% of TICS Explorers"
    companionsCount: number;
    isPro: boolean;
  };

  // Slide 8: Next-Year Prediction & Pro Teaser
  nextYear: {
    year: number;
    destination: string;
    reason: string;
    bestMonth: string;
    proItineraryTeaser: string[];
  };
}

export interface OperatorWrappedData {
  year: number;
  operatorId: string;
  operatorName: string;
  location: string | null;
  generatedAt: string;
  aiEnhanced: boolean;
  stats: {
    totalTravelersMoved: number;
    completedPickups: number;
    totalGroundKm: number;
    totalGroundHours: number;
    completedBookings: number;
    disruptionsAssisted: number;
    averageRating: number;
    totalReviews: number;
    fleetSize: number;
    acceptanceRate: number;
    avgResponseMinutes: number;
    busiestMonth: string | null;
  };
  award: {
    title: string;
    tagline: string;
    summary: string;
    paletteKey: 'aurora' | 'savannah' | 'midnight' | 'emerald';
  };
}

/* ─── Airport & City Coordinates Lookup (Fast Haversine Distance) ─────────── */

const PLACE_COORDS: Record<string, { lat: number; lng: number; country: string; city: string }> = {
  EBB: { lat: 0.0424, lng: 32.4435, country: 'UG', city: 'Entebbe' },
  KLA: { lat: 0.3476, lng: 32.5825, country: 'UG', city: 'Kampala' },
  NBO: { lat: -1.3192, lng: 36.9278, country: 'KE', city: 'Nairobi' },
  MBA: { lat: -4.0348, lng: 39.5942, country: 'KE', city: 'Mombasa' },
  KGL: { lat: -1.9686, lng: 30.1395, country: 'RW', city: 'Kigali' },
  DAR: { lat: -6.8781, lng: 39.2026, country: 'TZ', city: 'Dar es Salaam' },
  JRO: { lat: -3.4294, lng: 37.0745, country: 'TZ', city: 'Kilimanjaro' },
  ZNZ: { lat: -6.222, lng: 39.2249, country: 'TZ', city: 'Zanzibar' },
  ADD: { lat: 8.9779, lng: 38.7993, country: 'ET', city: 'Addis Ababa' },
  JNB: { lat: -26.1392, lng: 28.246, country: 'ZA', city: 'Johannesburg' },
  CPT: { lat: -33.9648, lng: 18.6017, country: 'ZA', city: 'Cape Town' },
  CAI: { lat: 30.1219, lng: 31.4056, country: 'EG', city: 'Cairo' },
  LOS: { lat: 6.5774, lng: 3.3212, country: 'NG', city: 'Lagos' },
  ACC: { lat: 5.6052, lng: -0.1668, country: 'GH', city: 'Accra' },
  CMN: { lat: 33.3675, lng: -7.5899, country: 'MA', city: 'Casablanca' },
  DXB: { lat: 25.2532, lng: 55.3657, country: 'AE', city: 'Dubai' },
  DOH: { lat: 25.2731, lng: 51.6081, country: 'QA', city: 'Doha' },
  IST: { lat: 41.2753, lng: 28.7519, country: 'TR', city: 'Istanbul' },
  LHR: { lat: 51.47, lng: -0.4543, country: 'GB', city: 'London' },
  LGW: { lat: 51.1537, lng: -0.1821, country: 'GB', city: 'London' },
  AMS: { lat: 52.3105, lng: 4.7683, country: 'NL', city: 'Amsterdam' },
  CDG: { lat: 49.0097, lng: 2.5479, country: 'FR', city: 'Paris' },
  FRA: { lat: 50.0379, lng: 8.5622, country: 'DE', city: 'Frankfurt' },
  BRU: { lat: 50.9014, lng: 4.4844, country: 'BE', city: 'Brussels' },
  ZRH: { lat: 47.4647, lng: 8.5492, country: 'CH', city: 'Zurich' },
  FCO: { lat: 41.8003, lng: 12.2389, country: 'IT', city: 'Rome' },
  MAD: { lat: 40.4983, lng: -3.5676, country: 'ES', city: 'Madrid' },
  JFK: { lat: 40.6413, lng: -73.7781, country: 'US', city: 'New York' },
  IAD: { lat: 38.9531, lng: -77.4565, country: 'US', city: 'Washington' },
  LAX: { lat: 33.9416, lng: -118.4085, country: 'US', city: 'Los Angeles' },
  YYZ: { lat: 43.6777, lng: -79.6248, country: 'CA', city: 'Toronto' },
  BOM: { lat: 19.0896, lng: 72.8656, country: 'IN', city: 'Mumbai' },
  DEL: { lat: 28.5562, lng: 77.1, country: 'IN', city: 'Delhi' },
  SIN: { lat: 1.3644, lng: 103.9915, country: 'SG', city: 'Singapore' },
  BKK: { lat: 13.69, lng: 100.7501, country: 'TH', city: 'Bangkok' },
  NRT: { lat: 35.772, lng: 140.3929, country: 'JP', city: 'Tokyo' },
  SYD: { lat: -33.9399, lng: 151.1753, country: 'AU', city: 'Sydney' },
  // Uganda / East Africa iconic destinations
  BWINDI: { lat: -1.0333, lng: 29.6833, country: 'UG', city: 'Bwindi' },
  JINJA: { lat: 0.4479, lng: 33.2026, country: 'UG', city: 'Jinja' },
  MURCHISON: { lat: 2.2783, lng: 31.685, country: 'UG', city: 'Murchison Falls' },
  KAMPALA: { lat: 0.3476, lng: 32.5825, country: 'UG', city: 'Kampala' },
  ENTEBBE: { lat: 0.0424, lng: 32.4435, country: 'UG', city: 'Entebbe' },
  QUEEN_ELIZABETH: { lat: -0.1945, lng: 29.9977, country: 'UG', city: 'Queen Elizabeth NP' },
  SERENGETI: { lat: -2.3333, lng: 34.8333, country: 'TZ', city: 'Serengeti' },
  MASAI_MARA: { lat: -1.4061, lng: 35.0172, country: 'KE', city: 'Maasai Mara' },
};

const CITY_NAME_LOOKUP: Record<string, string> = {
  entebbe: 'EBB',
  kampala: 'KAMPALA',
  uganda: 'EBB',
  nairobi: 'NBO',
  kenya: 'NBO',
  mombasa: 'MBA',
  kigali: 'KGL',
  rwanda: 'KGL',
  'dar es salaam': 'DAR',
  kilimanjaro: 'JRO',
  zanzibar: 'ZNZ',
  tanzania: 'DAR',
  'addis ababa': 'ADD',
  ethiopia: 'ADD',
  johannesburg: 'JNB',
  'cape town': 'CPT',
  'south africa': 'JNB',
  cairo: 'CAI',
  egypt: 'CAI',
  lagos: 'LOS',
  accra: 'ACC',
  casablanca: 'CMN',
  dubai: 'DXB',
  doha: 'DOH',
  istanbul: 'IST',
  london: 'LHR',
  amsterdam: 'AMS',
  paris: 'CDG',
  frankfurt: 'FRA',
  brussels: 'BRU',
  zurich: 'ZRH',
  rome: 'FCO',
  madrid: 'MAD',
  'new york': 'JFK',
  washington: 'IAD',
  'los angeles': 'LAX',
  toronto: 'YYZ',
  mumbai: 'BOM',
  delhi: 'DEL',
  singapore: 'SIN',
  bangkok: 'BKK',
  tokyo: 'NRT',
  sydney: 'SYD',
  bwindi: 'BWINDI',
  jinja: 'JINJA',
  murchison: 'MURCHISON',
  'queen elizabeth': 'QUEEN_ELIZABETH',
  serengeti: 'SERENGETI',
  mara: 'MASAI_MARA',
};

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const LEVEL_TITLES = [
  'First-Time Flyer',
  'Curious Wanderer',
  'Horizon Seeker',
  'Savannah Pathfinder',
  'Continental Navigator',
  'Global Voyager',
  'Apex Trailblazer',
  'TICS Legend',
];

/* ─── Helpers ─────────────────────────────────────────────────────────────── */

function requireAuth(request: { auth?: { uid: string; token?: Record<string, any> } }): string {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  return request.auth.uid;
}

async function hasOperatorRole(uid: string, token?: Record<string, any>): Promise<boolean> {
  if (token?.role === 'operator' || token?.role === 'admin') return true;
  const snap = await admin.firestore().collection('users').doc(uid).get();
  const role = snap.data()?.role;
  return role === 'operator' || role === 'admin';
}

function generateToken(bytes = 18): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function haversineKm(a: WrappedCoord, b: WrappedCoord): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinDLng * sinDLng;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

function resolvePlace(
  rawLabel?: string | null,
  airportObj?: { airportCode?: string; city?: string; countryCode?: string } | null,
): { code: string | null; coords: WrappedCoord | null; country: string | null; city: string | null } {
  const codeCandidate = airportObj?.airportCode?.trim().toUpperCase();
  if (codeCandidate && PLACE_COORDS[codeCandidate]) {
    const p = PLACE_COORDS[codeCandidate]!;
    return { code: codeCandidate, coords: { lat: p.lat, lng: p.lng }, country: p.country, city: airportObj?.city || p.city };
  }

  const label = (rawLabel || '').trim();
  if (label) {
    // Check 3-letter IATA code inside string like "Entebbe (EBB)" or "EBB"
    const iataMatch = label.match(/\b([A-Z]{3})\b/);
    if (iataMatch && PLACE_COORDS[iataMatch[1]!]) {
      const code = iataMatch[1]!;
      const p = PLACE_COORDS[code]!;
      return { code, coords: { lat: p.lat, lng: p.lng }, country: p.country, city: p.city };
    }

    const lower = label.toLowerCase();
    for (const [needle, key] of Object.entries(CITY_NAME_LOOKUP)) {
      if (lower.includes(needle) && PLACE_COORDS[key]) {
        const p = PLACE_COORDS[key]!;
        return { code: key.length === 3 ? key : null, coords: { lat: p.lat, lng: p.lng }, country: p.country, city: p.city };
      }
    }
  }

  const fallbackCountry = airportObj?.countryCode?.trim().toUpperCase() || null;
  const fallbackCity = airportObj?.city?.trim() || (label ? label.split(',')[0]?.trim() || null : null);
  return { code: codeCandidate || null, coords: null, country: fallbackCountry, city: fallbackCity };
}

function parseTimestampMs(val: any): number | null {
  if (!val) return null;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?._seconds === 'number') return val._seconds * 1000;
  return null;
}

function isInYear(val: any, year: number): boolean {
  const ms = parseTimestampMs(val);
  if (ms == null) return false;
  return new Date(ms).getUTCFullYear() === year;
}

function computeLevel(totalXP: number): { level: number; levelTitle: string } {
  const level = Math.max(1, Math.floor(Math.sqrt(Math.max(0, totalXP) / 100)) + 1);
  const idx = Math.min(LEVEL_TITLES.length - 1, level - 1);
  return { level, levelTitle: LEVEL_TITLES[idx]! };
}

function pickTopKey(counts: Record<string, number>): { key: string | null; count: number } {
  let bestKey: string | null = null;
  let bestCount = 0;
  for (const [k, c] of Object.entries(counts)) {
    if (c > bestCount) {
      bestKey = k;
      bestCount = c;
    }
  }
  return { key: bestKey, count: bestCount };
}

/* ─── Gemini Enrichment with Deterministic Fallback ───────────────────────── */

async function callGeminiJson<T>(apiKey: string, systemPrompt: string, userPrompt: string): Promise<T | null> {
  if (!apiKey) return null;
  const models = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
  for (const model of models) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.75,
              maxOutputTokens: 700,
              responseMimeType: 'application/json',
            },
          }),
        },
      );
      clearTimeout(timer);
      if (!resp.ok) continue;
      const json: any = await resp.json();
      const raw = (json?.candidates?.[0]?.content?.parts ?? [])
        .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
        .join('')
        .trim();
      if (!raw) continue;
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      return JSON.parse(cleaned) as T;
    } catch (err) {
      logger.warn(`travelWrapped: Gemini ${model} failed`, err);
    }
  }
  return null;
}

function buildDeterministicArchetype(
  mode: 'traveler' | 'dreamer',
  stats: TravelWrappedData['stats'],
  resilience: TravelWrappedData['resilience'],
  wanderlust: TravelWrappedData['wanderlust'],
): WrappedArchetype {
  if (mode === 'dreamer') {
    return {
      title: 'The Horizon Architect',
      tagline: 'Mapping tomorrow’s legendary routes today.',
      badgeIcon: 'compass',
      paletteKey: 'aurora',
      summary:
        wanderlust.savedPlacesCount > 0
          ? `You curated ${wanderlust.savedPlacesCount} dream spots this year—your passport is warmed up and ready for takeoff.`
          : 'Every iconic journey starts with curiosity. You set your compass on TICS and started charting the map.',
    };
  }
  if (resilience.disruptionsSurvived >= 2) {
    return {
      title: 'The Unshakeable Navigator',
      tagline: 'Delays tried. You arrived anyway.',
      badgeIcon: 'shield-checkmark',
      paletteKey: 'crimson',
      summary: `With ${resilience.disruptionsSurvived} travel disruptions navigated smoothly, nothing could knock your itinerary off course.`,
    };
  }
  if (stats.totalDistanceKm >= 15_000 || stats.countriesCount >= 4) {
    return {
      title: 'The Continental Voyager',
      tagline: 'Time zones are just suggestions.',
      badgeIcon: 'earth',
      paletteKey: 'midnight',
      summary: `Covering ${stats.totalDistanceKm.toLocaleString()} km across ${Math.max(1, stats.countriesCount)} countries, you turned boarding passes into an art form.`,
    };
  }
  if (stats.totalTrips >= 3) {
    return {
      title: 'The Savannah Strategist',
      tagline: 'Purposeful journeys, zero wasted miles.',
      badgeIcon: 'airplane',
      paletteKey: 'savannah',
      summary: `${stats.totalTrips} journeys logged and ${stats.daysOnTheRoad} days in motion—you travel with rhythm and precision.`,
    };
  }
  return {
    title: 'The Dawn Chaser',
    tagline: 'Quality journeys over crowded checklists.',
    badgeIcon: 'sunny',
    paletteKey: 'emerald',
    summary: `You made every mile count this year, turning ${Math.max(1, stats.totalTrips)} trip${stats.totalTrips === 1 ? '' : 's'} into lasting memories.`,
  };
}

/* ─── Callable 1: generateTravelWrapped ───────────────────────────────────── */

export const generateTravelWrapped = onCall(
  { region: 'us-central1', secrets: [GEMINI_API_KEY] },
  async (request) => {
    const uid = requireAuth(request);
    const db = admin.firestore();

    const nowYear = new Date().getUTCFullYear();
    const rawYear = Number((request.data as any)?.year);
    const year = Number.isInteger(rawYear) && rawYear >= 2020 && rawYear <= nowYear + 1 ? rawYear : nowYear;
    const forceRefresh = Boolean((request.data as any)?.forceRefresh);

    const wrappedRef = db.collection('users').doc(uid).collection('wrapped').doc(String(year));

    if (!forceRefresh) {
      const existing = await wrappedRef.get();
      if (existing.exists) {
        const cached = existing.data() as TravelWrappedData;
        const genMs = Date.parse(cached.generatedAt || '');
        // Serve cached snapshot if generated within the last 12 hours
        if (Number.isFinite(genMs) && Date.now() - genMs < 12 * 3_600_000) {
          return { ok: true, cached: true, wrapped: cached };
        }
      }
    }

    // Parallel fetch of all user travel signals
    const [
      userSnap,
      tripsSnap,
      assignmentsSnap,
      travelReqSnap,
      recoverySnap,
      savedPlacesSnap,
      userSavedSnap,
      searchSnap,
      interactionsSnap,
    ] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('trips').where('userId', '==', uid).get(),
      db.collection('assignments').where('travelerId', '==', uid).get().catch(() => null),
      db.collection('travelRequests').where('travelerId', '==', uid).get().catch(() => null),
      db.collection('recoveryPlans').where('travelerId', '==', uid).get().catch(() => null),
      db.collection('savedPlaces').where('userId', '==', uid).get().catch(() => null),
      db.collection('users').doc(uid).collection('saved').get().catch(() => null),
      db.collection('searchHistory').where('userId', '==', uid).limit(100).get().catch(() => null),
      db.collection('users').doc(uid).collection('destinationInteractions').limit(150).get().catch(() => null),
    ]);

    const userData = userSnap.data() || {};
    const displayName =
      String(userData.name || '').trim() ||
      String(userData.email || '').split('@')[0] ||
      'TICS Explorer';

    // 1. Process trips for target year (fallback: if user has trips only in adjacent year and none in target year, keep year-strict)
    const allTrips: Array<Record<string, any> & { id: string }> = tripsSnap.docs.map((d) => ({
      ...(d.data() as Record<string, any>),
      id: d.id,
    }));
    const yearTrips = allTrips.filter((t) => {
      if (isInYear(t.departureTime, year)) return true;
      if (isInYear(t.arrivalTime, year)) return true;
      if (!t.departureTime && isInYear(t.createdAt, year)) return true;
      return false;
    });

    const countriesSet = new Set<string>();
    const citiesSet = new Set<string>();
    const destCounts: Record<string, number> = {};
    const airlineCounts: Record<string, number> = {};
    const monthCounts: Record<string, number> = {};
    const companionSet = new Set<string>();

    let completedTrips = 0;
    let upcomingTrips = 0;
    let daysOnTheRoad = 0;
    let totalDistanceKm = 0;
    const routes: WrappedRoute[] = [];
    let farthestTrip: TravelWrappedData['highlights']['farthestTrip'] = null;

    const nowMs = Date.now();

    for (const t of yearTrips) {
      const status = String(t.status || '').toLowerCase();
      const arrMs = parseTimestampMs(t.arrivalTime);
      const depMs = parseTimestampMs(t.departureTime);

      if (status === 'completed' || (arrMs != null && arrMs < nowMs && status !== 'canceled' && status !== 'cancelled')) {
        completedTrips++;
      } else if (status !== 'canceled' && status !== 'cancelled') {
        upcomingTrips++;
      }

      if (depMs != null && arrMs != null && arrMs > depMs) {
        const days = Math.max(1, Math.min(90, Math.round((arrMs - depMs) / 86_400_000)));
        daysOnTheRoad += days;
      } else {
        daysOnTheRoad += 1;
      }

      if (depMs != null) {
        const mName = MONTHS[new Date(depMs).getUTCMonth()]!;
        monthCounts[mName] = (monthCounts[mName] || 0) + 1;
      }

      const fromPlace = resolvePlace(t.from, t.departureAirport);
      const toPlace = resolvePlace(t.to, t.destinationAirport);

      if (toPlace.country) countriesSet.add(toPlace.country);
      if (toPlace.city) {
        citiesSet.add(toPlace.city);
        destCounts[toPlace.city] = (destCounts[toPlace.city] || 0) + 1;
      } else if (typeof t.to === 'string' && t.to.trim()) {
        const cleanTo = t.to.split(',')[0]!.trim();
        citiesSet.add(cleanTo);
        destCounts[cleanTo] = (destCounts[cleanTo] || 0) + 1;
      }

      if (typeof t.airline === 'string' && t.airline.trim()) {
        const air = t.airline.trim();
        airlineCounts[air] = (airlineCounts[air] || 0) + 1;
      }

      if (Array.isArray(t.companionUids)) {
        t.companionUids.forEach((cid: unknown) => {
          if (typeof cid === 'string' && cid && cid !== uid) companionSet.add(cid);
        });
      }

      let distKm = typeof t.distanceKm === 'number' && t.distanceKm > 0 ? Math.round(t.distanceKm) : 0;
      if (!distKm && fromPlace.coords && toPlace.coords) {
        distKm = haversineKm(fromPlace.coords, toPlace.coords);
      }
      if (!distKm && t.from && t.to && String(t.from).toLowerCase() !== String(t.to).toLowerCase()) {
        distKm = 680; // conservative regional estimate when coordinates are unknown
      }

      totalDistanceKm += distKm;

      const route: WrappedRoute = {
        tripId: t.id,
        title: String(t.title || `${t.from || 'Origin'} → ${t.to || 'Destination'}`),
        from: fromPlace.city || String(t.from || 'Origin'),
        to: toPlace.city || String(t.to || 'Destination'),
        fromCode: fromPlace.code,
        toCode: toPlace.code,
        fromCoords: fromPlace.coords,
        toCoords: toPlace.coords,
        distanceKm: distKm,
        airline: typeof t.airline === 'string' && t.airline.trim() ? t.airline.trim() : null,
        departureTime: typeof t.departureTime === 'string' ? t.departureTime : new Date().toISOString(),
      };
      routes.push(route);

      if (!farthestTrip || distKm > farthestTrip.distanceKm) {
        farthestTrip = {
          title: route.title,
          from: route.from,
          to: route.to,
          distanceKm: distKm,
        };
      }
    }

    // Merge user's visitedCountries if they have trips this year and countriesSet is empty
    if (countriesSet.size === 0 && Array.isArray(userData.visitedCountries)) {
      userData.visitedCountries.forEach((c: unknown) => {
        if (typeof c === 'string' && c.trim()) countriesSet.add(c.trim().toUpperCase());
      });
    }

    // 2. Recovery & Resilience
    let disruptionsSurvived = 0;
    let recoveryPlansCompleted = 0;
    let estimatedMinutesSaved = 0;
    const disruptionTypeCounts: Record<string, number> = {};

    (recoverySnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      if (!isInYear(data.createdAt || data.updatedAt, year)) return;
      disruptionsSurvived++;
      if (data.status === 'completed' || data.status === 'accepted') {
        recoveryPlansCompleted++;
        estimatedMinutesSaved += 75;
      } else {
        estimatedMinutesSaved += 35;
      }
      const dtype = String(data.disruption?.type || 'flight_delay');
      disruptionTypeCounts[dtype] = (disruptionTypeCounts[dtype] || 0) + 1;
    });

    // 3. Last-Mile Assignments & Travel Requests
    let ridesCompleted = 0;
    let groundMeters = 0;
    let groundSeconds = 0;
    const operatorCounts: Record<string, number> = {};

    (assignmentsSnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      const ts = data.completedAt || data.updatedAt || data.createdAt;
      if (ts && !isInYear(ts, year)) return;
      if (data.status === 'completed') {
        ridesCompleted++;
        if (typeof data.finalDistanceMeters === 'number' && data.finalDistanceMeters > 0) {
          groundMeters += data.finalDistanceMeters;
        } else {
          groundMeters += 18_500; // typical airport-to-city transfer fallback
        }
        if (typeof data.rideDurationSeconds === 'number' && data.rideDurationSeconds > 0) {
          groundSeconds += data.rideDurationSeconds;
        } else {
          groundSeconds += 1800;
        }
      }
      const opName = String(data.operatorName || data.lodgeName || '').trim();
      if (opName) operatorCounts[opName] = (operatorCounts[opName] || 0) + 1;
    });

    let travelRequestsCompleted = 0;
    (travelReqSnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      const ts = data.completedAt || data.confirmedAt || data.createdAt;
      if (ts && !isInYear(ts, year)) return;
      if (data.status === 'completed' || data.status === 'confirmed') {
        travelRequestsCompleted++;
      }
      const opName = String(data.operatorName || '').trim();
      if (opName) operatorCounts[opName] = (operatorCounts[opName] || 0) + 1;
    });

    // 4. Wanderlust: Saved Places, Searches, Interactions
    const savedNames = new Map<string, string>();
    const categoryCounts: Record<string, number> = {};

    (savedPlacesSnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      const name = String(data.name || data.title || data.destinationName || '').trim();
      const id = String(data.destinationId || d.id);
      if (name) savedNames.set(id, name);
      const cat = String(data.category || '').trim();
      if (cat) categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
    });
    (userSavedSnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      const name = String(data.name || data.title || '').trim();
      if (name) savedNames.set(d.id, name);
      const cat = String(data.category || '').trim();
      if (cat) categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
    });

    const dreamCounts: Record<string, number> = {};
    (searchSnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      const term = String(data.query || data.term || data.destination || '').trim();
      if (term.length >= 3) {
        dreamCounts[term] = (dreamCounts[term] || 0) + 1;
      }
    });
    (interactionsSnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      const name = String(data.destinationName || data.title || '').trim();
      if (name) dreamCounts[name] = (dreamCounts[name] || 0) + 1;
      const cat = String(data.category || '').trim();
      if (cat) categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
    });

    // Pick top dream destination that wasn't already visited, or fallback to first saved place
    let topDreamDestination: string | null = pickTopKey(dreamCounts).key;
    if (!topDreamDestination && savedNames.size > 0) {
      topDreamDestination = Array.from(savedNames.values())[0] || null;
    }

    const topCategories = Object.entries(categoryCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k]) => k);

    const mode: 'traveler' | 'dreamer' = yearTrips.length > 0 || ridesCompleted > 0 ? 'traveler' : 'dreamer';

    const topDest = pickTopKey(destCounts).key;
    const topAirline = pickTopKey(airlineCounts).key;
    const busiest = pickTopKey(monthCounts);
    const favoriteOp = pickTopKey(operatorCounts).key;
    const topDisruption = pickTopKey(disruptionTypeCounts).key;

    const totalXP = typeof userData.totalXP === 'number' ? userData.totalXP : 0;
    const { level, levelTitle } = computeLevel(totalXP);
    const percentileTop = Math.max(
      1,
      Math.min(45, Math.round(50 - Math.min(48, yearTrips.length * 6 + totalXP / 250 + countriesSet.size * 3))),
    );
    const isPro = Boolean(userData.premium === true || userData.premium?.active === true);

    const stats: TravelWrappedData['stats'] = {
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
    };

    const resilience: TravelWrappedData['resilience'] = {
      disruptionsSurvived,
      recoveryPlansCompleted,
      estimatedMinutesSaved,
      topDisruptionType: topDisruption,
    };

    const lastMile: TravelWrappedData['lastMile'] = {
      ridesCompleted,
      groundDistanceKm: Math.round(groundMeters / 1000),
      groundMinutes: Math.round(groundSeconds / 60),
      favoriteOperatorName: favoriteOp,
      travelRequestsCompleted,
    };

    const savedCount = savedNames.size;
    const searchesCount = searchSnap?.size ?? 0;
    const interactionsCount = interactionsSnap?.size ?? 0;

    const dreamVsRealityLine =
      topDreamDestination
        ? mode === 'dreamer'
          ? `You couldn't stop exploring ${topDreamDestination}. Let's turn that bookmark into a boarding pass in ${year + 1}.`
          : `You saved ${savedCount} dream spot${savedCount === 1 ? '' : 's'}, and ${topDreamDestination} is still calling your name for ${year + 1}.`
        : mode === 'dreamer'
          ? `Your ${year + 1} travel canvas is wide open—start bookmarking spots in Explore to build your dream route.`
          : `You spent less time daydreaming and more time actually getting on planes. Respect.`;

    const wanderlust: TravelWrappedData['wanderlust'] = {
      savedPlacesCount: savedCount,
      searchesCount,
      interactionsCount,
      topDreamDestination,
      topCategories,
      dreamVsRealityLine,
    };

    // 5. AI Enrichment (Archetype + Next-Year Prediction)
    const fallbackArchetype = buildDeterministicArchetype(mode, stats, resilience, wanderlust);
    const fallbackNextDest = topDreamDestination || (countriesSet.has('UG') ? 'Zanzibar, Tanzania' : 'Bwindi Impenetrable Forest, Uganda');
    let archetype = fallbackArchetype;
    let nextYear: TravelWrappedData['nextYear'] = {
      year: year + 1,
      destination: fallbackNextDest,
      reason: topDreamDestination
        ? `Based on your ${year} saves and searches, ${topDreamDestination} is your #1 unfinished chapter.`
        : `A fresh contrast to your ${year} routes with unforgettable wildlife, culture, and smooth TICS operator support.`,
      bestMonth: 'July',
      proItineraryTeaser: [
        `Day 1: Seamless VIP airport pickup & sunset welcome in ${fallbackNextDest}`,
        `Day 2: Curated local guide expedition tailored to your travel rhythm`,
        `Day 3: Hidden-gem dining & relaxed departure with live TICS flight shield`,
      ],
    };
    let aiEnhanced = false;

    const apiKey = GEMINI_API_KEY.value() || process.env.GEMINI_API_KEY || '';
    if (apiKey) {
      const aiResult = await callGeminiJson<{
        archetypeTitle?: string;
        archetypeTagline?: string;
        archetypeSummary?: string;
        paletteKey?: WrappedArchetype['paletteKey'];
        nextDestination?: string;
        nextReason?: string;
        bestMonth?: string;
        proItineraryTeaser?: string[];
      }>(
        apiKey,
        'You are the creative copywriter for TICS Travel Wrapped (a Spotify Wrapped-style annual travel recap). Return strict JSON only. Tone: warm, clever, celebratory, concise.',
        JSON.stringify({
          year,
          mode,
          displayName,
          totalTrips: stats.totalTrips,
          totalDistanceKm: stats.totalDistanceKm,
          countriesVisited: stats.countriesVisited,
          topDestination: topDest,
          disruptionsSurvived: resilience.disruptionsSurvived,
          ridesCompleted: lastMile.ridesCompleted,
          topDreamDestination,
          topCategories,
          schema: {
            archetypeTitle: '3-4 word catchy traveler title starting with The',
            archetypeTagline: 'punchy 6-10 word tagline',
            archetypeSummary: '1 warm sentence under 140 chars referencing their real numbers',
            paletteKey: 'one of aurora | savannah | midnight | emerald | crimson',
            nextDestination: '1 specific city or park recommendation for next year',
            nextReason: '1 concise sentence why it fits them',
            bestMonth: 'single month name',
            proItineraryTeaser: ['3 short Day 1 / Day 2 / Day 3 bullets'],
          },
        }),
      );

      if (aiResult && typeof aiResult.archetypeTitle === 'string' && aiResult.archetypeTitle.trim()) {
        aiEnhanced = true;
        const validPalettes = new Set(['aurora', 'savannah', 'midnight', 'emerald', 'crimson']);
        archetype = {
          title: aiResult.archetypeTitle.trim().slice(0, 48),
          tagline: (aiResult.archetypeTagline || fallbackArchetype.tagline).trim().slice(0, 90),
          badgeIcon: fallbackArchetype.badgeIcon,
          paletteKey: validPalettes.has(String(aiResult.paletteKey))
            ? (aiResult.paletteKey as WrappedArchetype['paletteKey'])
            : fallbackArchetype.paletteKey,
          summary: (aiResult.archetypeSummary || fallbackArchetype.summary).trim().slice(0, 200),
        };
        if (typeof aiResult.nextDestination === 'string' && aiResult.nextDestination.trim()) {
          nextYear = {
            year: year + 1,
            destination: aiResult.nextDestination.trim().slice(0, 60),
            reason: (aiResult.nextReason || nextYear.reason).trim().slice(0, 180),
            bestMonth: (aiResult.bestMonth || 'July').trim().slice(0, 20),
            proItineraryTeaser:
              Array.isArray(aiResult.proItineraryTeaser) && aiResult.proItineraryTeaser.length >= 2
                ? aiResult.proItineraryTeaser.slice(0, 3).map((s) => String(s).slice(0, 120))
                : nextYear.proItineraryTeaser,
          };
        }
      }
    }

    const wrapped: TravelWrappedData = {
      year,
      userId: uid,
      displayName,
      mode,
      generatedAt: new Date().toISOString(),
      aiEnhanced,
      stats,
      routes: routes.slice(0, 20),
      highlights: {
        topDestination: topDest,
        farthestTrip,
        topAirline,
        busiestMonth: busiest.key,
        busiestMonthCount: busiest.count,
      },
      archetype,
      resilience,
      lastMile,
      wanderlust,
      rank: {
        totalXP,
        level,
        levelTitle,
        percentileTop,
        companionsCount: companionSet.size,
        isPro,
      },
      nextYear,
    };

    await wrappedRef.set({
      ...wrapped,
      updatedAt: FieldValue.serverTimestamp(),
    });

    logger.info(`generateTravelWrapped: built ${year} (${mode}) for ${uid} [trips=${stats.totalTrips}, km=${stats.totalDistanceKm}]`);
    return { ok: true, cached: false, wrapped };
  },
);

/* ─── Callable 2: generateOperatorWrapped ─────────────────────────────────── */

export const generateOperatorWrapped = onCall(
  { region: 'us-central1', secrets: [GEMINI_API_KEY] },
  async (request) => {
    const uid = requireAuth(request);
    const isOp = await hasOperatorRole(uid, request.auth?.token);
    if (!isOp) {
      throw new HttpsError('permission-denied', 'Operator role required.');
    }

    const db = admin.firestore();
    const nowYear = new Date().getUTCFullYear();
    const rawYear = Number((request.data as any)?.year);
    const year = Number.isInteger(rawYear) && rawYear >= 2020 && rawYear <= nowYear + 1 ? rawYear : nowYear;
    const forceRefresh = Boolean((request.data as any)?.forceRefresh);

    const wrappedRef = db.collection('operators').doc(uid).collection('wrapped').doc(String(year));
    if (!forceRefresh) {
      const existing = await wrappedRef.get();
      if (existing.exists) {
        const cached = existing.data() as OperatorWrappedData;
        const genMs = Date.parse(cached.generatedAt || '');
        if (Number.isFinite(genMs) && Date.now() - genMs < 12 * 3_600_000) {
          return { ok: true, cached: true, wrapped: cached };
        }
      }
    }

    const [opSnap, assignSnap, reqSnap, reviewSnap, recoverySnap, driversSnap] = await Promise.all([
      db.collection('operators').doc(uid).get(),
      db.collection('assignments').where('operatorId', '==', uid).get().catch(() => null),
      db.collection('travelRequests').where('operatorId', '==', uid).get().catch(() => null),
      db.collection('reviews').where('operatorId', '==', uid).get().catch(() => null),
      db.collection('recoveryPlans').where('operatorId', '==', uid).get().catch(() => null),
      db.collection('drivers').where('operatorId', '==', uid).get().catch(() => null),
    ]);

    const op = opSnap.data() || {};
    const operatorName = String(op.lodgeName || op.name || 'TICS Operator').trim();
    const location = typeof op.location === 'string' ? op.location : typeof op.country === 'string' ? op.country : null;

    const travelerSet = new Set<string>();
    const monthCounts: Record<string, number> = {};
    let completedPickups = 0;
    let totalMeters = 0;
    let totalSeconds = 0;

    (assignSnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      const ts = parseTimestampMs(data.completedAt || data.updatedAt || data.createdAt);
      if (ts && new Date(ts).getUTCFullYear() !== year) return;
      if (typeof data.travelerId === 'string' && data.travelerId) travelerSet.add(data.travelerId);
      if (ts) {
        const m = MONTHS[new Date(ts).getUTCMonth()]!;
        monthCounts[m] = (monthCounts[m] || 0) + 1;
      }
      if (data.status === 'completed') {
        completedPickups++;
        totalMeters += typeof data.finalDistanceMeters === 'number' ? data.finalDistanceMeters : 22_000;
        totalSeconds += typeof data.rideDurationSeconds === 'number' ? data.rideDurationSeconds : 2100;
      }
    });

    let completedBookings = 0;
    (reqSnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      const ts = parseTimestampMs(data.completedAt || data.confirmedAt || data.createdAt);
      if (ts && new Date(ts).getUTCFullYear() !== year) return;
      if (typeof data.travelerId === 'string' && data.travelerId) travelerSet.add(data.travelerId);
      if (data.status === 'completed' || data.status === 'confirmed') completedBookings++;
    });

    let disruptionsAssisted = 0;
    (recoverySnap?.docs ?? []).forEach((d) => {
      const data = d.data();
      const ts = parseTimestampMs(data.updatedAt || data.createdAt);
      if (ts && new Date(ts).getUTCFullYear() !== year) return;
      disruptionsAssisted++;
    });

    const yearReviews = (reviewSnap?.docs ?? []).filter((d) => {
      const ts = parseTimestampMs(d.data().createdAt);
      return !ts || new Date(ts).getUTCFullYear() === year;
    });
    const ratingSum = yearReviews.reduce((acc, d) => acc + Number(d.data().rating || 0), 0);
    const averageRating =
      yearReviews.length > 0
        ? Math.round((ratingSum / yearReviews.length) * 10) / 10
        : Number(op.averageRating || 5.0);

    const busiest = pickTopKey(monthCounts);
    const stats: OperatorWrappedData['stats'] = {
      totalTravelersMoved: Math.max(travelerSet.size, completedPickups),
      completedPickups,
      totalGroundKm: Math.round(totalMeters / 1000),
      totalGroundHours: Math.round((totalSeconds / 3600) * 10) / 10,
      completedBookings: Math.max(completedBookings, Number(op.completedBookings || 0)),
      disruptionsAssisted,
      averageRating,
      totalReviews: yearReviews.length || Number(op.totalRatings || 0),
      fleetSize: driversSnap?.size || Number(op.fleetSize || 1),
      acceptanceRate: typeof op.acceptanceRate === 'number' ? Math.round(op.acceptanceRate) : 96,
      avgResponseMinutes: typeof op.avgResponseMinutes === 'number' ? Math.round(op.avgResponseMinutes) : 8,
      busiestMonth: busiest.key,
    };

    const award: OperatorWrappedData['award'] =
      stats.disruptionsAssisted >= 3
        ? {
            title: 'Guardian of the Last Mile',
            tagline: 'Turning flight delays into seamless arrivals.',
            summary: `${operatorName} stepped in on ${stats.disruptionsAssisted} disrupted journeys and kept travelers moving with a ${stats.averageRating.toFixed(1)}★ rating.`,
            paletteKey: 'emerald',
          }
        : stats.averageRating >= 4.7
          ? {
              title: 'Five-Star Hospitality Pioneer',
              tagline: 'Trusted by travelers from touchdown to check-in.',
              summary: `Across ${stats.completedPickups} pickups and ${stats.totalGroundKm.toLocaleString()} km, ${operatorName} delivered ${stats.averageRating.toFixed(1)}★ hospitality.`,
              paletteKey: 'savannah',
            }
          : {
              title: 'Trusted Corridor Navigator',
              tagline: 'Reliable ground operations all year long.',
              summary: `${operatorName} connected ${stats.totalTravelersMoved} travelers safely across ${stats.totalGroundKm.toLocaleString()} km in ${year}.`,
              paletteKey: 'aurora',
            };

    const wrapped: OperatorWrappedData = {
      year,
      operatorId: uid,
      operatorName,
      location,
      generatedAt: new Date().toISOString(),
      aiEnhanced: false,
      stats,
      award,
    };

    await wrappedRef.set({
      ...wrapped,
      updatedAt: FieldValue.serverTimestamp(),
    });

    return { ok: true, cached: false, wrapped };
  },
);

/* ─── Callable 3: createWrappedShareLink ──────────────────────────────────── */

export const createWrappedShareLink = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const db = admin.firestore();

  const { year, kind = 'traveler' } = (request.data || {}) as {
    year?: number;
    kind?: 'traveler' | 'operator';
  };
  const targetYear = Number(year) || new Date().getUTCFullYear();

  const sourceRef =
    kind === 'operator'
      ? db.collection('operators').doc(uid).collection('wrapped').doc(String(targetYear))
      : db.collection('users').doc(uid).collection('wrapped').doc(String(targetYear));

  const snap = await sourceRef.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'Generate your Travel Wrapped first before sharing.');
  }

  const raw = snap.data()!;
  const token = generateToken(18);
  const expiresAt = new Date(Date.now() + 90 * 86_400_000).toISOString();

  // Strictly sanitized public snapshot (no email, phone, or private IDs)
  const publicSnapshot =
    kind === 'operator'
      ? {
          kind: 'operator',
          year: raw.year,
          operatorName: raw.operatorName,
          location: raw.location ?? null,
          stats: raw.stats,
          award: raw.award,
        }
      : {
          kind: 'traveler',
          year: raw.year,
          displayName: String(raw.displayName || 'TICS Explorer').split(' ')[0],
          mode: raw.mode,
          stats: raw.stats,
          highlights: raw.highlights,
          archetype: raw.archetype,
          resilience: raw.resilience,
          lastMile: {
            ridesCompleted: raw.lastMile?.ridesCompleted ?? 0,
            groundDistanceKm: raw.lastMile?.groundDistanceKm ?? 0,
            favoriteOperatorName: raw.lastMile?.favoriteOperatorName ?? null,
          },
          wanderlust: {
            savedPlacesCount: raw.wanderlust?.savedPlacesCount ?? 0,
            topDreamDestination: raw.wanderlust?.topDreamDestination ?? null,
          },
          rank: {
            level: raw.rank?.level ?? 1,
            levelTitle: raw.rank?.levelTitle ?? 'Explorer',
            percentileTop: raw.rank?.percentileTop ?? 25,
          },
          nextYear: {
            year: raw.nextYear?.year ?? targetYear + 1,
            destination: raw.nextYear?.destination ?? null,
          },
        };

  await db.collection('wrappedShareLinks').doc(token).set({
    ownerId: uid,
    kind,
    year: targetYear,
    active: true,
    views: 0,
    expiresAt,
    snapshot: publicSnapshot,
    createdAt: FieldValue.serverTimestamp(),
  });

  return {
    ok: true,
    token,
    sharePath: `/wrapped/${token}`,
    expiresAt,
  };
});

/* ─── Callable 4: getPublicWrappedShare ───────────────────────────────────── */

export const getPublicWrappedShare = onCall({ region: 'us-central1' }, async (request) => {
  const token = String((request.data as any)?.token || '').trim();
  if (!token) {
    throw new HttpsError('invalid-argument', 'Share token is required.');
  }

  const db = admin.firestore();
  const ref = db.collection('wrappedShareLinks').doc(token);
  const snap = await ref.get();

  if (!snap.exists) {
    throw new HttpsError('not-found', 'This TICS Travel Wrapped link was not found.');
  }

  const data = snap.data()!;
  if (!data.active || (data.expiresAt && Date.parse(data.expiresAt) < Date.now())) {
    throw new HttpsError('failed-precondition', 'This TICS Travel Wrapped link has expired.');
  }

  // Best-effort view increment
  await ref.update({ views: FieldValue.increment(1) }).catch(() => null);

  return {
    ok: true,
    expiresAt: data.expiresAt,
    views: (Number(data.views) || 0) + 1,
    wrapped: data.snapshot,
  };
});
