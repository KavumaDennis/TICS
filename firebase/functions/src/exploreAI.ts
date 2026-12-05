/**
 * Stateless Explore AI Discovery Callable (`exploreDiscoverAI`).
 *
 * Separates structured Explore discovery/ranking prompts from conversational
 * `assistantChat` so Explore never pollutes user chat history, removes direct
 * client Gemini keys (`EXPO_PUBLIC_GEMINI_API_KEY`) & deprecated `gemini-pro`,
 * and applies per-user rate limiting and graceful model fallback.
 */

import * as admin from 'firebase-admin';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import {
  GEMINI_API_KEY,
  OPENWEATHER_API_KEY,
  PEXELS_API_KEY,
  TICKETMASTER_API_KEY,
} from './secrets';
import { fetchOpenMeteoWeather } from './domain/weatherProviders';

if (!admin.apps.length) {
  admin.initializeApp();
}

// Lightweight per-instance sliding-window rate limit (15 calls / minute / uid)
const rateWindows = new Map<string, number[]>();
const RATE_LIMIT_MAX = 15;
const RATE_LIMIT_WINDOW_MS = 60_000;

function checkRateLimit(uid: string): boolean {
  const now = Date.now();
  const timestamps = (rateWindows.get(uid) ?? []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (timestamps.length >= RATE_LIMIT_MAX) {
    rateWindows.set(uid, timestamps);
    return false;
  }
  timestamps.push(now);
  rateWindows.set(uid, timestamps);
  return true;
}

export const exploreDiscoverAI = onCall(
  { secrets: [GEMINI_API_KEY] },
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

    if (!checkRateLimit(uid)) {
      throw new HttpsError('resource-exhausted', 'Too many AI discovery requests. Please wait a moment.');
    }

    const data = (req.data ?? {}) as {
      systemPrompt?: string;
      userPrompt?: string;
      maxOutputTokens?: number;
      temperature?: number;
      responseSchema?: Record<string, unknown>;
    };

    const userPrompt = String(data.userPrompt ?? '').trim();
    const systemPrompt = String(data.systemPrompt ?? '').trim();
    const responseSchema =
      data.responseSchema && typeof data.responseSchema === 'object' && !Array.isArray(data.responseSchema)
        ? data.responseSchema
        : undefined;

    if (!userPrompt) {
      throw new HttpsError('invalid-argument', 'userPrompt is required.');
    }
    if (userPrompt.length > 16_000 || systemPrompt.length > 8_000) {
      throw new HttpsError('invalid-argument', 'Prompt exceeds maximum allowed length.');
    }

    const apiKey = GEMINI_API_KEY.value() || process.env.GEMINI_API_KEY || '';
    if (!apiKey) {
      throw new HttpsError('unavailable', 'AI discovery service is currently unavailable.');
    }

    const maxOutputTokens = Math.min(Math.max(Number(data.maxOutputTokens) || 1200, 128), 2048);
    const temperature = Math.min(Math.max(Number(data.temperature) || 0.4, 0), 1);

    const models = ['gemini-2.5-flash-lite', 'gemini-2.5-flash'];
    let lastStatus = 0;

    for (const model of models) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12_000);
        const generationConfig: Record<string, any> = {
          temperature,
          maxOutputTokens,
          responseMimeType: 'application/json',
        };
        if (responseSchema) {
          generationConfig.responseSchema = responseSchema;
        }
        const body: Record<string, any> = {
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig,
        };
        if (systemPrompt) {
          body.system_instruction = { parts: [{ text: systemPrompt }] };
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

        if (resp.ok) {
          const json: any = await resp.json();
          const text = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
          if (text) {
            return { text, model };
          }
        } else {
          lastStatus = resp.status;
          logger.warn(`[exploreDiscoverAI] ${model} returned ${resp.status}`);
          if (resp.status === 401 || resp.status === 403) break;
          // On 429, 404, 5xx -> fall through to next model
          continue;
        }
      } catch (err) {
        logger.warn(`[exploreDiscoverAI] ${model} failed:`, err);
        continue;
      }
    }

    if (lastStatus === 429) {
      throw new HttpsError('resource-exhausted', 'AI quota temporarily exceeded. Falling back to local ranking.');
    }
    throw new HttpsError('unavailable', 'AI discovery could not complete right now.');
  },
);

/* ─── Cached Backend Weather Proxy for AI Discovery ────────────────────────── */

interface WeatherCacheEntry {
  data: {
    location?: string;
    tempC?: number;
    condition?: string;
    weatherMain?: string;
    icon?: string;
    humidity?: number;
    windKph?: number;
  };
  fetchedAt: number;
}

const discoveryWeatherCache = new Map<string, WeatherCacheEntry>();
const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

export const getDiscoveryWeather = onCall(
  { secrets: [OPENWEATHER_API_KEY] },
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

    const rawLat = (req.data as any)?.lat;
    const rawLng = (req.data as any)?.lng;
    const city = typeof (req.data as any)?.city === 'string' ? (req.data as any).city.trim() : '';
    const hasCoords = rawLat !== undefined && rawLng !== undefined && Number.isFinite(Number(rawLat)) && Number.isFinite(Number(rawLng));

    if (!hasCoords && !city) {
      throw new HttpsError('invalid-argument', 'Valid lat/lng or city is required.');
    }

    const lat = hasCoords ? Number(rawLat) : 0;
    const lng = hasCoords ? Number(rawLng) : 0;
    const bucketKey = hasCoords ? `${lat.toFixed(1)},${lng.toFixed(1)}` : `city:${city.toLowerCase()}`;
    const cached = discoveryWeatherCache.get(bucketKey);
    if (cached && Date.now() - cached.fetchedAt < WEATHER_CACHE_TTL_MS) {
      return { weather: cached.data, cached: true };
    }

    const apiKey = OPENWEATHER_API_KEY.value() || process.env.OPENWEATHER_API_KEY || '';

    if (apiKey) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4_500);
        const queryUrl = hasCoords
          ? `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lng}&units=metric&appid=${apiKey}`
          : `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&units=metric&appid=${apiKey}`;
        const resp = await fetch(queryUrl, { signal: controller.signal });
        clearTimeout(timer);
        if (resp.ok) {
          const json: any = await resp.json();
          const iconCode = json?.weather?.[0]?.icon ? String(json.weather[0].icon) : '';
          const weather = {
            location: json?.name ? String(json.name) : city || undefined,
            tempC: typeof json?.main?.temp === 'number' ? json.main.temp : undefined,
            condition: json?.weather?.[0]?.description ? String(json.weather[0].description) : undefined,
            weatherMain: json?.weather?.[0]?.main ? String(json.weather[0].main).toLowerCase() : undefined,
            icon: iconCode ? `https://openweathermap.org/img/wn/${iconCode}@2x.png` : undefined,
            humidity: typeof json?.main?.humidity === 'number' ? json.main.humidity : undefined,
            windKph: typeof json?.wind?.speed === 'number' ? Math.round(json.wind.speed * 3.6) : undefined,
          };
          discoveryWeatherCache.set(bucketKey, { data: weather, fetchedAt: Date.now() });
          return { weather, cached: false, provider: 'openweather' };
        }
      } catch (err) {
        logger.warn('[getDiscoveryWeather] OpenWeather fetch failed, trying Open-Meteo:', err);
      }
    }

    // Free, zero-key Open-Meteo fallback when coordinates are provided
    if (hasCoords) {
      const om = await fetchOpenMeteoWeather(lat, lng);
      if (om) {
        const weather = {
          location: city || undefined,
          tempC: om.tempC ?? undefined,
          condition: om.description,
          weatherMain: om.weatherMain.toLowerCase(),
          icon: om.icon,
          humidity: om.humidity ?? undefined,
          windKph: om.windKph ?? undefined,
        };
        discoveryWeatherCache.set(bucketKey, { data: weather, fetchedAt: Date.now() });
        return { weather, cached: false, provider: 'open-meteo' };
      }
    }

    return { weather: null, cached: false };
  },
);

/* ─── Cached Backend Pexels Image Proxy (No Client API Key Needed) ─────────── */

const pexelsCache = new Map<string, { urls: string[]; fetchedAt: number }>();
const PEXELS_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export const searchPexelsImages = onCall(
  { secrets: [PEXELS_API_KEY] },
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

    const queryText = String((req.data as any)?.query ?? '').trim();
    const perPage = Math.min(Math.max(Number((req.data as any)?.perPage) || 5, 1), 15);
    const orientation = String((req.data as any)?.orientation ?? 'landscape');

    if (!queryText) {
      throw new HttpsError('invalid-argument', 'query is required.');
    }

    const cacheKey = `${queryText.toLowerCase()}:${perPage}:${orientation}`;
    const cached = pexelsCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < PEXELS_CACHE_TTL_MS) {
      return { urls: cached.urls, cached: true };
    }

    const apiKey = PEXELS_API_KEY.value() || process.env.PEXELS_API_KEY || '';
    if (!apiKey) {
      return { urls: [], cached: false };
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(queryText)}&per_page=${perPage}&orientation=${encodeURIComponent(orientation)}`;
      const resp = await fetch(url, {
        headers: { Authorization: apiKey },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) return { urls: [], cached: false };

      const json: any = await resp.json();
      const photos: any[] = Array.isArray(json?.photos) ? json.photos : [];
      const urls = photos
        .map((p) => p?.src?.landscape || p?.src?.large || p?.src?.medium || '')
        .filter(Boolean);

      pexelsCache.set(cacheKey, { urls, fetchedAt: Date.now() });
      return { urls, cached: false };
    } catch (err) {
      logger.warn('[searchPexelsImages] Pexels fetch failed:', err);
      return { urls: [], cached: false };
    }
  },
);

/* ─── Unified Events Proxy: Curated Firestore Events + Ticketmaster v2 ─────── */

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const eventsProxyCache = new Map<string, { events: any[]; fetchedAt: number }>();
const EVENTS_CACHE_TTL_MS = 15 * 60 * 1000;

export const discoverEventsProxy = onCall(
  { secrets: [TICKETMASTER_API_KEY] },
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

    const rawLat = (req.data as any)?.lat;
    const rawLng = (req.data as any)?.lng;
    const radiusKm = Math.min(Math.max(Number((req.data as any)?.radiusKm) || 100, 10), 500);
    const hasCoords = rawLat !== undefined && rawLng !== undefined && Number.isFinite(Number(rawLat)) && Number.isFinite(Number(rawLng));
    const lat = hasCoords ? Number(rawLat) : 0;
    const lng = hasCoords ? Number(rawLng) : 0;

    const cacheKey = hasCoords ? `${lat.toFixed(1)},${lng.toFixed(1)}:${radiusKm}` : 'global';
    const cached = eventsProxyCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < EVENTS_CACHE_TTL_MS) {
      return { events: cached.events, cached: true };
    }

    const db = admin.firestore();
    const nowIso = new Date().toISOString();
    const merged: any[] = [];
    const seen = new Set<string>();

    // 1. Curated regional/local events from Firestore `events` collection (East Africa & global)
    try {
      const snap = await db.collection('events').limit(40).get();
      for (const docSnap of snap.docs) {
        const ev: any = docSnap.data();
        const startIso =
          typeof ev?.startDate === 'string'
            ? ev.startDate
            : ev?.startDate?.toDate?.()?.toISOString?.() ?? null;
        if (startIso && startIso < nowIso) continue; // skip expired events

        const evLat = Number(ev?.coordinates?.lat ?? ev?.lat);
        const evLng = Number(ev?.coordinates?.lng ?? ev?.lng);
        const hasEvCoords = Number.isFinite(evLat) && Number.isFinite(evLng);
        if (hasCoords && hasEvCoords && haversineKm(lat, lng, evLat, evLng) > radiusKm * 2) {
          continue;
        }

        const title = String(ev?.title ?? ev?.name ?? '').trim();
        if (!title) continue;
        seen.add(title.toLowerCase());
        merged.push({
          id: `fs_${docSnap.id}`,
          title,
          description: String(ev?.description ?? ''),
          shortDescription: String(ev?.shortDescription ?? ev?.description ?? '').slice(0, 140),
          category: String(ev?.category ?? 'Culture'),
          startDate: startIso ?? nowIso,
          endDate: typeof ev?.endDate === 'string' ? ev.endDate : ev?.endDate?.toDate?.()?.toISOString?.() ?? undefined,
          coordinates: hasEvCoords ? { lat: evLat, lng: evLng } : undefined,
          venue: ev?.venue ?? { name: String(ev?.venueName ?? ev?.city ?? 'Local Venue'), city: String(ev?.city ?? ''), country: String(ev?.country ?? '') },
          imageUrl: ev?.imageUrl ?? ev?.images?.[0]?.url ?? undefined,
          ticketUrl: ev?.ticketUrl ?? ev?.url ?? undefined,
          source: 'firestore',
        });
      }
    } catch (err) {
      logger.warn('[discoverEventsProxy] Firestore events read failed:', err);
    }

    // 2. Ticketmaster Discovery v2 (via Secret Manager TICKETMASTER_API_KEY)
    const tmKey = TICKETMASTER_API_KEY.value() || process.env.TICKETMASTER_API_KEY || '';
    if (tmKey) {
      try {
        const params = new URLSearchParams({
          apikey: tmKey,
          size: '20',
          sort: 'date,asc',
        });
        if (hasCoords) {
          params.set('latlong', `${lat.toFixed(4)},${lng.toFixed(4)}`);
          params.set('radius', String(Math.round(radiusKm * 0.621371))); // miles
          params.set('unit', 'miles');
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5_500);
        const resp = await fetch(`https://app.ticketmaster.com/discovery/v2/events.json?${params.toString()}`, {
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (resp.ok) {
          const json: any = await resp.json();
          const tmEvents: any[] = json?._embedded?.events ?? [];
          for (const ev of tmEvents) {
            const title = String(ev?.name ?? '').trim();
            if (!title || seen.has(title.toLowerCase())) continue;
            seen.add(title.toLowerCase());
            const venue = ev?._embedded?.venues?.[0];
            const vLat = Number(venue?.location?.latitude);
            const vLng = Number(venue?.location?.longitude);
            const img = Array.isArray(ev?.images)
              ? ev.images.find((i: any) => i.width >= 600)?.url ?? ev.images[0]?.url
              : undefined;
            merged.push({
              id: `tm_${ev.id}`,
              title,
              description: String(ev?.info ?? ev?.pleaseNote ?? ''),
              shortDescription: String(ev?.info ?? venue?.name ?? '').slice(0, 140),
              category: String(ev?.classifications?.[0]?.segment?.name ?? 'Event'),
              startDate: ev?.dates?.start?.dateTime ?? ev?.dates?.start?.localDate ?? nowIso,
              endDate: ev?.dates?.end?.dateTime ?? undefined,
              coordinates: Number.isFinite(vLat) && Number.isFinite(vLng) ? { lat: vLat, lng: vLng } : undefined,
              venue: venue
                ? {
                    name: String(venue.name ?? ''),
                    address: String(venue.address?.line1 ?? ''),
                    city: String(venue.city?.name ?? ''),
                    country: String(venue.country?.name ?? ''),
                  }
                : undefined,
              imageUrl: img,
              ticketUrl: ev?.url ?? undefined,
              source: 'ticketmaster',
            });
          }
        }
      } catch (err) {
        logger.warn('[discoverEventsProxy] Ticketmaster fetch failed:', err);
      }
    }

    eventsProxyCache.set(cacheKey, { events: merged, fetchedAt: Date.now() });
    return { events: merged, cached: false };
  },
);
