/**
 * TICS Firebase Cloud Functions — v2 Production
 * ─────────────────────────────────────────────
 * Architecture:
 *  • All trip-related subcollections are scoped under trips/{tripId}:
 *      alerts, recommendations, weather_monitoring, flight_monitoring
 *  • Global flat collections are still supported for backward compat (legacy reads).
 *  • Dynamic context-aware alert + recommendation generation.
 *  • Real OpenWeather + AviationStack data; no placeholder content.
 *  • App ratings stored under users/{uid}/ratings/{ratingId}.
 *  • Save-for-later stored under users/{uid}/saved/{itemId}.
 */
import * as admin from 'firebase-admin';
import * as crypto from 'crypto';
import { logger } from 'firebase-functions';
import {
  onDocumentCreated,
  onDocumentDeleted,
  onDocumentUpdated,
} from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { FieldValue } from 'firebase-admin/firestore';
import {
  AERODATABOX_API_KEY,
  AVIATIONSTACK_API_KEY,
  FLIGHT_WEBHOOK_SECRET,
  GEMINI_API_KEY,
  OPENWEATHER_API_KEY,
} from './secrets';
import {
  buildNormalizedFlightRecord,
  detectMaterialFlightChange,
  shouldPollFlightNow,
  type NormalizedFlightRecord,
  type ProviderFlightPayload,
} from './domain/flightNormalizer';
import {
  adaptAeroDataBoxFlight,
  fetchRealWorldFlight,
} from './domain/flightProviders';
import {
  fetchAirportMetar,
  fetchOpenMeteoWeather,
} from './domain/weatherProviders';
import {
  computeCanonicalWeatherRiskScore,
} from './domain/riskAssessment';
import {
  dispatchNotification,
  shouldSendPushForPreferences,
  type UserNotificationPrefs,
} from './domain/notificationDispatcher';
import { buildPickupDisruptionAdvisory } from './domain/pickupDisruptionCoordinator';
import {
  assessTripConnections,
  normalizeTripLegs,
  type ConnectionAssessment,
  type FlightLeg,
  type LegMonitoringRecord,
  type OverallConnectionRisk,
} from './domain/connectionEngine';

if (!admin.apps.length) {
  admin.initializeApp();
}
const db = admin.firestore();

/* ─── Types ───────────────────────────────────────────────────────────────── */
type Id = string;

interface UserDoc {
  email: string;
  name?: string;
  premium?: boolean;
  devicePushTokens?: string[];
  averageRating?: number;
  totalRatings?: number;
  createdAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
  updatedAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
}

interface TripDoc {
  userId: Id;
  title: string;
  from: string;
  to: string;
  departureTime: string;   // ISO string
  arrivalTime: string;     // ISO string
  airline?: string | null;
  flightNumber?: string | null;
  /** Centralized dynamic trip status */
  status?: 'upcoming' | 'boarding' | 'active' | 'airborne' | 'arriving' | 'completed' | 'canceled' | 'delayed';
  /** When the trip was marked completed */
  completedAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp | null;
  /** Monitoring toggle */
  monitoringEnabled?: boolean;
  /** Last time the status was synced */
  lastSyncedAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp | null;
  weatherLocationFrom?: string; // "City,CC" for OpenWeather
  weatherLocationTo?: string;   // "City,CC" for OpenWeather
  departureAirport?: { airportCode: string; city: string; countryCode: string; airportName: string };
  destinationAirport?: { airportCode: string; city: string; countryCode: string; airportName: string };
  /** Multi-leg / connecting flight segments (ordered). Absent or length 1 = nonstop/direct. */
  legs?: FlightLeg[] | null;
  monitoringStatus?: 'on_track' | 'at_risk' | 'unknown';
  lastMileStatus?: 'scheduled' | 'none' | 'in_progress' | 'completed';
  _synced?: boolean;
  createdAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
  updatedAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
}

interface AlertDoc {
  userId: Id;
  tripId: Id;
  severity: 'critical' | 'warning' | 'info' | 'low';
  category: 'flight' | 'weather' | 'transport' | 'general' | 'check_in' | 'boarding' | 'gate' | 'baggage';
  title: string;
  message: string;
  recommendation?: string;  // Actionable next step for the traveller
  source?: 'openweather' | 'aviationstack' | 'system' | 'ai';
  active: boolean;
  read: boolean;
  resolvedAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp | null;
  createdAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
}

interface RecommendationDoc {
  userId: Id;
  tripId: Id;
  title: string;
  message: string;
  details?: string;         // Expanded detail text
  kind: 'alternative_flight' | 'smart_tip' | 'action' | 'transport' | 'weather_advisory' | 'time_optimization';
  category?: string;
  urgency?: 'high' | 'medium' | 'low';
  confidenceScore?: number; // 0-1
  actionText?: string;      // CTA button label
  actionRoute?: string;     // Deep link target
  options?: Record<string, unknown>[];
  priceDifference?: string;
  timeDifference?: string;
  expiresAt?: string;       // ISO — recommendation expires if still unread
  createdAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
}

interface WeatherDoc {
  tripId: Id;
  location: string;
  tempC: number | null;
  feelsLikeC: number | null;
  humidity: number | null;
  description: string | null;
  weatherMain: string | null;
  windKph: number | null;
  riskScore: number;         // 0-10 computed risk
  riskSummary: string;       // Human-readable AI summary
  forecast?: Array<{ dt: number; tempC: number; description: string; pop: number }>;
  updatedAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
}

interface FlightDoc {
  tripId: Id;
  flightNumber: string;
  airline: string | null;
  status: 'scheduled' | 'active' | 'landed' | 'canceled' | 'unknown';
  gate: string | null;
  terminal: string | null;
  delayMinutes: number | null;
  departureActual?: string | null;
  arrivalActual?: string | null;
  aircraftType?: string | null;
  /** Connecting-flight multi-leg monitoring payload */
  isMultiLeg?: boolean;
  activeLegIndex?: number;
  overallConnectionRisk?: OverallConnectionRisk;
  legs?: LegMonitoringRecord[];
  connections?: ConnectionAssessment[];
  updatedAt?: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
}

/* ─── Utilities ───────────────────────────────────────────────────────────── */

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function asIsoString(v: unknown): string | null {
  if (!isNonEmptyString(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function utcNowIso(): string {
  return new Date().toISOString();
}

function computeTimeDeltas(trip: TripDoc) {
  const now = Date.now();
  const departure = Date.parse(trip.departureTime);
  const arrival = Date.parse(trip.arrivalTime);
  return {
    hoursToDeparture: Number.isFinite(departure) ? (departure - now) / 3_600_000 : null,
    minutesToDeparture: Number.isFinite(departure) ? (departure - now) / 60_000 : null,
    minutesToArrival: Number.isFinite(arrival) ? (arrival - now) / 60_000 : null,
    durationHours: Number.isFinite(departure) && Number.isFinite(arrival)
      ? (arrival - departure) / 3_600_000 : null,
  };
}

/**
 * Compute a weather risk score 0–10.
 * 0 = clear, 10 = extreme.
 */
function computeWeatherRisk(main: string | null, tempC: number | null, windKph: number | null): number {
  let score = 0;
  if (!main) return score;
  const m = main.toLowerCase();
  if (m.includes('thunderstorm')) score += 6;
  else if (m.includes('tornado') || m.includes('hurricane')) score += 10;
  else if (m.includes('snow') || m.includes('blizzard')) score += 5;
  else if (m.includes('rain') || m.includes('drizzle')) score += 3;
  else if (m.includes('fog') || m.includes('mist')) score += 2;
  else if (m.includes('haze') || m.includes('dust') || m.includes('sand')) score += 2;
  if (tempC != null && (tempC > 40 || tempC < -15)) score += 3;
  if (windKph != null && windKph > 60) score += 2;
  return Math.min(score, 10);
}

/**
 * Generate a human-readable weather risk summary.
 */
function buildWeatherRiskSummary(
  location: string,
  main: string | null,
  tempC: number | null,
  description: string | null,
  riskScore: number,
  hoursUntilDeparture: number | null,
): string {
  const temp = tempC != null ? `${Math.round(tempC)}°C` : 'unknown temperature';
  const desc = description ?? main ?? 'conditions unclear';
  const prefix = `${location}: ${desc}, ${temp}.`;

  if (riskScore >= 7) {
    return `${prefix} Severe weather conditions — consider checking with your airline for possible disruptions.`;
  }
  if (riskScore >= 5) {
    return `${prefix} Adverse weather may cause delays. Plan extra travel time.`;
  }
  if (riskScore >= 3) {
    return `${prefix} Mild weather impact possible. Standard precautions advised.`;
  }
  if (hoursUntilDeparture != null && hoursUntilDeparture < 3) {
    return `${prefix} Conditions are acceptable for travel. Depart on schedule.`;
  }
  return `${prefix} Conditions are clear. No weather-related disruptions expected.`;
}

/**
 * Write to both the flat global collection AND the trip subcollection.
 * This supports both old listeners and new trip-scoped listeners.
 */
async function writeAlert(
  tripId: string,
  alertId: string,
  data: AlertDoc,
): Promise<void> {
  const batch = db.batch();
  // Flat collection (legacy support)
  batch.set(db.collection('alerts').doc(alertId), data, { merge: true });
  // Trip-scoped subcollection (new architecture)
  batch.set(
    db.collection('trips').doc(tripId).collection('alerts').doc(alertId),
    data,
    { merge: true },
  );
  await batch.commit();
}

async function writeRecommendation(
  tripId: string,
  recId: string,
  data: RecommendationDoc,
): Promise<void> {
  const batch = db.batch();
  batch.set(db.collection('recommendations').doc(recId), data, { merge: true });
  batch.set(
    db.collection('trips').doc(tripId).collection('recommendations').doc(recId),
    data,
    { merge: true },
  );
  await batch.commit();
}

/* ─── Weather Engine ──────────────────────────────────────────────────────── */

async function writeWeatherForTrip(tripId: string, trip: TripDoc): Promise<WeatherDoc | null> {
  const apiKey = OPENWEATHER_API_KEY.value() || process.env.OPENWEATHER_API_KEY || '';
  if (!apiKey) return null;

  // Resolution order: structured field > comma-separated > heuristics
  const buildCandidates = (raw: string | undefined): string[] => {
    const candidates: string[] = [];
    if (isNonEmptyString(raw)) {
      candidates.push(raw.trim());
      const cityOnly = raw.split(',')[0]?.trim();
      if (cityOnly && cityOnly !== raw.trim()) candidates.push(cityOnly);
    }
    return candidates;
  };

  const destinationCandidates = [
    ...buildCandidates(trip.weatherLocationTo),
    ...buildCandidates(trip.destinationAirport?.city
      ? `${trip.destinationAirport.city},${trip.destinationAirport.countryCode}`
      : undefined),
  ];

  // Heuristic fallback from trip.to
  if (isNonEmptyString(trip.to)) {
    const rawTo = trip.to.trim();
    if (rawTo.includes(',')) destinationCandidates.push(rawTo.split(',')[0]!.trim());
    const cleaned = rawTo
      .replace(/\b(international|airport|intl)\b/gi, '')
      .replace(/\b[A-Z]{3,4}\b/g, '')
      .replace(/[-–]/g, ' ')
      .trim();
    if (cleaned) destinationCandidates.push(cleaned);
    destinationCandidates.push(rawTo);
  }

  // Deduplicate
  const seen = new Set<string>();
  const unique = destinationCandidates.filter((c) => {
    const k = c.toLowerCase();
    if (!c || seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // Prefer exact destination coordinates when available (eliminates ambiguous city-name matches)
  const rawTripAny = trip as any;
  const destLat =
    typeof rawTripAny?.destinationAirport?.latitude === 'number'
      ? rawTripAny.destinationAirport.latitude
      : typeof rawTripAny?.destinations?.[0]?.lat === 'number'
        ? rawTripAny.destinations[0].lat
        : null;
  const destLng =
    typeof rawTripAny?.destinationAirport?.longitude === 'number'
      ? rawTripAny.destinationAirport.longitude
      : typeof rawTripAny?.destinations?.[0]?.lng === 'number'
        ? rawTripAny.destinations[0].lng
        : null;
  const hasExactCoords = destLat !== null && destLng !== null && Number.isFinite(destLat) && Number.isFinite(destLng);

  if (!unique.length && !hasExactCoords) {
    logger.warn(`writeWeatherForTrip: no coordinates or city candidates for tripId=${tripId}`);
    return null;
  }

  let json: any = null;
  let usedCity = unique[0] ?? '';
  let usedCoords = false;

  if (hasExactCoords) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const resp = await fetch(
        `https://api.openweathermap.org/data/2.5/weather?lat=${destLat}&lon=${destLng}&units=metric&appid=${apiKey}`,
        { signal: controller.signal },
      );
      clearTimeout(timer);
      if (resp.ok) {
        json = await resp.json();
        usedCoords = true;
      }
    } catch (e) {
      logger.info(`writeWeatherForTrip: coord fetch error (${destLat},${destLng}), falling back to city name`, e);
    }
  }

  if (!json) {
    for (const city of unique) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const resp = await fetch(
          `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&units=metric&appid=${apiKey}`,
          { signal: controller.signal },
        );
        clearTimeout(timer);
        if (resp.ok) { json = await resp.json(); usedCity = city; break; }
        logger.info(`writeWeatherForTrip: ${resp.status} for "${city}", trying next…`);
      } catch (e) {
        logger.info(`writeWeatherForTrip: fetch error for "${city}"`, e);
      }
    }
  }

  // Open-Meteo 16-day fallback/enrichment + NOAA Aviation METAR (free, zero API key)
  const destIcao: string | null =
    rawTripAny?.destinationAirport?.icao ??
    rawTripAny?.destinationAirport?.icaoCode ??
    null;

  const [openMeteo, airportMetar] = await Promise.all([
    hasExactCoords ? fetchOpenMeteoWeather(destLat!, destLng!, trip.arrivalTime) : Promise.resolve(null),
    destIcao ? fetchAirportMetar(destIcao) : Promise.resolve(null),
  ]);

  if (!json && !openMeteo) {
    logger.warn(`writeWeatherForTrip: all weather providers failed (tried: ${unique.join(', ')})`);
    return null;
  }

  const tempC: number | null = json?.main?.temp ?? openMeteo?.tempC ?? null;
  const feelsLikeC: number | null = json?.main?.feels_like ?? openMeteo?.feelsLikeC ?? null;
  const humidity: number | null = json?.main?.humidity ?? openMeteo?.humidity ?? null;
  const description: string | null = json?.weather?.[0]?.description ?? openMeteo?.description ?? null;
  const weatherMain: string | null = json?.weather?.[0]?.main ?? openMeteo?.weatherMain ?? null;
  const windKph: number | null =
    json?.wind?.speed != null ? Math.round(json.wind.speed * 3.6) : openMeteo?.windKph ?? null;
  const locationName: string = json?.name ?? usedCity ?? 'Destination';
  const weatherProvider: 'openweather' | 'open-meteo' = json ? 'openweather' : 'open-meteo';

  // Fetch 5-day / 3h OpenWeather forecast alongside current observation (or reuse Open-Meteo 16-day)
  let forecastSummary: Array<{ dtTxt: string; tempC: number; description: string; rainProb: number }> =
    openMeteo?.forecast ?? [];
  let arrivalForecastRainProb: number | null = openMeteo?.arrivalDayForecast?.rainProb ?? null;
  if (json && apiKey) {
    try {
      const fcController = new AbortController();
      const fcTimer = setTimeout(() => fcController.abort(), 6000);
      const fcUrl = usedCoords
        ? `https://api.openweathermap.org/data/2.5/forecast?lat=${destLat}&lon=${destLng}&units=metric&cnt=16&appid=${apiKey}`
        : `https://api.openweathermap.org/data/2.5/forecast?q=${encodeURIComponent(usedCity)}&units=metric&cnt=16&appid=${apiKey}`;
      const fcResp = await fetch(fcUrl, { signal: fcController.signal });
      clearTimeout(fcTimer);
      if (fcResp.ok) {
        const fcJson: any = await fcResp.json();
        if (Array.isArray(fcJson?.list)) {
          const mapped = fcJson.list.map((item: any) => ({
            dtMs: typeof item.dt === 'number' ? item.dt * 1000 : Date.parse(String(item.dt_txt ?? '')),
            dtTxt: String(item.dt_txt ?? ''),
            tempC: Number(item.main?.temp ?? 0),
            description: String(item.weather?.[0]?.description ?? ''),
            rainProb: typeof item.pop === 'number' ? item.pop : 0,
          }));
          forecastSummary = mapped.slice(0, 6).map(({ dtMs: _dt, ...rest }: any) => rest);

          // Pick forecast slot closest to trip arrival time (if within 5-day horizon)
          const arrMs = trip.arrivalTime ? Date.parse(trip.arrivalTime) : NaN;
          if (Number.isFinite(arrMs) && mapped.length > 0) {
            let closest = mapped[0];
            let minDiff = Math.abs(mapped[0].dtMs - arrMs);
            for (const slot of mapped) {
              const diff = Math.abs(slot.dtMs - arrMs);
              if (diff < minDiff) {
                minDiff = diff;
                closest = slot;
              }
            }
            if (minDiff <= 6 * 3_600_000) {
              arrivalForecastRainProb = closest.rainProb;
            }
          }
        }
      }
    } catch {
      // Forecast is best-effort enrichment; current observation / Open-Meteo still stands
    }
  }

  const canonicalRisk = computeCanonicalWeatherRiskScore({
    location: locationName,
    tempC: tempC ?? 22,
    windKph: windKph ?? 0,
    weatherMain: weatherMain ?? 'Clear',
    description: description ?? 'clear sky',
    rainProbability: arrivalForecastRainProb ?? forecastSummary[0]?.rainProb ?? null,
    isForecast: false,
    observedAt: new Date().toISOString(),
  });

  // Factor NOAA Aviation METAR advisories (IFR/LIFR/runway gusts/thunderstorms) into risk
  const metarBoost = airportMetar?.advisory ? (airportMetar.flightCategory === 'LIFR' ? 3 : 2) : 0;
  const riskScore = Math.min(10, canonicalRisk.riskScore + metarBoost);
  const riskSummary = airportMetar?.advisory
    ? `${canonicalRisk.summary} Airport METAR (${airportMetar.icao}): ${airportMetar.advisory}.`
    : canonicalRisk.summary;

  const weatherDoc: WeatherDoc = {
    tripId,
    location: locationName,
    tempC,
    feelsLikeC,
    humidity,
    description,
    weatherMain,
    windKph,
    riskScore,
    riskSummary,
    updatedAt: FieldValue.serverTimestamp(),
  };

  // Write BOTH flat canonical fields (consumed by AI Assistant context) AND nested
  // legacy fields (consumed by weatherStore) to weather_monitoring/{tripId}
  const batch = db.batch();
  batch.set(db.collection('weather_monitoring').doc(tripId), {
    tripId,
    provider: weatherProvider,
    location: locationName,
    tempC,
    feelsLikeC,
    humidity,
    description,
    weatherMain,
    locations: [{ label: locationName }],
    current: {
      temp: tempC,
      feelsLike: feelsLikeC,
      humidity,
      weather: json?.weather ?? [{ main: weatherMain, description }],
      observedAt: new Date().toISOString(),
    },
    forecast: forecastSummary,
    arrivalDayForecast: openMeteo?.arrivalDayForecast ?? null,
    metar: airportMetar ?? null,
    windKph,
    riskScore,
    riskSeverity: canonicalRisk.severity,
    riskSummary,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  batch.set(
    db.collection('trips').doc(tripId).collection('weather_monitoring').doc('current'),
    {
      ...weatherDoc,
      provider: weatherProvider,
      riskSeverity: canonicalRisk.severity,
      forecast: forecastSummary,
      arrivalDayForecast: openMeteo?.arrivalDayForecast ?? null,
      metar: airportMetar ?? null,
    },
    { merge: true },
  );
  await batch.commit();

  logger.info(`writeWeatherForTrip: ${tripId} → "${locationName}" ${tempC}°C risk=${riskScore} (${canonicalRisk.severity})`);

  // Generate weather alerts for disruptive conditions (never ordinary weather)
  await generateWeatherAlerts(tripId, trip, weatherDoc);

  return weatherDoc;
}

async function generateWeatherAlerts(tripId: string, trip: TripDoc, w: WeatherDoc): Promise<void> {
  const { hoursToDeparture } = computeTimeDeltas(trip);
  const withinTravelWindow = hoursToDeparture != null && hoursToDeparture <= 48 && hoursToDeparture >= -24;
  if (!withinTravelWindow) return;

  const alertId = `${tripId}_weather_${w.weatherMain?.toLowerCase().replace(/\s+/g, '_') ?? 'condition'}`;

  if (w.riskScore >= 6) {
    await writeAlert(tripId, alertId, {
      userId: trip.userId,
      tripId,
      severity: w.riskScore >= 8 ? 'critical' : 'warning',
      category: 'weather',
      title: `Severe weather at ${w.location}`,
      message: w.riskSummary,
      recommendation: 'Contact your airline to confirm flight status. Consider arriving at the airport earlier than planned.',
      source: 'openweather',
      active: true,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  } else if (w.riskScore >= 3) {
    await writeAlert(tripId, alertId, {
      userId: trip.userId,
      tripId,
      severity: 'info',
      category: 'weather',
      title: `Weather advisory: ${w.location}`,
      message: w.riskSummary,
      recommendation: 'Pack appropriate clothing and allow extra transit time.',
      source: 'openweather',
      active: true,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
}

/* ─── Flight Engine (AeroDataBox primary -> AviationStack fallback + Webhook) ─ */

async function writeMultiLegFlightMonitoringForTrip(
  tripId: string,
  trip: TripDoc,
  legs: FlightLeg[],
  options: { force?: boolean; webhookPayload?: ProviderFlightPayload; webhookProvider?: string; webhookFlightIata?: string } = {},
): Promise<FlightDoc | null> {
  const aeroDataBoxKey = AERODATABOX_API_KEY.value() || process.env.AERODATABOX_API_KEY || '';
  const aviationStackKey = AVIATIONSTACK_API_KEY.value() || process.env.AVIATIONSTACK_API_KEY || '';
  const hasAnyFlightNumber = legs.some((l) => isNonEmptyString(l.flightNumber));

  const prevSnap = await db.collection('flight_monitoring').doc(tripId).get();
  const prevDoc = prevSnap.data() as (FlightDoc & {
    legs?: LegMonitoringRecord[];
    connections?: ConnectionAssessment[];
  }) | undefined;
  const prevLegs: Array<LegMonitoringRecord | undefined> = Array.isArray(prevDoc?.legs) ? prevDoc!.legs : [];
  const prevConnections: ConnectionAssessment[] = Array.isArray(prevDoc?.connections) ? prevDoc!.connections : [];

  const legRecords: LegMonitoringRecord[] = [];
  let anyUpdated = false;
  let finalLegDisrupted = false;
  let finalLegAdvisory: ReturnType<typeof buildPickupDisruptionAdvisory> = null;

  for (let idx = 0; idx < legs.length; idx++) {
    const leg = legs[idx];
    const prevLeg = prevLegs[idx];
    const flightIata = isNonEmptyString(leg.flightNumber)
      ? leg.flightNumber.replace(/\s+/g, '').toUpperCase()
      : null;

    const baseFallback: LegMonitoringRecord = prevLeg ?? {
      legIndex: idx,
      flightNumber: flightIata,
      airline: leg.airline ?? null,
      departureAirport: leg.departureAirport?.airportCode ?? leg.from ?? null,
      arrivalAirport: leg.arrivalAirport?.airportCode ?? leg.to ?? null,
      scheduledDeparture: leg.departureTime ?? null,
      estimatedDeparture: null,
      actualDeparture: null,
      scheduledArrival: leg.arrivalTime ?? null,
      estimatedArrival: null,
      actualArrival: null,
      gate: leg.gate ?? null,
      terminal: leg.terminal ?? null,
      arrivalGate: leg.arrivalGate ?? null,
      arrivalTerminal: leg.arrivalTerminal ?? null,
      delayMinutes: null,
      normalizedStatus: 'scheduled',
      status: 'scheduled',
      lastSyncedAt: null,
    };

    if (!flightIata) {
      legRecords.push(baseFallback);
      continue;
    }

    const matchesWebhook = Boolean(
      options.webhookPayload &&
      (!options.webhookFlightIata || options.webhookFlightIata === flightIata),
    );

    if (!matchesWebhook && !aeroDataBoxKey && !aviationStackKey) {
      legRecords.push(baseFallback);
      continue;
    }

    if (!options.force && !matchesWebhook) {
      const lastSyncedMs = prevLeg?.lastSyncedAt ? Date.parse(prevLeg.lastSyncedAt) : null;
      const shouldPoll = shouldPollFlightNow(
        leg.departureTime,
        leg.arrivalTime,
        Number.isFinite(lastSyncedMs) ? lastSyncedMs : null,
        prevLeg?.normalizedStatus ?? prevLeg?.status,
      );
      if (!shouldPoll) {
        legRecords.push(baseFallback);
        continue;
      }
    }

    try {
      let data: ProviderFlightPayload | null = matchesWebhook ? options.webhookPayload! : null;
      let providerName: string = matchesWebhook ? (options.webhookProvider ?? 'aviationstack') : 'aviationstack';

      if (!data) {
        const fetched = await fetchRealWorldFlight({
          flightIata,
          aeroDataBoxKey,
          aviationStackKey,
          matchContext: {
            departureTime: leg.departureTime,
            depIata: leg.departureAirport?.airportCode ?? null,
            arrIata: leg.arrivalAirport?.airportCode ?? null,
          },
        });
        if (!fetched) {
          logger.info(`writeMultiLegFlightMonitoringForTrip: no date-matched data for leg ${idx + 1} (${flightIata})`);
          legRecords.push(baseFallback);
          continue;
        }
        data = fetched.payload;
        providerName = fetched.provider;
      }

      const normalized = buildNormalizedFlightRecord(
        flightIata,
        data,
        leg.airline ?? trip.airline ?? null,
        leg.departureTime,
        leg.arrivalTime,
      );
      const changes = detectMaterialFlightChange(
        prevLeg ? ({ ...prevLeg, flightNumber: prevLeg.flightNumber ?? undefined } as Partial<NormalizedFlightRecord>) : null,
        normalized,
      );

      const record: LegMonitoringRecord = {
        legIndex: idx,
        provider: providerName,
        flightNumber: normalized.flightNumber,
        airline: normalized.airline,
        departureAirport: normalized.departureAirport ?? leg.departureAirport?.airportCode ?? leg.from,
        arrivalAirport: normalized.arrivalAirport ?? leg.arrivalAirport?.airportCode ?? leg.to,
        departureTimezone: normalized.departureTimezone,
        arrivalTimezone: normalized.arrivalTimezone,
        scheduledDeparture: normalized.scheduledDeparture,
        estimatedDeparture: normalized.estimatedDeparture,
        actualDeparture: normalized.actualDeparture,
        scheduledArrival: normalized.scheduledArrival,
        estimatedArrival: normalized.estimatedArrival,
        actualArrival: normalized.actualArrival,
        calculatedArrivalPrediction: normalized.calculatedArrivalPrediction,
        arrivalEstimateSource: normalized.arrivalEstimateSource,
        arrivalConfidence: normalized.arrivalConfidence,
        gate: normalized.gate,
        terminal: normalized.terminal,
        arrivalGate: normalized.arrivalGate,
        arrivalTerminal: normalized.arrivalTerminal,
        baggage: normalized.baggage,
        delayMinutes: normalized.delayMinutes,
        normalizedStatus: normalized.normalizedStatus,
        status: normalized.status,
        rawProviderStatus: normalized.rawProviderStatus,
        providerUpdatedAt: normalized.providerUpdatedAt,
        lastSyncedAt: normalized.lastSyncedAt,
      };
      legRecords.push(record);
      anyUpdated = true;

      const legLabel = `Leg ${idx + 1} (${flightIata})`;
      if (changes.gateChanged) {
        await writeAlert(tripId, `${tripId}_leg${idx}_gate_${normalized.gate}`, {
          userId: trip.userId, tripId,
          severity: 'critical', category: 'gate',
          title: `${legLabel} gate changed: ${prevLeg!.gate} → ${normalized.gate}`,
          message: `Flight ${flightIata} (Leg ${idx + 1}) gate changed from ${prevLeg!.gate} to ${normalized.gate}.`,
          recommendation: `Proceed to gate ${normalized.gate} and confirm with airport staff.`,
          source: 'aviationstack', active: true, read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      if (changes.terminalChanged) {
        await writeAlert(tripId, `${tripId}_leg${idx}_terminal_${normalized.terminal}`, {
          userId: trip.userId, tripId,
          severity: 'critical', category: 'gate',
          title: `${legLabel} terminal changed: ${prevLeg!.terminal} → ${normalized.terminal}`,
          message: `Flight ${flightIata} (Leg ${idx + 1}) moved from Terminal ${prevLeg!.terminal} to Terminal ${normalized.terminal}.`,
          recommendation: 'Allow extra transfer time between terminals and re-check security queues.',
          source: 'aviationstack', active: true, read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      if (normalized.delayMinutes != null && normalized.delayMinutes >= 30 && changes.delayIncreased) {
        const delaySeverity: AlertDoc['severity'] =
          normalized.delayMinutes >= 120 ? 'critical' : normalized.delayMinutes >= 60 ? 'warning' : 'info';
        const bucket = Math.floor(normalized.delayMinutes / 15) * 15;
        await writeAlert(tripId, `${tripId}_leg${idx}_delay_${bucket}`, {
          userId: trip.userId, tripId,
          severity: delaySeverity, category: 'flight',
          title: `${legLabel} delayed ${normalized.delayMinutes} minutes`,
          message: `Flight ${flightIata} (Leg ${idx + 1}) is delayed by ${normalized.delayMinutes} minutes.${normalized.estimatedArrival ? ` Revised arrival: ${normalized.estimatedArrival}.` : ''}`,
          recommendation: idx < legs.length - 1
            ? 'Check your connecting flight transfer window in the Connections tab.'
            : 'Monitor gate updates and review your airport pickup timing.',
          source: 'aviationstack', active: true, read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      if (normalized.normalizedStatus === 'cancelled' && prevLeg?.normalizedStatus !== 'cancelled' && prevLeg?.status !== 'canceled') {
        await writeAlert(tripId, `${tripId}_leg${idx}_canceled`, {
          userId: trip.userId, tripId,
          severity: 'critical', category: 'flight',
          title: `${legLabel} cancelled`,
          message: `Connecting segment ${flightIata} has been cancelled. Contact your airline to rebook your full itinerary.`,
          recommendation: 'Contact your airline immediately to protect your onward connections.',
          source: 'aviationstack', active: true, read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      if (normalized.normalizedStatus === 'diverted' && prevLeg?.normalizedStatus !== 'diverted') {
        await writeAlert(tripId, `${tripId}_leg${idx}_diverted`, {
          userId: trip.userId, tripId,
          severity: 'critical', category: 'flight',
          title: `${legLabel} diverted`,
          message: `Flight ${flightIata} has been diverted. Confirm your revised arrival airport and onward connection.`,
          recommendation: 'Contact your airline and alert your transfer operator.',
          source: 'aviationstack', active: true, read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      if (idx === legs.length - 1) {
        finalLegAdvisory = buildPickupDisruptionAdvisory({
          flightNumber: flightIata,
          normalizedStatus: normalized.normalizedStatus,
          delayMinutes: normalized.delayMinutes,
          estimatedArrival: normalized.estimatedArrival,
          scheduledArrival: normalized.scheduledArrival ?? leg.arrivalTime,
        });
        finalLegDisrupted =
          (normalized.delayMinutes != null && normalized.delayMinutes >= 30 && changes.delayIncreased) ||
          (normalized.normalizedStatus === 'cancelled' && prevLeg?.normalizedStatus !== 'cancelled' && prevLeg?.status !== 'canceled') ||
          (normalized.normalizedStatus === 'diverted' && prevLeg?.normalizedStatus !== 'diverted');
      }
    } catch (e) {
      logger.warn(`writeMultiLegFlightMonitoringForTrip: leg ${idx + 1} error`, e);
      legRecords.push(baseFallback);
    }
  }

  // Even if no provider keys or no legs polled yet, persist the scheduled connection summary on force
  if (!anyUpdated && !options.force && prevDoc?.legs?.length === legs.length && hasAnyFlightNumber) {
    return null;
  }

  const summary = assessTripConnections(legs, legRecords);
  const activeLeg = legRecords[summary.activeLegIndex] ?? legRecords[0];

  const flightDoc: FlightDoc & Record<string, unknown> = {
    tripId,
    provider: activeLeg?.provider ?? 'scheduled',
    flightNumber: activeLeg?.flightNumber ?? trip.flightNumber ?? '',
    airline: activeLeg?.airline ?? trip.airline ?? null,
    departureAirport: activeLeg?.departureAirport ?? trip.departureAirport?.airportCode ?? trip.from,
    arrivalAirport: activeLeg?.arrivalAirport ?? trip.destinationAirport?.airportCode ?? trip.to,
    departureTimezone: activeLeg?.departureTimezone ?? null,
    arrivalTimezone: activeLeg?.arrivalTimezone ?? null,
    status: activeLeg?.status ?? 'scheduled',
    normalizedStatus: activeLeg?.normalizedStatus ?? 'scheduled',
    rawProviderStatus: activeLeg?.rawProviderStatus ?? null,
    gate: activeLeg?.gate ?? null,
    terminal: activeLeg?.terminal ?? null,
    arrivalGate: activeLeg?.arrivalGate ?? null,
    arrivalTerminal: activeLeg?.arrivalTerminal ?? null,
    baggage: activeLeg?.baggage ?? null,
    delayMinutes: activeLeg?.delayMinutes ?? null,
    departureActual: activeLeg?.actualDeparture ?? null,
    arrivalActual: activeLeg?.actualArrival ?? null,
    scheduledDeparture: activeLeg?.scheduledDeparture ?? trip.departureTime,
    estimatedDeparture: activeLeg?.estimatedDeparture ?? null,
    scheduledArrival: activeLeg?.scheduledArrival ?? trip.arrivalTime,
    estimatedArrival: activeLeg?.estimatedArrival ?? null,
    calculatedArrivalPrediction: activeLeg?.calculatedArrivalPrediction ?? null,
    arrivalEstimateSource: activeLeg?.arrivalEstimateSource ?? null,
    arrivalConfidence: activeLeg?.arrivalConfidence ?? null,
    providerUpdatedAt: activeLeg?.providerUpdatedAt ?? null,
    lastSyncedAt: activeLeg?.lastSyncedAt ?? new Date().toISOString(),
    isMultiLeg: true,
    activeLegIndex: summary.activeLegIndex,
    overallConnectionRisk: summary.overallRisk,
    legs: legRecords,
    connections: summary.connections,
    updatedAt: FieldValue.serverTimestamp(),
  };

  const batch = db.batch();
  batch.set(db.collection('flight_monitoring').doc(tripId), flightDoc, { merge: true });
  batch.set(
    db.collection('trips').doc(tripId).collection('flight_monitoring').doc('current'),
    flightDoc,
    { merge: true },
  );
  await batch.commit();

  // Emit connection-specific alerts when risk escalates to critical or missed
  for (const conn of summary.connections) {
    const prevConn = prevConnections.find((c) => c.connectionIndex === conn.connectionIndex);
    const prevStatus = prevConn?.status ?? 'unknown';

    if (conn.status === 'missed' && prevStatus !== 'missed') {
      await writeAlert(tripId, `${tripId}_conn${conn.connectionIndex}_missed`, {
        userId: trip.userId, tripId,
        severity: 'critical', category: 'flight',
        title: `Missed connection in ${conn.hubAirportCode ?? 'transfer hub'}`,
        message: conn.reason,
        recommendation: `Contact your airline immediately to rebook ${conn.toFlightNumber ?? `Leg ${conn.toLegIndex + 1}`} and notify your arrival transfer operator.`,
        source: 'system', active: true, read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    } else if (conn.status === 'critical' && prevStatus !== 'critical' && prevStatus !== 'missed') {
      await writeAlert(tripId, `${tripId}_conn${conn.connectionIndex}_critical`, {
        userId: trip.userId, tripId,
        severity: 'warning', category: 'flight',
        title: `Critical connection risk in ${conn.hubAirportCode ?? 'transfer hub'}`,
        message: conn.reason,
        recommendation: conn.isTerminalChange
          ? `Head straight to Terminal ${conn.departureTerminal} upon landing and ask cabin crew for priority deplaning.`
          : 'Proceed directly to your connecting gate upon landing and monitor gate displays.',
        source: 'system', active: true, read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
  }

  // Propagate disruption to tour operator if final leg is disrupted OR a connection is missed
  const newlyMissedConn = summary.connections.find((c) => {
    const prevConn = prevConnections.find((p) => p.connectionIndex === c.connectionIndex);
    return c.status === 'missed' && prevConn?.status !== 'missed';
  });

  if (finalLegAdvisory && finalLegDisrupted) {
    await propagateFlightDisruptionToOperator(tripId, trip, finalLegAdvisory).catch((err) =>
      logger.warn(`propagateFlightDisruptionToOperator failed for ${tripId}:`, err),
    );
  } else if (newlyMissedConn) {
    const lastLeg = legs[legs.length - 1];
    const missedAdvisory = buildPickupDisruptionAdvisory({
      flightNumber: lastLeg?.flightNumber ?? trip.flightNumber ?? 'Connecting itinerary',
      normalizedStatus: 'delayed',
      delayMinutes: Math.max(90, newlyMissedConn.bufferLostMinutes || 90),
      estimatedArrival: null,
      scheduledArrival: lastLeg?.arrivalTime ?? trip.arrivalTime,
    });
    if (missedAdvisory) {
      await propagateFlightDisruptionToOperator(tripId, trip, missedAdvisory).catch((err) =>
        logger.warn(`propagateFlightDisruptionToOperator (missed conn) failed for ${tripId}:`, err),
      );
    }
  }

  return flightDoc;
}

async function writeFlightMonitoringForTrip(
  tripId: string,
  trip: TripDoc,
  options: { force?: boolean; webhookPayload?: ProviderFlightPayload; webhookProvider?: string; webhookFlightIata?: string } = {},
): Promise<FlightDoc | null> {
  const legs = normalizeTripLegs(trip);
  if (legs.length > 1) {
    return writeMultiLegFlightMonitoringForTrip(tripId, trip, legs, options);
  }

  if (!isNonEmptyString(trip.flightNumber)) return null;
  const aeroDataBoxKey = AERODATABOX_API_KEY.value() || process.env.AERODATABOX_API_KEY || '';
  const aviationStackKey = AVIATIONSTACK_API_KEY.value() || process.env.AVIATIONSTACK_API_KEY || '';
  if (!options.webhookPayload && !aeroDataBoxKey && !aviationStackKey) return null;

  const flightIata = trip.flightNumber.replace(/\s+/g, '').toUpperCase();

  // Read previous record first for adaptive polling & material change detection
  const prevSnap = await db.collection('flight_monitoring').doc(tripId).get();
  const prev = prevSnap.data() as (Partial<NormalizedFlightRecord> & { updatedAt?: FirebaseFirestore.Timestamp }) | undefined;

  if (!options.force && !options.webhookPayload) {
    const lastSyncedMs = prev?.lastSyncedAt
      ? Date.parse(prev.lastSyncedAt)
      : prev?.updatedAt?.toMillis?.() ?? null;
    const shouldPoll = shouldPollFlightNow(
      trip.departureTime,
      trip.arrivalTime,
      Number.isFinite(lastSyncedMs) ? lastSyncedMs : null,
      prev?.normalizedStatus ?? prev?.status,
    );
    if (!shouldPoll) {
      return null;
    }
  }

  try {
    let data: ProviderFlightPayload | null = options.webhookPayload ?? null;
    let providerName: string = options.webhookProvider ?? 'aviationstack';

    if (!data) {
      const tripAny = trip as any;
      const fetched = await fetchRealWorldFlight({
        flightIata,
        aeroDataBoxKey,
        aviationStackKey,
        matchContext: {
          departureTime: trip.departureTime,
          depIata: tripAny?.departureAirport?.iata ?? tripAny?.departureAirport?.code ?? null,
          arrIata: tripAny?.destinationAirport?.iata ?? tripAny?.destinationAirport?.code ?? null,
        },
      });
      if (!fetched) {
        logger.info(`writeFlightMonitoringForTrip: no date-matched data for ${flightIata}`);
        return null;
      }
      data = fetched.payload;
      providerName = fetched.provider;
    }

    const normalized = buildNormalizedFlightRecord(
      flightIata,
      data,
      trip.airline ?? null,
      trip.departureTime,
      trip.arrivalTime,
    );
    const changes = detectMaterialFlightChange(prev, normalized);

    const flightDoc: FlightDoc & Record<string, unknown> = {
      tripId,
      provider: providerName,
      flightNumber: normalized.flightNumber,
      airline: normalized.airline,
      departureAirport: normalized.departureAirport,
      arrivalAirport: normalized.arrivalAirport,
      departureTimezone: normalized.departureTimezone,
      arrivalTimezone: normalized.arrivalTimezone,
      status: normalized.status,
      normalizedStatus: normalized.normalizedStatus,
      rawProviderStatus: normalized.rawProviderStatus,
      gate: normalized.gate,
      terminal: normalized.terminal,
      arrivalGate: normalized.arrivalGate,
      arrivalTerminal: normalized.arrivalTerminal,
      baggage: normalized.baggage,
      delayMinutes: normalized.delayMinutes,
      departureActual: normalized.actualDeparture,
      arrivalActual: normalized.actualArrival,
      scheduledDeparture: normalized.scheduledDeparture,
      estimatedDeparture: normalized.estimatedDeparture,
      scheduledArrival: normalized.scheduledArrival,
      estimatedArrival: normalized.estimatedArrival,
      calculatedArrivalPrediction: normalized.calculatedArrivalPrediction,
      arrivalEstimateSource: normalized.arrivalEstimateSource,
      arrivalConfidence: normalized.arrivalConfidence,
      providerUpdatedAt: normalized.providerUpdatedAt,
      lastSyncedAt: normalized.lastSyncedAt,
      updatedAt: FieldValue.serverTimestamp(),
    };

    const batch = db.batch();
    batch.set(db.collection('flight_monitoring').doc(tripId), flightDoc, { merge: true });
    batch.set(
      db.collection('trips').doc(tripId).collection('flight_monitoring').doc('current'),
      flightDoc,
      { merge: true },
    );

    // Record status transition history when material change occurred
    if (changes.changed) {
      const transitionRef = db.collection('trips').doc(tripId).collection('flight_monitoring').doc(`transition_${Date.now()}`);
      batch.set(transitionRef, {
        fromStatus: prev?.normalizedStatus ?? prev?.status ?? null,
        toStatus: normalized.normalizedStatus,
        reasons: changes.reasons,
        delayMinutes: normalized.delayMinutes,
        gate: normalized.gate,
        terminal: normalized.terminal,
        recordedAt: FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();

    logger.info(
      `writeFlightMonitoringForTrip: ${flightIata} status=${normalized.normalizedStatus} (raw=${normalized.rawProviderStatus}) ` +
      `gate=${normalized.gate} terminal=${normalized.terminal} delay=${normalized.delayMinutes}m changed=${changes.changed}`,
    );

    // Generate deterministic alerts ONLY on material changes
    if (changes.gateChanged) {
      await writeAlert(tripId, `${tripId}_gate_${normalized.gate}`, {
        userId: trip.userId, tripId,
        severity: 'critical', category: 'gate',
        title: `Gate changed: ${prev!.gate} → ${normalized.gate}`,
        message: `Flight ${flightIata} gate has changed from ${prev!.gate} to ${normalized.gate}. Allow extra walking time.`,
        recommendation: `Proceed to gate ${normalized.gate} and confirm with airport staff.`,
        source: 'aviationstack', active: true, read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    if (changes.terminalChanged) {
      await writeAlert(tripId, `${tripId}_terminal_${normalized.terminal}`, {
        userId: trip.userId, tripId,
        severity: 'critical', category: 'gate',
        title: `Terminal changed: ${prev!.terminal} → ${normalized.terminal}`,
        message: `Flight ${flightIata} moved from Terminal ${prev!.terminal} to Terminal ${normalized.terminal}.`,
        recommendation: 'Allow extra transfer time between terminals and re-check security queues.',
        source: 'aviationstack', active: true, read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    if (normalized.delayMinutes != null && normalized.delayMinutes >= 30 && changes.delayIncreased) {
      const delaySeverity: AlertDoc['severity'] =
        normalized.delayMinutes >= 120 ? 'critical' : normalized.delayMinutes >= 60 ? 'warning' : 'info';
      const bucket = Math.floor(normalized.delayMinutes / 15) * 15;
      await writeAlert(tripId, `${tripId}_delay_${bucket}`, {
        userId: trip.userId, tripId,
        severity: delaySeverity, category: 'flight',
        title: `${flightIata} delayed ${normalized.delayMinutes} minutes`,
        message: `Flight ${flightIata} is delayed by ${normalized.delayMinutes} minutes.${normalized.estimatedArrival ? ` Revised arrival estimate: ${normalized.estimatedArrival}.` : ''}`,
        recommendation: normalized.delayMinutes >= 120
          ? 'Contact your airline about rebooking and update your airport pickup / hotel check-in.'
          : 'Monitor gate updates and review your airport pickup timing.',
        source: 'aviationstack', active: true, read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    if (normalized.normalizedStatus === 'cancelled' && (prev?.normalizedStatus !== 'cancelled' && prev?.status !== 'canceled')) {
      await writeAlert(tripId, `${tripId}_canceled`, {
        userId: trip.userId, tripId,
        severity: 'critical', category: 'flight',
        title: `Flight ${flightIata} cancelled`,
        message: `Your flight has been cancelled by the airline. Contact your airline for rebooking or refund options.`,
        recommendation: 'Contact your airline immediately and notify your transfer operator or hotel.',
        source: 'aviationstack', active: true, read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    if (normalized.normalizedStatus === 'diverted' && prev?.normalizedStatus !== 'diverted') {
      await writeAlert(tripId, `${tripId}_diverted`, {
        userId: trip.userId, tripId,
        severity: 'critical', category: 'flight',
        title: `Flight ${flightIata} diverted`,
        message: `Flight ${flightIata} has been diverted. Confirm the revised arrival airport with your airline.`,
        recommendation: 'Contact your airline and alert your ground transport operator.',
        source: 'aviationstack', active: true, read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    // Ecosystem bridge: automatically propagate material flight disruptions to
    // the assigned tour operator's active pickups, ride requests, and notifications.
    const pickupAdvisory = buildPickupDisruptionAdvisory({
      flightNumber: flightIata,
      normalizedStatus: normalized.normalizedStatus,
      delayMinutes: normalized.delayMinutes,
      estimatedArrival: normalized.estimatedArrival,
      scheduledArrival: normalized.scheduledArrival ?? trip.arrivalTime,
    });
    const disruptionTrigger =
      (normalized.delayMinutes != null && normalized.delayMinutes >= 30 && changes.delayIncreased) ||
      (normalized.normalizedStatus === 'cancelled' && prev?.normalizedStatus !== 'cancelled' && prev?.status !== 'canceled') ||
      (normalized.normalizedStatus === 'diverted' && prev?.normalizedStatus !== 'diverted');

    if (pickupAdvisory && disruptionTrigger) {
      await propagateFlightDisruptionToOperator(tripId, trip, pickupAdvisory).catch((err) =>
        logger.warn(`propagateFlightDisruptionToOperator failed for ${tripId}:`, err),
      );
    }

    return flightDoc;
  } catch (e) {
    logger.warn('writeFlightMonitoringForTrip: error', e);
    return null;
  }
}

async function propagateFlightDisruptionToOperator(
  tripId: string,
  trip: TripDoc,
  advisory: ReturnType<typeof buildPickupDisruptionAdvisory>,
): Promise<void> {
  if (!advisory) return;

  const [assignSnap, reqSnap, relSnap] = await Promise.all([
    db.collection('assignments').where('tripId', '==', tripId).get(),
    db.collection('rideRequests').where('tripId', '==', tripId).get(),
    db.collection('travelerOperators').where('tripId', '==', tripId).where('active', '==', true).get(),
  ]);

  const operatorIds = new Set<string>();
  const batch = db.batch();
  let writes = 0;

  const disruptionPayload = {
    ...advisory,
    acknowledgedAt: null,
    updatedAt: FieldValue.serverTimestamp(),
  };

  assignSnap.docs.forEach((docSnap) => {
    const data = docSnap.data();
    const st = String(data.status || '');
    if (st === 'completed' || st === 'cancelled') return;
    if (typeof data.operatorId === 'string' && data.operatorId) operatorIds.add(data.operatorId);
    batch.set(docSnap.ref, { flightDisruption: disruptionPayload, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    writes++;
  });

  reqSnap.docs.forEach((docSnap) => {
    const data = docSnap.data();
    const st = String(data.status || '');
    if (st === 'completed' || st === 'cancelled') return;
    if (typeof data.operatorId === 'string' && data.operatorId) operatorIds.add(data.operatorId);
    batch.set(docSnap.ref, { flightDisruption: disruptionPayload, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    writes++;
  });

  relSnap.docs.forEach((docSnap) => {
    const opId = String(docSnap.data().operatorId || '');
    if (opId) operatorIds.add(opId);
  });

  const bucket = advisory.delayMinutes != null ? Math.floor(advisory.delayMinutes / 15) * 15 : advisory.disruptionType;
  operatorIds.forEach((operatorId) => {
    const notifRef = db.collection('notifications').doc(`pickup_disruption_${tripId}_${operatorId}_${bucket}`);
    batch.set(
      notifRef,
      {
        userId: operatorId,
        userType: 'operator',
        type: 'flight_disruption_pickup',
        title: `Adjust pickup: ${advisory.headline}`,
        message: `${trip.title || trip.to || 'Assigned traveler'}: ${advisory.recommendedAction}`,
        data: {
          tripId,
          travelerId: trip.userId,
          flightNumber: advisory.flightNumber,
          disruptionType: advisory.disruptionType,
          delayMinutes: advisory.delayMinutes,
          revisedArrivalIso: advisory.revisedArrivalIso,
        },
        read: false,
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    writes++;
  });

  if (writes > 0) {
    await batch.commit();
    logger.info(`propagateFlightDisruptionToOperator: synced ${advisory.headline} to ${operatorIds.size} operator(s) for trip ${tripId}`);
  }
}

/* ─── Trip normalization ──────────────────────────────────────────────────── */

async function ensureTripSystemFields(tripId: string, before: TripDoc | null, after: TripDoc & { _synced?: boolean }): Promise<void> {
  if (after._synced === true) return;
  const patch: Partial<TripDoc> & { _synced?: boolean } = {};
  const depIso = asIsoString(after.departureTime);
  const arrIso = asIsoString(after.arrivalTime);
  if (depIso && depIso !== after.departureTime) patch.departureTime = depIso;
  if (arrIso && arrIso !== after.arrivalTime) patch.arrivalTime = arrIso;
  if (!after.monitoringStatus) patch.monitoringStatus = 'unknown';
  if (!after.lastMileStatus) patch.lastMileStatus = 'none';
  if (!Object.keys(patch).length) return;
  patch._synced = true;
  patch.updatedAt = FieldValue.serverTimestamp();
  await db.collection('trips').doc(tripId).set(patch, { merge: true });
}

/* ─── Cleanup ─────────────────────────────────────────────────────────────── */

async function commitChunkedDeletes(refs: FirebaseFirestore.DocumentReference[]): Promise<void> {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const batch = db.batch();
    refs.slice(i, i + CHUNK_SIZE).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

async function cleanupTripArtifacts(tripId: string): Promise<void> {
  const refsToDelete: FirebaseFirestore.DocumentReference[] = [];
  const flat = ['alerts', 'recommendations', 'transport_options', 'flight_monitoring', 'weather_monitoring'] as const;
  for (const col of flat) {
    const snap = await db.collection(col).where('tripId', '==', tripId).get();
    snap.docs.forEach((d) => refsToDelete.push(d.ref));
  }
  const subCols = ['alerts', 'recommendations', 'weather_monitoring', 'flight_monitoring', 'monitoring', 'sharedUpdates'];
  for (const sc of subCols) {
    const snap = await db.collection('trips').doc(tripId).collection(sc).get();
    snap.docs.forEach((d) => refsToDelete.push(d.ref));
  }
  // Clean up trip-keyed singletons
  refsToDelete.push(db.collection('recoveryPlans').doc(tripId));
  refsToDelete.push(db.collection('tripPickupPreferences').doc(tripId));
  refsToDelete.push(db.collection('mobility').doc(tripId));

  await commitChunkedDeletes(refsToDelete);
}

/* ─── Concurrency helper ──────────────────────────────────────────────────── */

function withConcurrency<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  return Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await fn(items[idx]!);
      }
    }),
  ).then(() => undefined);
}

/* ─── Full monitoring cycle (AI-only) ────────────────────────────────────── */

async function runMonitoringCycle(
  tripId: string,
  trip: TripDoc,
  options: { forceFlight?: boolean } = {},
): Promise<void> {
  // Never monitor completed or cancelled trips, or trips with monitoring explicitly disabled
  const st = String(trip.status ?? '').toLowerCase();
  if (st === 'completed' || st === 'canceled' || st === 'cancelled' || (trip as any).monitoringEnabled === false) {
    return;
  }

  const [weather, flight] = await Promise.all([
    writeWeatherForTrip(tripId, trip),
    writeFlightMonitoringForTrip(tripId, trip, { force: options.forceFlight }),
  ]);

  // STRICTLY AI-generated alerts and recommendations — no template fallback
  const apiKey = GEMINI_API_KEY.value() || process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    logger.error(`runMonitoringCycle: GEMINI_API_KEY not configured — skipping AI generation for ${tripId}`);
    return;
  }

  try {
    const {
      generateAlertsWithAI,
      generateRecommendationsWithAI,
      writeAIAlerts,
      writeAIRecommendations,
    } = await import('./aiInsights');

    const tripContext = {
      tripId,
      userId: trip.userId,
      title: trip.title,
      from: trip.from,
      to: trip.to,
      departureTime: trip.departureTime,
      arrivalTime: trip.arrivalTime,
      airline: trip.airline,
      flightNumber: trip.flightNumber,
      status: trip.status,
      monitoringStatus: trip.monitoringStatus,
    };

    const weatherContext = weather ? {
      location: weather.location,
      tempC: weather.tempC,
      feelsLikeC: weather.feelsLikeC,
      description: weather.description,
      weatherMain: weather.weatherMain,
      windKph: weather.windKph,
      humidity: weather.humidity,
      riskScore: weather.riskScore,
      riskSummary: weather.riskSummary,
    } : null;

    const flightContext = flight ? {
      status: flight.status,
      gate: flight.gate,
      terminal: flight.terminal,
      delayMinutes: flight.delayMinutes,
      departureActual: flight.departureActual,
    } : null;

    const [aiAlerts, aiRecs] = await Promise.all([
      generateAlertsWithAI(apiKey, tripContext, weatherContext, flightContext),
      generateRecommendationsWithAI(apiKey, tripContext, weatherContext, flightContext),
    ]);

    await writeAIAlerts(tripId, tripContext, aiAlerts);
    await writeAIRecommendations(tripId, tripContext, aiRecs);

    logger.info(`runMonitoringCycle: AI generated ${aiAlerts.length} alerts and ${aiRecs.length} recommendations for ${tripId}`);
  } catch (e) {
    logger.error(`runMonitoringCycle: AI generation FAILED for ${tripId} — no alerts/recommendations generated`, e);
    // NO FALLBACK — strictly AI only
  }

  // Update monitoring snapshot
  await db.collection('trips').doc(tripId).collection('monitoring').doc('latest').set({
    lastCycleAt: FieldValue.serverTimestamp(),
    weatherRiskScore: weather?.riskScore ?? null,
    flightStatus: flight?.status ?? null,
    flightDelay: flight?.delayMinutes ?? null,
  }, { merge: true });
}

/* ─── Exported Cloud Functions ────────────────────────────────────────────── */

export const monitorTrips = onSchedule(
  { schedule: 'every 15 minutes', secrets: [OPENWEATHER_API_KEY, AERODATABOX_API_KEY, AVIATIONSTACK_API_KEY, GEMINI_API_KEY] },
  async () => {
    const futureIso = new Date(Date.now() + 48 * 3_600_000).toISOString();
    const pastIso = new Date(Date.now() - 24 * 3_600_000).toISOString();
    // Query bounded by lower arrivalTime so historical trips can NEVER starve active trips!
    const snap = await db.collection('trips')
      .where('arrivalTime', '>=', pastIso)
      .orderBy('arrivalTime', 'asc')
      .limit(500)
      .get();

    const active = snap.docs
      .map((d) => ({ id: d.id, trip: d.data() as TripDoc & { monitoringEnabled?: boolean } }))
      .filter(({ trip }) => {
        if (!isNonEmptyString(trip?.userId)) return false;
        const st = String(trip.status ?? '').toLowerCase();
        if (st === 'completed' || st === 'canceled' || st === 'cancelled') return false;
        if (trip.monitoringEnabled === false) return false;
        return typeof trip.departureTime === 'string' && trip.departureTime <= futureIso;
      });

    logger.info(`monitorTrips: running cycle for ${active.length} active/upcoming trips`);
    await withConcurrency(active, 5, ({ id, trip }) => runMonitoringCycle(id, trip));
    logger.info(`monitorTrips: done at ${utcNowIso()}`);
  },
);

export const seedTripArtifactsOnCreate = onDocumentCreated(
  { document: 'trips/{tripId}', secrets: [OPENWEATHER_API_KEY, AERODATABOX_API_KEY, AVIATIONSTACK_API_KEY, GEMINI_API_KEY] },
  async (event) => {
    const tripId = String(event.params.tripId);
    const trip = event.data?.data() as TripDoc | undefined;
    if (!trip || !isNonEmptyString(trip.userId)) return;
    await ensureTripSystemFields(tripId, null, trip);
    await runMonitoringCycle(tripId, trip, { forceFlight: true });
  },
);

export const syncTripOnUpdate = onDocumentUpdated(
  { document: 'trips/{tripId}', secrets: [OPENWEATHER_API_KEY, AERODATABOX_API_KEY, AVIATIONSTACK_API_KEY, GEMINI_API_KEY] },
  async (event) => {
    const tripId = String(event.params.tripId);
    const before = event.data?.before.data() as (TripDoc & { _synced?: boolean }) | undefined;
    const after = event.data?.after.data() as (TripDoc & { _synced?: boolean }) | undefined;
    if (!after || !isNonEmptyString(after.userId)) return;

    if (after._synced === true) {
      await db.collection('trips').doc(tripId).update({ _synced: FieldValue.delete() });
      return;
    }
    await ensureTripSystemFields(tripId, before ?? null, after);

    // Do NOT trigger on `monitoringStatus` change (avoids cascade loop with onFlightMonitoringUpdate)
    const changed =
      before?.from !== after.from ||
      before?.to !== after.to ||
      before?.departureTime !== after.departureTime ||
      before?.arrivalTime !== after.arrivalTime ||
      before?.flightNumber !== after.flightNumber ||
      JSON.stringify(before?.legs ?? null) !== JSON.stringify(after.legs ?? null);

    if (changed) await runMonitoringCycle(tripId, after, { forceFlight: true });
  },
);

export const cleanupOnTripDelete = onDocumentDeleted('trips/{tripId}', async (event) => {
  await cleanupTripArtifacts(String(event.params.tripId));
});

export const notifyOnNewAlert = onDocumentCreated('alerts/{alertId}', async (event) => {
  const alert = event.data?.data() as Partial<AlertDoc> | undefined;
  if (!alert?.userId) return;

  const userSnap = await db.collection('users').doc(alert.userId).get();
  const userData = userSnap.data() as (UserDoc & { notificationPreferences?: UserNotificationPrefs }) | undefined;
  const tokens: string[] = Array.isArray(userData?.devicePushTokens) ? userData!.devicePushTokens : [];
  const priority = alert.severity === 'critical' ? 'critical' : alert.severity === 'warning' ? 'high' : 'normal';

  // Mirror into unified notifications inbox & send preference-checked FCM push with token pruning
  await dispatchNotification(db, {
    dedupId: `alert_${String(event.params.alertId)}`,
    userId: alert.userId,
    userType: 'traveler',
    type: alert.category === 'weather' ? 'weather_alert' : 'flight_alert',
    title: alert.title ?? 'Travel Alert',
    message: alert.message ?? '',
    priority,
    preferenceCategory: alert.severity === 'critical' ? 'always' : 'disruptionAlerts',
    deepLink: alert.tripId ? `/alerts/${String(event.params.alertId)}` : '/alerts-center',
    data: {
      tripId: String(alert.tripId ?? ''),
      severity: String(alert.severity ?? ''),
      alertId: String(event.params.alertId),
      category: String(alert.category ?? ''),
    },
    expiresInHours: 48,
  });

  // Preserve silence if tokens are empty or user opted out (handled cleanly by dispatchNotification)
  void tokens;
  void shouldSendPushForPreferences;
});

/* ─── refreshTripMonitoring callable ─────────────────────────────────────── */

export const refreshTripMonitoring = onCall(
  { secrets: [OPENWEATHER_API_KEY, AERODATABOX_API_KEY, AVIATIONSTACK_API_KEY, GEMINI_API_KEY] },
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
    const tripId = String((req.data as any)?.tripId ?? '');
    if (!tripId) throw new HttpsError('invalid-argument', 'tripId is required.');

    const snap = await db.collection('trips').doc(tripId).get();
    if (!snap.exists) throw new HttpsError('not-found', 'Trip not found.');
    const trip = snap.data() as TripDoc;
    if (trip.userId !== uid) throw new HttpsError('permission-denied', 'Access denied.');

    await runMonitoringCycle(tripId, trip, { forceFlight: true });
    logger.info(`refreshTripMonitoring: done for tripId=${tripId}`);
    return { ok: true };
  },
);

/* ─── Save for later callable ─────────────────────────────────────────────── */

export const saveItem = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  const { itemId, itemType, tripId, data } = req.data as {
    itemId: string; itemType: 'alert' | 'recommendation' | 'insight'; tripId: string; data: Record<string, unknown>;
  };
  if (!itemId || !itemType || !tripId) throw new HttpsError('invalid-argument', 'itemId, itemType, tripId required.');

  const savedId = `${uid}_${itemId}`;
  await db.collection('users').doc(uid).collection('saved').doc(savedId).set({
    uid, itemId, itemType, tripId, data,
    savedAt: FieldValue.serverTimestamp(),
    tags: [],
  }, { merge: true });

  return { ok: true, savedId };
});

/* ─── Unsave item callable ────────────────────────────────────────────────── */

export const unsaveItem = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  const { itemId } = req.data as { itemId: string };
  if (!itemId) throw new HttpsError('invalid-argument', 'itemId required.');

  const savedId = `${uid}_${itemId}`;
  await db.collection('users').doc(uid).collection('saved').doc(savedId).delete();

  return { ok: true };
});

/* ─── App Rating callable ─────────────────────────────────────────────────── */

export const submitAppRating = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  const { stars, feedback } = (req.data ?? {}) as { stars: number; feedback?: string };
  if (typeof stars !== 'number' || !Number.isFinite(stars) || !Number.isInteger(stars) || stars < 1 || stars > 5) {
    throw new HttpsError('invalid-argument', 'stars must be an integer 1–5.');
  }
  const safeFeedback = typeof feedback === 'string' ? feedback.trim().slice(0, 1000) : '';

  const userRatingRef = db.collection('users').doc(uid).collection('ratings').doc('app_rating');
  const userRef = db.collection('users').doc(uid);
  const aggRef = db.collection('app_ratings').doc('aggregate');

  // Read existing user rating INSIDE the transaction BEFORE overwriting it so
  // global totalRatings and totalStars compute accurately.
  await db.runTransaction(async (tx) => {
    const [agg, prevUserRating] = await Promise.all([
      tx.get(aggRef),
      tx.get(userRatingRef),
    ]);
    const prev = agg.data() ?? { totalStars: 0, totalRatings: 0 };
    const prevStars = prevUserRating.exists ? Number(prevUserRating.data()?.stars ?? 0) : 0;
    const wasExisting = prevStars > 0;

    const newTotal = wasExisting ? prev.totalRatings : prev.totalRatings + 1;
    const newTotalStars = Math.max(0, prev.totalStars - (wasExisting ? prevStars : 0) + stars);

    tx.set(
      userRatingRef,
      { uid, stars, feedback: safeFeedback || null, updatedAt: FieldValue.serverTimestamp(), ...(wasExisting ? {} : { createdAt: FieldValue.serverTimestamp() }) },
      { merge: true },
    );

    // Write properly nested `travel_behavior: { rating }` (not literal dotted key)
    tx.set(
      userRef,
      {
        travel_behavior: { rating: stars },
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    tx.set(
      aggRef,
      {
        totalStars: newTotalStars,
        totalRatings: newTotal,
        averageRating: newTotal > 0 ? newTotalStars / newTotal : stars,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  });

  return { ok: true };
});

/* ─── Generate share update callable ─────────────────────────────────────── */

export const generateShareUpdate = onCall(
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

    const tripId = String((req.data as any)?.tripId ?? '');
    if (!tripId) throw new HttpsError('invalid-argument', 'tripId required.');

    const tripSnap = await db.collection('trips').doc(tripId).get();
    if (!tripSnap.exists) throw new HttpsError('not-found', 'Trip not found.');
    const trip = tripSnap.data() as TripDoc;
    if (trip.userId !== uid) throw new HttpsError('permission-denied', 'Access denied.');

    const [flightSnap, weatherSnap] = await Promise.all([
      db.collection('flight_monitoring').doc(tripId).get(),
      db.collection('weather_monitoring').doc(tripId).get(),
    ]);

    const flight = flightSnap.data() as FlightDoc | undefined;
    const weather = weatherSnap.data() as any;

    const dest = trip.destinationAirport?.city ?? trip.to;
    const flightStr = trip.flightNumber ?? 'flight';
    const status = flight?.status ?? 'scheduled';
    const delay = flight?.delayMinutes;
    const tempC = weather?.current?.temp != null ? `${Math.round(weather.current.temp)}°C` : null;
    const weatherDesc = weather?.current?.weather?.[0]?.description ?? null;

    // Build human-readable share text
    const lines: string[] = [];
    lines.push(`✈️ ${trip.title}`);
    lines.push(`${flightStr}: ${trip.from} → ${dest}`);

    if (status === 'canceled') {
      lines.push(`🚫 CANCELED — contacting airline`);
    } else if (delay != null && delay >= 15) {
      const depTime = flight?.departureActual
        ? new Date(flight.departureActual).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
        : null;
      lines.push(`⚠️ Delayed ${delay} min${depTime ? ` · new departure ${depTime}` : ''}`);
    } else {
      lines.push(`✅ On schedule`);
    }

    if (tempC) {
      lines.push(`🌤️ ${dest}: ${tempC}${weatherDesc ? `, ${weatherDesc}` : ''}`);
    }

    const depLabel = new Date(trip.departureTime).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const arrLabel = new Date(trip.arrivalTime).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    lines.push(`🕐 ${depLabel} → ${arrLabel}`);
    lines.push(`Shared via TICS Travel Monitor`);

    const shareText = lines.join('\n');

    // Save to sharedUpdates subcollection
    await db.collection('trips').doc(tripId).collection('sharedUpdates').add({
      uid, tripId, shareText,
      flightStatus: status, delay: delay ?? null, tempC: weather?.current?.temp ?? null,
      createdAt: FieldValue.serverTimestamp(),
    });

    return { ok: true, shareText };
  },
);

/* ─── ensureUserDoc callable ──────────────────────────────────────────────── */

export const ensureUserDoc = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  await db.collection('users').doc(uid).set(
    { updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return { ok: true };
});

/* ─── registerPushToken callable ──────────────────────────────────────────── */

export const registerPushToken = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const token = String((req.data as any)?.token ?? '').trim();
  if (!token || token.length > 512) throw new HttpsError('invalid-argument', 'Valid token is required.');

  await db.collection('users').doc(uid).set(
    { devicePushTokens: admin.firestore.FieldValue.arrayUnion(token), updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return { ok: true };
});

export const unregisterPushToken = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const token = String((req.data as any)?.token ?? '').trim();
  if (!token) throw new HttpsError('invalid-argument', 'token is required.');

  await db.collection('users').doc(uid).set(
    { devicePushTokens: admin.firestore.FieldValue.arrayRemove(token), updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
  return { ok: true };
});

/* ─── AI Assistant callable ───────────────────────────────────────────────── */

function extractGeminiText(json: any): string {
  return (json?.candidates?.[0]?.content?.parts ?? [])
    .filter((p: any) => typeof p?.text === 'string')
    .map((p: any) => p.text as string)
    .join('\n')
    .trim();
}

/* ─── Auto-Completion Engine ──────────────────────────────────────────────── */

const GRACE_PERIOD_MS = 45 * 60 * 1000; // 45 minutes grace period after arrival

/**
 * Scheduled cloud function that runs every 15 minutes to auto-complete trips
 * that have passed their arrival time + grace period.
 */
export const autoCompleteTrips = onSchedule('every 15 minutes', async () => {
  const now = Date.now();
  const cutoff = new Date(now - GRACE_PERIOD_MS).toISOString();

  logger.info(`autoCompleteTrips: checking for trips before ${cutoff}`);

  try {
    const tripsSnap = await db.collection('trips')
      .where('arrivalTime', '<', cutoff)
      .where('status', 'not-in', ['completed', 'canceled', 'cancelled'])
      .limit(500)
      .get();

    const toComplete = tripsSnap.docs.filter((d) => {
      const trip = d.data() as TripDoc;
      const arrMs = Date.parse(trip.arrivalTime);
      return Number.isFinite(arrMs) && now > arrMs + GRACE_PERIOD_MS;
    });

    // Chunked batches (max 200 trips = 400 writes per batch) so large sweeps never exceed 500-op limit
    const CHUNK = 200;
    for (let i = 0; i < toComplete.length; i += CHUNK) {
      const batch = db.batch();
      for (const doc of toComplete.slice(i, i + CHUNK)) {
        const trip = doc.data() as TripDoc;
        logger.info(`autoCompleteTrips: completing trip "${trip.title}" (${doc.id})`);
        batch.update(db.collection('trips').doc(doc.id), {
          status: 'completed',
          monitoringEnabled: false,
          completedAt: FieldValue.serverTimestamp(),
          lastSyncedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        batch.set(db.collection('flight_monitoring').doc(doc.id), {
          status: 'landed',
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      await batch.commit();
    }

    logger.info(`autoCompleteTrips: completed ${toComplete.length} trips`);
  } catch (e) {
    logger.error('autoCompleteTrips: error', e);
  }
});

/**
 * When a trip is updated, auto-complete it if arrival time + grace period has passed.
 */
export const onTripUpdateAutoComplete = onDocumentUpdated('trips/{tripId}', async (event) => {
  const tripId = event.params.tripId;
  const before = event.data?.before?.data() as TripDoc | undefined;
  const after = event.data?.after?.data() as TripDoc | undefined;

  if (!after || after.status === 'completed' || after.status === 'canceled') return;

  const now = Date.now();
  const arrMs = Date.parse(after.arrivalTime);

  if (!Number.isFinite(arrMs)) return;
  if (now <= arrMs + GRACE_PERIOD_MS) return;

  logger.info(`onTripUpdateAutoComplete: auto-completing trip ${tripId}`);

  await event.data?.after.ref.update({
    status: 'completed',
    monitoringEnabled: false,
    completedAt: FieldValue.serverTimestamp(),
    lastSyncedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
});

/* ─── Monitoring Status Sync ──────────────────────────────────────────────── */

/**
 * When flight_monitoring gets updated, sync the trip's monitoring status
 * and potentially auto-complete the trip if it's landed and past arrival.
 */
export const onFlightMonitoringUpdate = onDocumentUpdated('flight_monitoring/{tripId}', async (event) => {
  const tripId = event.params.tripId;
  const before = event.data?.before?.data() as FlightDoc | undefined;
  const after = event.data?.after?.data() as FlightDoc | undefined;

  if (!after) return;

  // Get the trip doc
  const tripSnap = await db.collection('trips').doc(tripId).get();
  if (!tripSnap.exists) return;
  const trip = tripSnap.data() as TripDoc;

  // If flight has landed (for multi-leg, the final leg must have landed) and trip is past arrival + grace period, auto-complete
  const finalLegLanded =
    after.isMultiLeg && Array.isArray(after.legs) && after.legs.length > 0
      ? after.legs[after.legs.length - 1]?.status === 'landed'
      : after.status === 'landed';

  if (finalLegLanded) {
    const now = Date.now();
    const arrMs = Date.parse(trip.arrivalTime);

    if (Number.isFinite(arrMs) && now > arrMs + GRACE_PERIOD_MS && trip.status !== 'completed' && trip.status !== 'canceled') {
      logger.info(`onFlightMonitoringUpdate: auto-completing trip ${tripId} (flight landed)`);

      await tripSnap.ref.update({
        status: 'completed',
        monitoringEnabled: false,
        completedAt: FieldValue.serverTimestamp(),
        lastSyncedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }

  // Sync monitoring status changes (also flag at_risk when a connecting flight is critical/missed)
  const connRiskChanged =
    (after.overallConnectionRisk ?? 'none') !== (before?.overallConnectionRisk ?? 'none');
  if (after.status !== (before?.status ?? 'unknown') || connRiskChanged) {
    const connectionAtRisk =
      after.overallConnectionRisk === 'missed' || after.overallConnectionRisk === 'critical';
    const monitoringStatus =
      connectionAtRisk || after.status === 'canceled'
        ? 'at_risk'
        : after.status === 'active' || after.status === 'scheduled'
          ? 'on_track'
          : 'unknown';

    await tripSnap.ref.update({
      monitoringStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
});

export {
  notifyAssignmentCreated,
  notifyAssignmentUpdated,
  bridgeConfirmedTravelRequest,
  notifyConversationMessage,
} from './assignmentNotifications';
export { generateDestinationRecommendations, logDestinationInteraction } from './destinationRecommendations';
export {
  requestOperatorOnboarding,
  approveOperatorApplication,
  syncOperatorClaims,
  operatorTripBriefing,
} from './operatorAuth';
export { exploreDiscoverAI, getDiscoveryWeather, searchPexelsImages, discoverEventsProxy } from './exploreAI';

/* ─── Real-Time Push Flight Webhook (AeroDataBox / FlightAware / Cirium) ─── */

export const flightStatusWebhook = onRequest(
  { secrets: [FLIGHT_WEBHOOK_SECRET] },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      return;
    }

    const expectedSecret = FLIGHT_WEBHOOK_SECRET.value() || process.env.FLIGHT_WEBHOOK_SECRET || '';
    // Header-only secret (never accept secrets in URL query strings where they leak into logs)
    const providedSecret = String(req.headers['x-tics-webhook-secret'] ?? '');
    const expectedBuf = Buffer.from(expectedSecret, 'utf8');
    const providedBuf = Buffer.from(providedSecret, 'utf8');
    if (
      !expectedSecret ||
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      res.status(401).json({ ok: false, error: 'Unauthorized webhook request' });
      return;
    }

    const body: any = req.body ?? {};
    // Accept either AeroDataBox webhook format (`flights: [...]`) or canonical ProviderFlightPayload
    const rawItems: any[] = (
      Array.isArray(body?.flights)
        ? body.flights
        : body?.flight
          ? [body.flight]
          : [body]
    ).slice(0, 50);

    let updatedTrips = 0;
    for (const item of rawItems) {
      const flightIata = String(
        item?.number ?? item?.flightNumber ?? item?.flight_iata ?? item?.ident_iata ?? '',
      )
        .replace(/\s+/g, '')
        .toUpperCase();
      if (!flightIata) continue;

      const isAeroDataBox = Boolean(item?.departure?.scheduledTime || item?.arrival?.scheduledTime || item?.status);
      const adapted: ProviderFlightPayload = isAeroDataBox
        ? adaptAeroDataBoxFlight(item)
        : (item as ProviderFlightPayload);
      const providerName = isAeroDataBox ? 'aerodatabox_webhook' : 'flight_webhook';

      const snap = await db
        .collection('trips')
        .where('flightNumber', '==', flightIata)
        .limit(25)
        .get();

      for (const docSnap of snap.docs) {
        const trip = docSnap.data() as TripDoc;
        const st = String(trip?.status ?? '').toLowerCase();
        if (st === 'completed' || st === 'canceled' || st === 'cancelled') continue;
        await writeFlightMonitoringForTrip(docSnap.id, trip, {
          force: true,
          webhookPayload: adapted,
          webhookProvider: providerName,
        });
        updatedTrips++;
      }
    }

    res.status(200).json({ ok: true, updatedTrips });
  },
);
export {
  executeRecoveryAction,
  awardEcosystemXP,
  createTripShareLink,
  getPublicTripShare,
  ensurePickupPin,
  verifyPickupHandshake,
  driverUpdateAssignment,
  registerDriverAccount,
  submitVerifiedReview,
  inviteTripCompanion,
  joinTripByInvite,
  upsertOrganization,
} from './ecosystem';
export {
  createEscrowPayment,
  releaseEscrowPayment,
  refundEscrowPayment,
  createTicsProCheckout,
  activateTicsPro,
  verifyFlutterwavePayment,
  flutterwaveWebhook,
  flutterwaveCallback,
} from './payments';

const assistantRateWindows = new Map<string, number[]>();
function allowAssistantCall(uid: string): boolean {
  const now = Date.now();
  const list = (assistantRateWindows.get(uid) ?? []).filter((ts) => now - ts < 60_000);
  if (list.length >= 20) {
    assistantRateWindows.set(uid, list);
    return false;
  }
  list.push(now);
  assistantRateWindows.set(uid, list);
  return true;
}

export const assistantChat = onCall(
  { secrets: [GEMINI_API_KEY] },
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
    if (!allowAssistantCall(uid)) {
      throw new HttpsError('resource-exhausted', 'Too many assistant requests. Please wait a moment.');
    }

    const message = String((req.data as any)?.message ?? '').trim();
    const rawConvId: string | null = (req.data as any)?.conversationId ? String((req.data as any).conversationId) : null;
    const tripId: string | null = (req.data as any)?.tripId ? String((req.data as any).tripId) : null;
    const resetConversation: boolean = Boolean((req.data as any)?.reset);

    if (!message) throw new HttpsError('invalid-argument', 'Message is required.');
    if (message.length > 2000) throw new HttpsError('invalid-argument', 'Message too long.');

    // Validate ownership if client supplies a conversationId
    if (rawConvId && !rawConvId.startsWith(`${uid}_`) && !rawConvId.startsWith(`conv_${uid}_`)) {
      throw new HttpsError('permission-denied', 'Invalid conversationId for this user.');
    }

    const {
      buildAssistantContext,
      buildSystemPromptFromContext,
      getConversationHistory,
      createConversation,
      archiveConversation,
      updateConversationSummary,
      incrementMessageCount,
    } = await import('./assistant/context');

    const {
      ASSISTANT_TOOL_DECLARATIONS,
      executeAssistantTool,
      extractAndSaveUserMemory,
      generateConversationSummary,
    } = await import('./assistant/tools');

    const effectiveConvId = resetConversation || !rawConvId ? `${uid}_${tripId ?? 'general'}_${Date.now()}` : rawConvId;
    const apiKey = GEMINI_API_KEY.value() || process.env.GEMINI_API_KEY || '';

    if (resetConversation && rawConvId) {
      // Summarize archived thread before closing it
      const oldTurns = await getConversationHistory(uid, rawConvId, 8);
      if (oldTurns.length > 0) {
        const archivedSummary = await generateConversationSummary(oldTurns, apiKey);
        await updateConversationSummary(
          uid,
          rawConvId,
          archivedSummary,
          oldTurns[oldTurns.length - 1]?.text?.slice(0, 200) ?? '',
        );
      }
      await archiveConversation(uid, rawConvId);
    }

    const convRef = db.collection('users').doc(uid).collection('conversations').doc(effectiveConvId);
    const convSnap = await convRef.get();
    if (!convSnap.exists) {
      await createConversation(uid, effectiveConvId, tripId);
    }

    // Fetch PRIOR conversation history BEFORE writing the current user turn
    const priorHistory = await getConversationHistory(uid, effectiveConvId, 12);
    const msgCol = convRef.collection('messages');

    // Build rich LIVE context honoring explicit `tripId` (trip + flight + weather + alerts + recovery + Last Mile)
    const context = await buildAssistantContext(uid, effectiveConvId, tripId);
    const systemText = buildSystemPromptFromContext(context);

    const geminiHistory = priorHistory
      .slice(-10)
      .map((h) => ({
        role: h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(h.text) }],
      }));

    const contents: Array<{ role: string; parts: Array<Record<string, any>> }> = [
      ...geminiHistory,
      {
        role: 'user',
        parts: [{ text: message }],
      },
    ];

    let answer: string | null = null;
    let lastStatus = 0;
    const toolSuggestedActions: Array<{ id: string; label: string; icon: string; route: string }> = [];
    const executedTools: Array<{ name: string; label: string; status: 'ok' | 'info' }> = [];

    if (apiKey) {
      const modelsToTry = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
      for (const model of modelsToTry) {
        try {
          let workingContents = [...contents];
          let resolvedText: string | null = null;

          // Allow up to 2 tool-calling rounds before final text answer
          for (let round = 0; round < 3; round++) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 12_000);
            const body: Record<string, any> = {
              system_instruction: { parts: [{ text: systemText }] },
              contents: workingContents,
              generationConfig: { temperature: 0.6, maxOutputTokens: 1024 },
            };
            if (round < 2) {
              body.tools = ASSISTANT_TOOL_DECLARATIONS;
            }

            const resp = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                signal: controller.signal,
              },
            );
            clearTimeout(timer);

            if (!resp.ok) {
              lastStatus = resp.status;
              const errorText = await resp.text();
              logger.warn(`assistantChat: ${model} returned ${resp.status}: ${errorText.substring(0, 200)}`);
              if (resp.status === 401 || resp.status === 403) {
                resolvedText = null;
                break;
              }
              throw new Error(`HTTP_${resp.status}`);
            }

            const json: any = await resp.json();
            const candidateParts: Array<Record<string, any>> = json?.candidates?.[0]?.content?.parts ?? [];
            const fnCallPart = candidateParts.find((p) => p?.functionCall?.name);

            if (fnCallPart?.functionCall?.name && round < 2) {
              const fnName = String(fnCallPart.functionCall.name);
              const fnArgs = (fnCallPart.functionCall.args ?? {}) as Record<string, any>;
              const toolResult = await executeAssistantTool(
                uid,
                fnName,
                fnArgs,
                context,
                toolSuggestedActions,
                executedTools,
              );

              workingContents = [
                ...workingContents,
                { role: 'model', parts: [fnCallPart] },
                {
                  role: 'user',
                  parts: [
                    {
                      functionResponse: {
                        name: fnName,
                        response: { result: toolResult },
                      },
                    },
                  ],
                },
              ];
              continue;
            }

            const extracted = extractGeminiText(json);
            if (extracted) {
              resolvedText = extracted;
              logger.info(`assistantChat: ${model} succeeded (rounds=${round + 1}, tools=${executedTools.length})`);
            }
            break;
          }

          if (resolvedText) {
            answer = resolvedText;
            break;
          }
          if (lastStatus === 401 || lastStatus === 403) break;
        } catch (e: any) {
          logger.warn(`assistantChat: ${model} threw: ${e?.message ?? 'Unknown error'}`);
          continue;
        }
      }
    }

    // Never persist raw error strings into Firestore chat history!
    if (!answer) {
      const degraded =
        lastStatus === 429
          ? 'The AI assistant is temporarily busy due to high demand. Please try again shortly.'
          : 'The AI assistant is temporarily unavailable. Your live trip details remain visible in the Monitoring tab.';
      return {
        answer: degraded,
        conversationId: effectiveConvId,
        degraded: true,
        suggestedActions: [],
        executedTools: [],
      };
    }

    // Single Source of Truth: persist both user and assistant turns ONLY to
    // users/{uid}/conversations/{effectiveConvId}/messages (cuts Firestore writes in half)
    await msgCol.add({
      role: 'user',
      content: message,
      timestamp: FieldValue.serverTimestamp(),
    });

    await msgCol.add({
      role: 'assistant',
      content: answer,
      ...(executedTools.length > 0 ? { executedTools } : {}),
      timestamp: FieldValue.serverTimestamp(),
    });

    await convRef.set(
      {
        lastMessage: answer.slice(0, 200),
        messageCount: FieldValue.increment(2),
        updatedAt: FieldValue.serverTimestamp(),
        ...(tripId ? { tripId } : {}),
      },
      { merge: true },
    );

    // Background LLM summary (every 6 messages) & durable memory extraction (non-blocking)
    const nextMsgCount = Number(convSnap.data()?.messageCount ?? 0) + 2;
    const backgroundTasks: Promise<unknown>[] = [
      extractAndSaveUserMemory(uid, message, answer, apiKey),
    ];
    if (nextMsgCount % 6 === 0) {
      const turnsForSummary = [
        ...priorHistory.slice(-6),
        { role: 'user' as const, text: message },
        { role: 'assistant' as const, text: answer },
      ];
      backgroundTasks.push(
        generateConversationSummary(turnsForSummary, apiKey).then((llmSummary) =>
          updateConversationSummary(uid, effectiveConvId, llmSummary, answer.slice(0, 200)),
        ),
      );
    }
    await Promise.allSettled(backgroundTasks);

    const lowerMsg = message.toLowerCase();
    const suggestedActions: Array<{ id: string; label: string; icon: string; route: string }> = [
      ...toolSuggestedActions,
    ];
    const activeTripId = tripId || context.currentTrip?.id || null;

    const pushUniqueAction = (act: { id: string; label: string; icon: string; route: string }) => {
      if (!suggestedActions.some((existing) => existing.route === act.route || existing.id === act.id)) {
        suggestedActions.push(act);
      }
    };

    if (activeTripId && /(delay|cancel|disrupt|recover|missed|late|reschedule)/.test(lowerMsg)) {
      pushUniqueAction({
        id: 'open-recovery',
        label: 'Open Recovery Plan',
        icon: 'shield-alert-outline',
        route: `/operator/recovery-trip/${activeTripId}`,
      });
    }
    if (activeTripId && /(pickup|driver|taxi|ride|airport|hotel|transfer|last mile)/.test(lowerMsg)) {
      pushUniqueAction({
        id: 'open-last-mile',
        label: 'Coordinate Pickup',
        icon: 'car-outline',
        route: `/last-mile/${activeTripId}`,
      });
    }
    if (/(operator|tour|safari|guide|book|quote)/.test(lowerMsg)) {
      pushUniqueAction({
        id: 'find-operator',
        label: 'Match Verified Operator',
        icon: 'account-search-outline',
        route: activeTripId
          ? `/operator/describe-trip?tripId=${encodeURIComponent(activeTripId)}`
          : '/operator/describe-trip',
      });
    }
    if (/(explore|visit|eat|do|nearby|weather|place|attraction)/.test(lowerMsg)) {
      pushUniqueAction({
        id: 'open-explore',
        label: 'Explore Nearby',
        icon: 'compass-outline',
        route: '/explore/nearby',
      });
    }
    if (activeTripId && suggestedActions.length === 0) {
      pushUniqueAction({
        id: 'trip-hub',
        label: 'View Live Trip',
        icon: 'airplane',
        route: `/trips/${activeTripId}`,
      });
      pushUniqueAction({
        id: 'last-mile',
        label: 'Airport Pickup',
        icon: 'car-outline',
        route: `/last-mile/${activeTripId}`,
      });
    }

    return {
      answer,
      conversationId: effectiveConvId,
      degraded: false,
      suggestedActions: suggestedActions.slice(0, 3),
      executedTools,
    };
  },
);

/* ─── Proactive Trip-Stage Briefing Callable ─────────────────────────────── */

export const getProactiveTripBriefing = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  const requestedTripId = (req.data as any)?.tripId ? String((req.data as any).tripId) : null;
  const { buildAssistantContext } = await import('./assistant/context');
  const context = await buildAssistantContext(uid, null, requestedTripId);

  if (!context.currentTrip) {
    return { briefing: null };
  }

  const trip = context.currentTrip;
  const live = context.liveIntelligence;
  const now = Date.now();
  const depMs = trip.startedAt ? new Date(trip.startedAt).getTime() : NaN;
  const arrMs = trip.endedAt ? new Date(trip.endedAt).getTime() : NaN;
  const hoursToDep = Number.isFinite(depMs) ? (depMs - now) / (1000 * 60 * 60) : null;
  const hoursSinceArr = Number.isFinite(arrMs) ? (now - arrMs) / (1000 * 60 * 60) : null;

  const isDisrupted =
    Boolean(live?.recovery) ||
    (live?.flight?.delayMinutes ?? 0) >= 30 ||
    ['canceled', 'cancelled', 'delayed', 'diverted'].includes(String(live?.flight?.normalizedStatus ?? '').toLowerCase());

  let stage: 'disrupted' | 't_minus_3h' | 't_minus_24h' | 'arrived' | 'upcoming' = 'upcoming';
  let badge = 'TRIP BRIEFING';
  let headline = `${trip.origin} to ${trip.destination}`;
  let summary = '';
  let prompt = `Give me a live briefing for my trip to ${trip.destination}.`;
  const actions: Array<{ id: string; label: string; icon: string; route: string }> = [];

  if (isDisrupted) {
    stage = 'disrupted';
    badge = 'DISRUPTION BRIEFING';
    const delayTxt = live?.flight?.delayMinutes ? `${live.flight.delayMinutes} min delay` : live?.flight?.normalizedStatus ?? 'disruption';
    headline = `Flight ${trip.flightNumber ?? ''} · ${delayTxt}`.trim();
    summary =
      live?.recovery?.summary ||
      'Live monitoring detected a schedule change. Review recovery options and keep your pickup synced.';
    prompt = `My flight ${trip.flightNumber ?? ''} to ${trip.destination} has a disruption (${delayTxt}). What are my recovery options and pickup status?`;
    actions.push(
      { id: 'brief-recovery', label: 'Recovery Plan', icon: 'shield-alert-outline', route: `/operator/recovery-trip/${trip.id}` },
      { id: 'brief-pickup', label: 'Sync Pickup', icon: 'car-outline', route: `/last-mile/${trip.id}` },
    );
  } else if (hoursSinceArr !== null && hoursSinceArr >= 0 && hoursSinceArr <= 12) {
    stage = 'arrived';
    badge = 'ARRIVAL BRIEFING';
    headline = `Welcome to ${trip.destination}`;
    summary = live?.lastMile?.assignmentStatus
      ? `Pickup ${live.lastMile.assignmentStatus}${live.lastMile.driverName ? ` with ${live.lastMile.driverName}` : ''}.`
      : `You've arrived in ${trip.destination}. Need airport pickup or nearby recommendations?`;
    prompt = `I just arrived in ${trip.destination}. Confirm my pickup status and suggest top nearby spots.`;
    actions.push(
      { id: 'brief-pickup', label: 'Airport Pickup', icon: 'car-outline', route: `/last-mile/${trip.id}` },
      { id: 'brief-explore', label: 'Explore Nearby', icon: 'compass-outline', route: '/explore/nearby' },
    );
  } else if (hoursToDep !== null && hoursToDep > 0 && hoursToDep <= 4) {
    stage = 't_minus_3h';
    badge = 'T-3H DEPARTURE';
    headline = `${trip.flightNumber ?? 'Flight'} departs in ${Math.max(1, Math.round(hoursToDep))}h`;
    summary = [
      live?.flight?.gate ? `Gate ${live.flight.gate}` : null,
      live?.flight?.terminal ? `Terminal ${live.flight.terminal}` : null,
      live?.weather?.tempC != null ? `${Math.round(live.weather.tempC)}°C in ${trip.destination}` : null,
    ]
      .filter(Boolean)
      .join(' · ') || 'Check your gate, terminal, and airport transfer timing.';
    prompt = `My flight ${trip.flightNumber ?? ''} leaves soon. Summarize my gate, terminal, weather at ${trip.destination}, and transfer readiness.`;
    actions.push(
      { id: 'brief-trip', label: 'Live Trip', icon: 'airplane', route: `/trips/${trip.id}` },
      { id: 'brief-pickup', label: 'Coordinate Pickup', icon: 'car-outline', route: `/last-mile/${trip.id}` },
    );
  } else if (hoursToDep !== null && hoursToDep > 4 && hoursToDep <= 30) {
    stage = 't_minus_24h';
    badge = 'T-24H CHECKLIST';
    headline = `Tomorrow: ${trip.origin} → ${trip.destination}`;
    summary = live?.weather?.tempC != null
      ? `${Math.round(live.weather.tempC)}°C (${live.weather.description ?? 'clear'}) in ${trip.destination}. Ready for check-in & packing?`
      : 'Check-in window is opening. Review packing, weather, and arrival pickup.';
    prompt = `I fly to ${trip.destination} within 24 hours. Give me a concise check-in, weather, packing, and arrival pickup checklist.`;
    actions.push(
      { id: 'brief-trip', label: 'Trip Details', icon: 'airplane', route: `/trips/${trip.id}` },
      { id: 'brief-op', label: 'Match Operator', icon: 'account-search-outline', route: `/operator/describe-trip?tripId=${encodeURIComponent(trip.id)}` },
    );
  } else {
    stage = 'upcoming';
    badge = 'LIVE TRIP READY';
    headline = `${trip.title || `${trip.origin} → ${trip.destination}`}`;
    const alertCount = live?.alerts?.length ?? 0;
    summary = alertCount > 0
      ? `${alertCount} active alert${alertCount > 1 ? 's' : ''} monitored for your trip.`
      : live?.weather?.tempC != null
        ? `${trip.destination}: ${Math.round(live.weather.tempC)}°C, ${live.weather.description ?? 'monitored'}.`
        : 'Flight, weather, and operator coordination are active.';
    prompt = `Give me a quick live status briefing for my trip to ${trip.destination}.`;
    actions.push(
      { id: 'brief-trip', label: 'View Trip', icon: 'airplane', route: `/trips/${trip.id}` },
    );
  }

  return {
    briefing: {
      tripId: trip.id,
      stage,
      badge,
      headline,
      summary,
      prompt,
      actions,
    },
  };
});

/* ─── Email Sync callable ─────────────────────────────────────────────────── */

export const syncFromEmail = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  const { subject, body, source, emailId } = req.data as {
    subject: string;
    body: string;
    source: 'gmail' | 'outlook';
    emailId?: string;
  };

  if (!subject || !body) {
    throw new HttpsError('invalid-argument', 'subject and body are required.');
  }

  const { parseEmailContent, saveParsedTrip } = await import('./emailSync');
  const parsed = parseEmailContent(subject, body, source, emailId);

  if (!parsed) {
    return { ok: false, reason: 'Could not parse travel data from this email.' };
  }

  const tripId = await saveParsedTrip(uid, parsed);

  logger.info(`syncFromEmail: created trip ${tripId} for user ${uid} from ${source}`);

  return {
    ok: true,
    tripId,
    trip: {
      title: parsed.title,
      from: parsed.from,
      to: parsed.to,
      departureTime: parsed.departureTime,
      arrivalTime: parsed.arrivalTime,
      airline: parsed.airline,
      flightNumber: parsed.flightNumber,
    },
  };
});

export { syncOperatorMetricsOnTravelRequest } from './operatorMetrics';
export {
  generateTravelWrapped,
  generateOperatorWrapped,
  createWrappedShareLink,
  getPublicWrappedShare,
} from './travelWrapped';

/* ─── Booking Import callable ─────────────────────────────────────────────── */

export const importFromBooking = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  const { subject, body, fromEmail } = req.data as {
    subject: string;
    body: string;
    fromEmail?: string;
  };

  if (!subject || !body) {
    throw new HttpsError('invalid-argument', 'subject and body are required.');
  }

  const { parseBookingConfirmation, saveBookingImport } = await import('./bookingImport');
  const parsed = parseBookingConfirmation(subject, body, fromEmail);

  if (!parsed) {
    return { ok: false, reason: 'Could not parse booking data. Unsupported provider or missing travel details.' };
  }

  const tripId = await saveBookingImport(uid, parsed);

  logger.info(`importFromBooking: created trip ${tripId} for user ${uid} from ${parsed.provider}`);

  return {
    ok: true,
    tripId,
    trip: {
      title: parsed.title,
      from: parsed.from,
      to: parsed.to,
      departureTime: parsed.departureTime,
      arrivalTime: parsed.arrivalTime,
      airline: parsed.airline,
      flightNumber: parsed.flightNumber,
      provider: parsed.provider,
      hotelName: parsed.hotelName,
      totalPrice: parsed.totalPrice,
    },
  };
});
