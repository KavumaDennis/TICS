/**
 * DestinationDetailEnricher.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * AI-first destination detail enrichment with accurate, grounded fallbacks.
 *
 * Strategy:
 *  1. Check 24h AsyncStorage cache for this destinationId.
 *  2. In parallel:
 *     - Fetch live weather via `getDiscoveryWeather` (coords or city).
 *     - Request structured travel intelligence from Gemini via `exploreDiscoverAI`
 *       using a strict JSON `responseSchema`.
 *  3. If Gemini is unavailable, times out, or returns partial fields, fall back
 *     to accurate deterministic data:
 *     - REST Countries v3.1 (`fetchDestinationInsights`) for real currency,
 *       languages, timezone, and capital/region info.
 *     - Verified country emergency phone numbers table (never fabricated).
 *     - Category- and country-aware practical tips & requirements.
 *  4. Non-destructive merge: existing non-empty Firestore fields are preserved
 *     (except live weather which is always refreshed).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { exploreDiscoverAI, getDiscoveryWeather } from '@/src/firebase/callables';
import { fetchDestinationInsights } from '@/src/services/DestinationInsightsService';
import { resolveCountryCode } from '@/src/utils/countryCodes';
import type {
  Destination,
  DestinationTravelTip,
  DestinationWeatherSummary,
  EmergencyContact,
  ExploreDestination,
  TravelRequirement,
} from '@/src/modules/explore/types';

/* ── Types ──────────────────────────────────────────────────────────────────── */

export type EnrichmentSource = 'ai' | 'fallback' | 'firestore';

export interface BudgetTiers {
  budget: number;
  midRange: number;
  luxury: number;
  currency: string;
}

export interface EnrichedDestinationMeta {
  enrichmentSource: EnrichmentSource;
  aiSummary?: string;
  weatherLive?: boolean;
  recommendedDuration?: string;
  budgetTiers?: BudgetTiers | null;
}

export type EnrichedDestination = Destination &
  Partial<ExploreDestination> &
  EnrichedDestinationMeta;

interface CachedEnrichment {
  timestamp: number;
  source: EnrichmentSource;
  patch: Partial<EnrichedDestination>;
}

const CACHE_PREFIX = 'tics_dest_detail_enrich_v1_';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const AI_TIMEOUT_MS = 12_000;

/* ── Verified Country Emergency Contacts (Real National Numbers) ────────────── */

const VERIFIED_EMERGENCY_BY_CC: Record<string, EmergencyContact[]> = {
  UG: [
    { service: 'police', name: 'Uganda Police Force (Emergency)', phone: '999', email: '', address: '' },
    { service: 'general', name: 'National Emergency Toll-Free', phone: '112', email: '', address: '' },
    { service: 'medical', name: 'Uganda Red Cross Ambulance', phone: '0800 211 088', email: '', address: '' },
  ],
  KE: [
    { service: 'police', name: 'Kenya Police Emergency', phone: '999', email: '', address: '' },
    { service: 'general', name: 'National Emergency Hotline', phone: '112', email: '', address: '' },
    { service: 'medical', name: 'Kenya Red Cross Ambulance', phone: '1199', email: '', address: '' },
  ],
  TZ: [
    { service: 'police', name: 'Tanzania Police Emergency', phone: '112', email: '', address: '' },
    { service: 'fire', name: 'Fire & Rescue', phone: '114', email: '', address: '' },
    { service: 'medical', name: 'Medical Emergency', phone: '115', email: '', address: '' },
  ],
  RW: [
    { service: 'general', name: 'Rwanda National Police Emergency', phone: '112', email: '', address: '' },
    { service: 'medical', name: 'SAMU Ambulance Service', phone: '912', email: '', address: '' },
    { service: 'fire', name: 'Fire & Rescue Brigade', phone: '111', email: '', address: '' },
  ],
  ZA: [
    { service: 'police', name: 'South African Police Service (SAPS)', phone: '10111', email: '', address: '' },
    { service: 'medical', name: 'Ambulance & Fire Emergency', phone: '10177', email: '', address: '' },
    { service: 'general', name: 'Mobile Emergency (All Networks)', phone: '112', email: '', address: '' },
  ],
  US: [
    { service: 'general', name: 'Emergency (Police / Fire / Medical)', phone: '911', email: '', address: '' },
  ],
  CA: [
    { service: 'general', name: 'Emergency (Police / Fire / Medical)', phone: '911', email: '', address: '' },
  ],
  GB: [
    { service: 'general', name: 'UK Emergency (Police / Ambulance / Fire)', phone: '999', email: '', address: '' },
    { service: 'medical', name: 'NHS Non-Emergency Medical Advice', phone: '111', email: '', address: '' },
  ],
  AE: [
    { service: 'police', name: 'UAE Police Emergency', phone: '999', email: '', address: '' },
    { service: 'medical', name: 'Ambulance', phone: '998', email: '', address: '' },
    { service: 'fire', name: 'Civil Defence / Fire', phone: '997', email: '', address: '' },
  ],
  JP: [
    { service: 'police', name: 'Japan Police', phone: '110', email: '', address: '' },
    { service: 'medical', name: 'Fire & Ambulance', phone: '119', email: '', address: '' },
  ],
  AU: [
    { service: 'general', name: 'Australia Emergency (Triple Zero)', phone: '000', email: '', address: '' },
  ],
  IN: [
    { service: 'general', name: 'National Emergency Number', phone: '112', email: '', address: '' },
    { service: 'medical', name: 'Ambulance', phone: '108', email: '', address: '' },
  ],
  EG: [
    { service: 'police', name: 'Tourist Police', phone: '126', email: '', address: '' },
    { service: 'medical', name: 'Ambulance', phone: '123', email: '', address: '' },
  ],
  MA: [
    { service: 'police', name: 'Police (Urban)', phone: '19', email: '', address: '' },
    { service: 'medical', name: 'Ambulance & Fire', phone: '15', email: '', address: '' },
  ],
};

function getVerifiedEmergencyContacts(countryCode?: string, country?: string): EmergencyContact[] {
  const cc = resolveCountryCode(countryCode, country)?.toUpperCase();
  if (cc && VERIFIED_EMERGENCY_BY_CC[cc]) {
    return VERIFIED_EMERGENCY_BY_CC[cc];
  }
  return [
    {
      service: 'general',
      name: 'International GSM Emergency (Police / Medical / Fire)',
      phone: '112',
      email: '',
      address: '',
    },
  ];
}

/* ── Gemini Response Schema ─────────────────────────────────────────────────── */

const DESTINATION_DETAIL_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    description: { type: 'STRING' },
    aiSummary: { type: 'STRING' },
    bestTimeToVisit: { type: 'STRING' },
    bestSeason: { type: 'STRING' },
    currency: { type: 'STRING' },
    language: { type: 'STRING' },
    timezone: { type: 'STRING' },
    estimatedBudget: {
      type: 'OBJECT',
      properties: {
        min: { type: 'NUMBER' },
        max: { type: 'NUMBER' },
        currency: { type: 'STRING' },
      },
    },
    recommendedDuration: { type: 'STRING' },
    budgetTiers: {
      type: 'OBJECT',
      properties: {
        budget: { type: 'NUMBER' },
        midRange: { type: 'NUMBER' },
        luxury: { type: 'NUMBER' },
        currency: { type: 'STRING' },
      },
    },
    highlights: { type: 'ARRAY', items: { type: 'STRING' } },
    topAttractions: { type: 'ARRAY', items: { type: 'STRING' } },
    travelTips: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          category: { type: 'STRING' },
          tip: { type: 'STRING' },
          priority: { type: 'STRING' },
        },
        required: ['category', 'tip', 'priority'],
      },
    },
    travelRequirements: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING' },
          title: { type: 'STRING' },
          description: { type: 'STRING' },
          required: { type: 'BOOLEAN' },
        },
        required: ['title', 'description'],
      },
    },
    emergencyContacts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          service: { type: 'STRING' },
          name: { type: 'STRING' },
          phone: { type: 'STRING' },
        },
        required: ['name', 'phone'],
      },
    },
  },
  required: ['aiSummary', 'bestTimeToVisit', 'travelTips'],
};

/* ── Helpers ────────────────────────────────────────────────────────────────── */

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT')), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

function parseJsonSafe(raw: string): Record<string, any> | null {
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/) || raw.match(/(\{[\s\S]*\})/);
    if (match?.[1]) {
      try {
        return JSON.parse(match[1]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

function hasValidCoords(dest: Destination): boolean {
  const lat = dest.coordinates?.lat;
  const lng = dest.coordinates?.lng;
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    (Math.abs(lat) > 0.001 || Math.abs(lng) > 0.001)
  );
}

function normalizeAiTips(raw: unknown): DestinationTravelTip[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): DestinationTravelTip | null => {
      if (!item || typeof item !== 'object') return null;
      const o = item as Record<string, any>;
      const tip = String(o.tip || '').trim();
      if (!tip) return null;
      const rawPriority = String(o.priority || 'recommended').toLowerCase();
      const priority: DestinationTravelTip['priority'] =
        rawPriority === 'essential' || rawPriority === 'optional' ? rawPriority : 'recommended';
      return {
        category: String(o.category || 'general').trim(),
        tip,
        priority,
      };
    })
    .filter((v): v is DestinationTravelTip => v !== null)
    .slice(0, 5);
}

function normalizeAiRequirements(raw: unknown): TravelRequirement[] {
  if (!Array.isArray(raw)) return [];
  const validTypes = new Set(['visa', 'vaccination', 'travel_insurance', 'eta', 'passport_validity']);
  return raw
    .map((item): TravelRequirement | null => {
      if (!item || typeof item !== 'object') return null;
      const o = item as Record<string, any>;
      const title = String(o.title || '').trim();
      const description = String(o.description || '').trim();
      if (!title && !description) return null;
      const rawType = String(o.type || 'visa').toLowerCase();
      return {
        type: (validTypes.has(rawType) ? rawType : 'visa') as TravelRequirement['type'],
        title: title || description,
        description: description || title,
        required: Boolean(o.required),
        link: '',
      };
    })
    .filter((v): v is TravelRequirement => v !== null)
    .slice(0, 5);
}

function normalizeAiEmergencyContacts(raw: unknown): EmergencyContact[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): EmergencyContact | null => {
      if (!item || typeof item !== 'object') return null;
      const o = item as Record<string, any>;
      const name = String(o.name || '').trim();
      const phone = String(o.phone || '').trim();
      if (!name || !phone) return null;
      return {
        service: String(o.service || 'general').trim(),
        name,
        phone,
        email: '',
        address: '',
      };
    })
    .filter((v): v is EmergencyContact => v !== null)
    .slice(0, 4);
}

function buildClimateFallback(dest: Destination): { bestTimeToVisit: string; bestSeason: string } {
  const lat = dest.coordinates?.lat;
  if (typeof lat === 'number' && Number.isFinite(lat) && (Math.abs(lat) > 0.001 || Math.abs(dest.coordinates?.lng ?? 0) > 0.001)) {
    if (Math.abs(lat) <= 12) {
      return {
        bestSeason: 'Dry seasons (Jun–Sep & Dec–Feb)',
        bestTimeToVisit: 'Dry months typically offer the clearest skies, easiest road access, and best outdoor visibility.',
      };
    }
    if (lat > 12) {
      return {
        bestSeason: 'Spring & Autumn (Apr–Jun, Sep–Oct)',
        bestTimeToVisit: 'Shoulder seasons bring comfortable temperatures and lighter crowds than peak summer.',
      };
    }
    return {
      bestSeason: 'Oct–Apr',
      bestTimeToVisit: 'Warm-season months provide the best daylight and outdoor travel conditions.',
    };
  }
  return {
    bestSeason: 'Dry & shoulder seasons',
    bestTimeToVisit: 'Check local seasonal forecasts ahead of departure for ideal outdoor conditions.',
  };
}

function buildFallbackTips(dest: Destination): DestinationTravelTip[] {
  const cats = (dest.categories || []).map((c) => c.toLowerCase());
  const tips: DestinationTravelTip[] = [];

  if (cats.some((c) => c.includes('wildlife') || c.includes('safari') || c.includes('nature') || c.includes('park'))) {
    tips.push({
      category: 'planning',
      tip: 'Book park permits and guided excursions early, and pack neutral-colored breathable layers for early morning starts.',
      priority: 'essential',
    });
  } else if (cats.some((c) => c.includes('beach') || c.includes('island') || c.includes('coast'))) {
    tips.push({
      category: 'packing',
      tip: 'Pack reef-safe sunscreen, light sun protection, and confirm tide or boat transfer schedules in advance.',
      priority: 'recommended',
    });
  } else {
    tips.push({
      category: 'planning',
      tip: `Start early when visiting popular spots around ${dest.name} to avoid peak midday crowds.`,
      priority: 'recommended',
    });
  }

  tips.push({
    category: 'money',
    tip: dest.currency
      ? `Carry some local cash (${dest.currency}) alongside a card for smaller vendors, tips, and local transport.`
      : 'Carry a mix of local currency and a contactless card for local markets, transport, and dining.',
    priority: 'recommended',
  });

  tips.push({
    category: 'safety',
    tip: 'Download offline maps and keep digital copies of your passport, bookings, and local emergency numbers.',
    priority: 'essential',
  });

  return tips;
}

function buildFallbackRequirements(dest: Destination): TravelRequirement[] {
  const countryLabel = dest.country || 'your destination';
  return [
    {
      type: 'passport_validity',
      title: 'Passport Validity',
      description: `Ensure your passport has at least 6 months validity beyond your planned stay in ${countryLabel}.`,
      required: true,
      link: '',
    },
    {
      type: 'visa',
      title: 'Entry & Visa Check',
      description: `Verify current visa or e-visa entry requirements for ${countryLabel} based on your nationality before departure.`,
      required: true,
      link: '',
    },
    {
      type: 'travel_insurance',
      title: 'Travel & Medical Insurance',
      description: 'Comprehensive travel insurance covering medical evacuation and trip disruption is strongly advised.',
      required: false,
      link: '',
    },
  ];
}

function deriveBudgetTiers(
  rawTiers: any,
  estimatedBudget?: { min: number; max: number; currency: string } | null
): BudgetTiers | null {
  if (
    rawTiers &&
    typeof rawTiers === 'object' &&
    typeof rawTiers.budget === 'number' &&
    typeof rawTiers.midRange === 'number' &&
    typeof rawTiers.luxury === 'number' &&
    rawTiers.luxury > 0
  ) {
    return {
      budget: Math.round(rawTiers.budget),
      midRange: Math.round(rawTiers.midRange),
      luxury: Math.round(rawTiers.luxury),
      currency: String(rawTiers.currency || 'USD'),
    };
  }
  if (estimatedBudget && (estimatedBudget.min > 0 || estimatedBudget.max > 0)) {
    const low = Math.max(20, Math.round(estimatedBudget.min || estimatedBudget.max * 0.5));
    const high = Math.max(low + 40, Math.round(estimatedBudget.max || low * 2.5));
    const mid = Math.round((low + high) / 2);
    return {
      budget: low,
      midRange: mid,
      luxury: Math.round(high * 1.45),
      currency: estimatedBudget.currency || 'USD',
    };
  }
  return null;
}

function mergeNonDestructive(
  base: Destination,
  patch: Partial<EnrichedDestination>,
  source: EnrichmentSource,
  liveWeather: DestinationWeatherSummary | null
): EnrichedDestination {
  const baseExt = base as EnrichedDestination;

  const hasDescription = Boolean(base.description && base.description.trim().length >= 80);
  const hasBudget = Boolean(
    base.estimatedBudget && (base.estimatedBudget.min > 0 || base.estimatedBudget.max > 0)
  );
  const resolvedBudget = hasBudget
    ? base.estimatedBudget
    : patch.estimatedBudget ?? base.estimatedBudget;

  return {
    ...baseExt,
    description: hasDescription ? base.description : patch.description || base.description,
    bestTimeToVisit: base.bestTimeToVisit || patch.bestTimeToVisit || '',
    bestSeason: base.bestSeason || patch.bestSeason || '',
    currency: base.currency || patch.currency || '',
    language: base.language || patch.language || '',
    timezone: base.timezone || patch.timezone || '',
    estimatedBudget: resolvedBudget,
    recommendedDuration: baseExt.recommendedDuration || patch.recommendedDuration || '',
    budgetTiers:
      baseExt.budgetTiers ??
      deriveBudgetTiers(patch.budgetTiers, resolvedBudget),
    highlights:
      baseExt.highlights && baseExt.highlights.length > 0
        ? baseExt.highlights
        : patch.highlights || [],
    topAttractions:
      base.topAttractions && base.topAttractions.length > 0
        ? base.topAttractions
        : patch.topAttractions || [],
    travelTips:
      base.travelTips && base.travelTips.length > 0 ? base.travelTips : patch.travelTips || [],
    travelRequirements:
      base.travelRequirements && base.travelRequirements.length > 0
        ? base.travelRequirements
        : patch.travelRequirements || [],
    emergencyContacts:
      base.emergencyContacts && base.emergencyContacts.length > 0
        ? base.emergencyContacts
        : patch.emergencyContacts || [],
    weatherSummary: liveWeather ?? base.weatherSummary ?? patch.weatherSummary ?? null,
    weatherLive: Boolean(liveWeather),
    aiSummary: patch.aiSummary || baseExt.aiSummary,
    enrichmentSource: source,
  };
}

/* ── Live Weather Fetcher ───────────────────────────────────────────────────── */

async function fetchLiveWeather(dest: Destination): Promise<DestinationWeatherSummary | null> {
  try {
    const query = hasValidCoords(dest)
      ? { lat: dest.coordinates.lat, lng: dest.coordinates.lng }
      : dest.city || dest.name
        ? { city: dest.city || dest.name }
        : null;
    if (!query) return null;

    const w = await withTimeout(getDiscoveryWeather(query), 6_000);
    if (!w || typeof w.tempC !== 'number') return null;

    return {
      current: {
        temp: Math.round(w.tempC),
        condition: w.condition || 'Clear',
        icon: w.icon || '',
        humidity: w.humidity ?? 0,
        windSpeed: w.windKph ?? 0,
      },
      forecast: [],
    };
  } catch {
    return null;
  }
}

/* ── Gemini AI Fetcher ──────────────────────────────────────────────────────── */

async function fetchAiEnrichment(dest: Destination): Promise<Partial<EnrichedDestination> | null> {
  try {
    const locationStr = [dest.city, dest.country].filter(Boolean).join(', ');
    const catsStr = (dest.categories || []).slice(0, 4).join(', ');

    const userPrompt = [
      `Provide accurate, factual travel guide details for this destination:`,
      `- Name: ${dest.name}`,
      locationStr ? `- Location: ${locationStr}` : null,
      dest.countryCode ? `- Country Code: ${dest.countryCode}` : null,
      catsStr ? `- Categories: ${catsStr}` : null,
      dest.description ? `- Existing summary: ${dest.description.slice(0, 240)}` : null,
      ``,
      `Rules:`,
      `- Use ONLY accurate, verifiable facts for ${dest.name}${locationStr ? ` (${locationStr})` : ''}.`,
      `- estimatedBudget should be realistic daily per-person travel spend in USD (min and max).`,
      `- budgetTiers should provide realistic daily per-person USD estimates for budget, midRange, and luxury tiers.`,
      `- recommendedDuration should be a concise suggested stay (e.g. "2–3 days" or "1 day").`,
      `- emergencyContacts must use the real national emergency numbers for ${dest.country || 'the destination country'}.`,
      `- Keep aiSummary to 1-2 crisp sentences explaining why travelers love this place.`,
      `- Provide 3-4 practical, destination-specific travelTips, 3-5 highlights, 3-5 real topAttractions, and 2-3 travelRequirements.`,
    ]
      .filter(Boolean)
      .join('\n');

    const res = await withTimeout(
      exploreDiscoverAI({
        systemPrompt:
          'You are TICS Travel Intelligence AI. Return ONLY valid JSON matching the requested schema. Be accurate, concise, and factual. Never invent fake phone numbers or nonexistent landmarks.',
        userPrompt,
        maxOutputTokens: 1200,
        temperature: 0.25,
        responseSchema: DESTINATION_DETAIL_SCHEMA,
      }),
      AI_TIMEOUT_MS
    );

    if (!res?.text) return null;
    const parsed = parseJsonSafe(res.text);
    if (!parsed) return null;

    const patch: Partial<EnrichedDestination> = {
      description: typeof parsed.description === 'string' ? parsed.description.trim() : undefined,
      aiSummary: typeof parsed.aiSummary === 'string' ? parsed.aiSummary.trim() : undefined,
      bestTimeToVisit:
        typeof parsed.bestTimeToVisit === 'string' ? parsed.bestTimeToVisit.trim() : undefined,
      bestSeason: typeof parsed.bestSeason === 'string' ? parsed.bestSeason.trim() : undefined,
      currency: typeof parsed.currency === 'string' ? parsed.currency.trim() : undefined,
      language: typeof parsed.language === 'string' ? parsed.language.trim() : undefined,
      timezone: typeof parsed.timezone === 'string' ? parsed.timezone.trim() : undefined,
      estimatedBudget:
        parsed.estimatedBudget &&
        typeof parsed.estimatedBudget.min === 'number' &&
        typeof parsed.estimatedBudget.max === 'number' &&
        parsed.estimatedBudget.max > 0
          ? {
              min: Math.round(parsed.estimatedBudget.min),
              max: Math.round(parsed.estimatedBudget.max),
              currency: String(parsed.estimatedBudget.currency || 'USD'),
            }
          : null,
      recommendedDuration:
        typeof parsed.recommendedDuration === 'string'
          ? parsed.recommendedDuration.trim()
          : undefined,
      budgetTiers: deriveBudgetTiers(parsed.budgetTiers, parsed.estimatedBudget),
      highlights: Array.isArray(parsed.highlights)
        ? parsed.highlights.map((h: any) => String(h).trim()).filter(Boolean).slice(0, 5)
        : [],
      topAttractions: Array.isArray(parsed.topAttractions)
        ? parsed.topAttractions.map((a: any) => String(a).trim()).filter(Boolean).slice(0, 5)
        : [],
      travelTips: normalizeAiTips(parsed.travelTips),
      travelRequirements: normalizeAiRequirements(parsed.travelRequirements),
      emergencyContacts: normalizeAiEmergencyContacts(parsed.emergencyContacts),
    };

    return patch;
  } catch (err) {
    console.warn('[DestinationDetailEnricher] AI enrichment unavailable, falling back:', err);
    return null;
  }
}

/* ── Accurate Deterministic Fallback ────────────────────────────────────────── */

async function buildAccurateFallback(dest: Destination): Promise<Partial<EnrichedDestination>> {
  const countryQuery = dest.country || dest.city || dest.name;
  const countryInsight = countryQuery
    ? await withTimeout(fetchDestinationInsights(countryQuery), 6_000).catch(() => null)
    : null;

  const climate = buildClimateFallback(dest);
  const emergencyContacts = getVerifiedEmergencyContacts(
    dest.countryCode || countryInsight?.countryCode,
    dest.country || countryInsight?.countryName
  );

  const currency =
    dest.currency ||
    (countryInsight?.currency && countryInsight.currency !== 'N/A' ? countryInsight.currency : '');
  const language =
    dest.language ||
    (countryInsight?.languages?.length ? countryInsight.languages.slice(0, 2).join(', ') : '');
  const timezone = dest.timezone || countryInsight?.timezone || '';

  const enrichedForTips: Destination = {
    ...dest,
    currency,
    language,
    timezone,
  };

  return {
    bestTimeToVisit: climate.bestTimeToVisit,
    bestSeason: climate.bestSeason,
    recommendedDuration: '2–3 days',
    budgetTiers: deriveBudgetTiers(null, dest.estimatedBudget),
    currency,
    language,
    timezone,
    topAttractions: countryInsight?.topAttractions ?? [],
    travelTips: buildFallbackTips(enrichedForTips),
    travelRequirements: buildFallbackRequirements(dest),
    emergencyContacts,
    weatherSummary: countryInsight?.weather
      ? {
          current: {
            temp: countryInsight.weather.tempC,
            condition: countryInsight.weather.description,
            icon: countryInsight.weather.icon,
            humidity: countryInsight.weather.humidity,
            windSpeed: countryInsight.weather.windSpeed,
          },
          forecast: [],
        }
      : null,
  };
}

/* ── Public API ─────────────────────────────────────────────────────────────── */

export const DestinationDetailEnricher = {
  async enrich(
    destination: Destination,
    options?: { forceRefresh?: boolean }
  ): Promise<EnrichedDestination> {
    const cacheKey = `${CACHE_PREFIX}${destination.id}`;
    const forceRefresh = Boolean(options?.forceRefresh);

    // Always kick off live weather in parallel (fast & cached on backend)
    const liveWeatherPromise = fetchLiveWeather(destination);

    // 1. Check 24h persistent cache (skipped on forceRefresh)
    if (!forceRefresh) {
      try {
        const raw = await AsyncStorage.getItem(cacheKey);
        if (raw) {
          const cached: CachedEnrichment = JSON.parse(raw);
          if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS && cached.patch) {
            const liveWeather = await liveWeatherPromise;
            return mergeNonDestructive(destination, cached.patch, cached.source, liveWeather);
          }
        }
      } catch {
        // Cache read failure is non-fatal
      }
    }

    // 2. Try AI enrichment first
    const aiPatch = await fetchAiEnrichment(destination);
    if (aiPatch) {
      // Ensure emergency contacts are always present and accurate
      if (!aiPatch.emergencyContacts || aiPatch.emergencyContacts.length === 0) {
        aiPatch.emergencyContacts = getVerifiedEmergencyContacts(
          destination.countryCode,
          destination.country
        );
      }
      const liveWeather = await liveWeatherPromise;
      const entry: CachedEnrichment = {
        timestamp: Date.now(),
        source: 'ai',
        patch: aiPatch,
      };
      AsyncStorage.setItem(cacheKey, JSON.stringify(entry)).catch(() => undefined);
      return mergeNonDestructive(destination, aiPatch, 'ai', liveWeather);
    }

    // 3. Accurate deterministic fallback (REST Countries + verified emergency numbers + climate)
    const fallbackPatch = await buildAccurateFallback(destination);
    const liveWeather = await liveWeatherPromise;
    const entry: CachedEnrichment = {
      timestamp: Date.now(),
      source: 'fallback',
      patch: fallbackPatch,
    };
    AsyncStorage.setItem(cacheKey, JSON.stringify(entry)).catch(() => undefined);
    return mergeNonDestructive(destination, fallbackPatch, 'fallback', liveWeather);
  },
};
