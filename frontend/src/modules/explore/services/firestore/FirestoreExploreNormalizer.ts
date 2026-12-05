/**
 * FirestoreExploreNormalizer.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE normalization layer that converts a raw Firestore `destinations/{id}`
 * document into the canonical `ExploreDestination` used by every Explore
 * screen (cards, Trending, Popular, Weekend Escapes, Categories, View All,
 * Search, Related and the Destination Detail screen).
 *
 * Image fields: Firestore documents in this project may carry images in ANY of
 * these shapes (the schema evolved), so every one of them is inspected:
 *   images: [{ url }], images: ['url'], photos: [{ url } | 'url'],
 *   gallery: [...], coverImage, imageUrl, image, photoUrl, photo, heroImage,
 *   thumbnail — plus Firebase Storage `gs://` references which are converted to
 *   HTTPS download URLs.
 *
 * The layer is PURE (no network, no Firestore) so it can be exercised by the
 * verification harness and by the offline curation script.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type {
  Destination,
  DestinationTravelTip,
  ExploreDestination,
} from '@/src/modules/explore/types';
import { isValidImageUrl } from '@/src/modules/explore/utils';

/* ── Primitive helpers ──────────────────────────────────────────────────────── */

function toStr(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return '';
}

function toNum(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    if (typeof value === 'string' && value.trim()) return [value.trim()];
    return [];
  }
  return value
    .map((v) => {
      if (typeof v === 'string') return v.trim();
      if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        return toStr(o.text ?? o.title ?? o.name ?? o.value).trim();
      }
      return '';
    })
    .filter((v) => v.length > 0);
}

/** Convert a Firebase Storage `gs://bucket/path` reference to an HTTPS URL. */
function gsToHttps(gsUrl: string): string | null {
  const match = /^gs:\/\/([^/]+)\/(.+)$/i.exec(gsUrl.trim());
  if (!match) return null;
  const [, bucket, objectPath] = match;
  return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(
    objectPath
  )}?alt=media`;
}

/** Validate + normalize a single image candidate (gs:// aware). */
function normalizeImageCandidate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!isValidImageUrl(trimmed)) return null;
  if (/^gs:\/\//i.test(trimmed)) return gsToHttps(trimmed);
  return trimmed;
}

/* ── Image extraction (the required normalization layer) ─────────────────────── */

export interface FirestoreImageFields {
  /** Highest-quality usable image URL (coverImage ?? imageUrl ?? images[0] ?? …). */
  coverImage: string | null;
  /** Every valid, de-duplicated, display-ordered image URL. */
  images: string[];
}

/**
 * Inspect EVERY known image field shape on a Firestore destination document and
 * return one normalized structure used by the whole Explore UI.
 *
 * Order of preference for the cover:
 *   coverImage → imageUrl → images[0] → image → photoUrl → heroImage → photos[0]
 */
export function extractImageFields(
  raw: Record<string, unknown> | null | undefined
): FirestoreImageFields {
  const d = (raw || {}) as Record<string, any>;
  const collected: string[] = [];

  const push = (candidate: unknown) => {
    const url = normalizeImageCandidate(candidate);
    if (url && !collected.includes(url)) collected.push(url);
  };

  const pushList = (value: unknown) => {
    if (!Array.isArray(value)) {
      push(value);
      return;
    }
    for (const entry of value) {
      if (typeof entry === 'string') push(entry);
      else if (entry && typeof entry === 'object') {
        push(entry.url ?? entry.uri ?? entry.src ?? entry.downloadUrl ?? entry.imageUrl);
      }
    }
  };

  // Explicit cover first so it always leads the gallery.
  const explicitCover =
    normalizeImageCandidate(d.coverImage) ||
    normalizeImageCandidate(d.coverImageUrl) ||
    normalizeImageCandidate(d.imageUrl) ||
    normalizeImageCandidate(d.image) ||
    normalizeImageCandidate(d.photoUrl) ||
    normalizeImageCandidate(d.heroImage);

  if (explicitCover) collected.push(explicitCover);

  pushList(d.images);
  pushList(d.photos);
  pushList(d.gallery);
  pushList(d.imageUrls);
  pushList(d.thumbnails);
  push(d.thumbnail);
  push(d.photo);

  return {
    coverImage: collected[0] ?? null,
    images: collected,
  };
}

/* ── Coordinate extraction ──────────────────────────────────────────────────── */

export function extractCoordinates(
  raw: Record<string, unknown> | null | undefined
): { lat: number; lng: number } | null {
  const d = (raw || {}) as Record<string, any>;

  const directLat = toNum(d.lat ?? d.latitude);
  const directLng = toNum(d.lng ?? d.lon ?? d.longitude);
  if (directLat !== undefined && directLng !== undefined) {
    return { lat: directLat, lng: directLng };
  }

  for (const key of ['coordinates', 'location', 'geo', 'geoPoint']) {
    const nested = d[key];
    if (!nested || typeof nested !== 'object') continue;
    const n = nested as Record<string, any>;
    const lat = toNum(n.lat ?? n.latitude ?? n._lat);
    const lng = toNum(n.lng ?? n.lon ?? n.longitude ?? n._long);
    if (lat !== undefined && lng !== undefined) return { lat, lng };
  }

  return null;
}

/* ── Travel tips normalization ──────────────────────────────────────────────── */

function normalizeTravelTips(raw: Record<string, any>): DestinationTravelTip[] {
  const source = raw.travelTips ?? raw.tips ?? raw.practicalTips;
  if (!Array.isArray(source)) return [];

  return source
    .map((entry): DestinationTravelTip | null => {
      if (typeof entry === 'string') {
        const tip = entry.trim();
        return tip ? { category: 'general', tip, priority: 'recommended' } : null;
      }
      if (entry && typeof entry === 'object') {
        const o = entry as Record<string, any>;
        const tip = toStr(o.tip ?? o.text ?? o.description).trim();
        if (!tip) return null;
        const priority = ['essential', 'recommended', 'optional'].includes(o.priority)
          ? (o.priority as DestinationTravelTip['priority'])
          : 'recommended';
        return { category: toStr(o.category) || 'general', tip, priority };
      }
      return null;
    })
    .filter((v): v is DestinationTravelTip => v !== null);
}

/* ── Main normalizer ────────────────────────────────────────────────────────── */

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Normalize one raw Firestore destination document.
 *
 * @param id  Stable Firestore document id — reused everywhere (never an index).
 * @param raw Raw Firestore document data.
 */
export function normalizeFirestoreDestination(
  id: string,
  raw: Record<string, unknown> | null | undefined
): ExploreDestination {
  const d = (raw || {}) as Record<string, any>;

  const name = toStr(d.name ?? d.title).trim() || 'Unknown destination';
  const coords = extractCoordinates(d) ?? { lat: 0, lng: 0 };
  const { coverImage, images } = extractImageFields(d);

  const rawCategories: string[] = Array.from(
    new Set([
      ...toStringArray(d.travelCategories),
      ...toStringArray(d.categories),
      ...toStringArray(d.category),
    ])
  );
  // Lower-cased slugs power category filtering/counts; raw casing is retained
  // for display and for the "related destinations" overlap check.
  const categories = rawCategories.length
    ? rawCategories.map((c) => c.toLowerCase().replace(/_/g, ' '))
    : ['attraction'];

  const fullDescription = toStr(d.description ?? d.longDescription);
  const shortDescription = toStr(d.shortDescription ?? d.summary ?? d.tagline);
  const rating = toNum(d.rating) ?? 0;
  const reviewCount = toNum(d.reviewCount) ?? 0;
  const popularityScore = toNum(d.popularityScore) ?? toNum(d.popularity) ?? 0;

  const destination: ExploreDestination = {
    id,
    firestoreId: id,
    source: 'firestore',

    name,
    slug: toStr(d.slug).trim() || slugify(name),
    description: fullDescription || shortDescription,

    country: toStr(d.country),
    countryCode: toStr(d.countryCode ?? d.country_code),
    city: toStr(d.city),
    region: toStr(d.region ?? d.state ?? d.province) || undefined,

    coordinates: coords,
    latitude: coords.lat,
    longitude: coords.lng,

    images: images.map((url) => ({ url, caption: '', credit: '' })),
    coverImage: coverImage ?? undefined,
    imageUrls: images,

    categories,
    rawCategories,
    primaryCategory:
      toStr(d.primaryCategory).trim().toLowerCase() ||
      rawCategories[0]?.toLowerCase() ||
      undefined,

    travelTips: normalizeTravelTips(d),
    highlights: toStringArray(d.highlights),
    activities: toStringArray(d.activities),
    topAttractions: toStringArray(d.topAttractions ?? d.attractions),

    bestTimeToVisit: toStr(d.bestTimeToVisit),
    bestSeason: toStr(d.bestSeason ?? d.bestTimeToVisit),
    currency: toStr(d.currency),
    language: toStr(d.language),
    timezone: toStr(d.timezone),
    timezoneOffset: toStr(d.timezoneOffset),

    estimatedBudget:
      d.estimatedBudget && typeof d.estimatedBudget === 'object'
        ? {
            min: toNum((d.estimatedBudget as any).min) ?? 0,
            max: toNum((d.estimatedBudget as any).max) ?? 0,
            currency: toStr((d.estimatedBudget as any).currency),
          }
        : null,

    address: toStr(d.address ?? d.formattedAddress) || undefined,
    openingHours: d.openingHours ?? undefined,
    entryFee: d.entryFee ?? d.fee ?? undefined,

    popularity: popularityScore,
    popularityScore,
    rating,
    reviewCount,

    reviews: Array.isArray(d.reviews) ? d.reviews : [],
    travelRequirements: Array.isArray(d.travelRequirements) ? d.travelRequirements : [],
    emergencyContacts: Array.isArray(d.emergencyContacts) ? d.emergencyContacts : [],
    nearbyAirport: d.nearbyAirport && typeof d.nearbyAirport === 'object' ? d.nearbyAirport : null,
    nearbyHotels: Array.isArray(d.nearbyHotels) ? d.nearbyHotels : [],
    nearbyAttractions: Array.isArray(d.nearbyAttractions) ? d.nearbyAttractions : [],
    weatherSummary: d.weatherSummary ?? null,

    relatedDestinationIds: toStringArray(d.relatedDestinationIds ?? d.relatedIds),
    featured: d.featured === true,
    trending: d.trending === true,
    featuredRank: toNum(d.featuredRank) ?? undefined,
    active: d.active !== false,

    createdAt:
      (d.createdAt &&
        typeof d.createdAt.toDate === 'function' &&
        d.createdAt.toDate()) ||
      new Date(0),
    updatedAt:
      (d.updatedAt &&
        typeof d.updatedAt.toDate === 'function' &&
        d.updatedAt.toDate()) ||
      new Date(0),
  };

  return destination;
}

/** True when the normalized destination has at least one usable image. */
export function hasUsableImage(destination: Destination): boolean {
  const d = destination as ExploreDestination;
  if (d.imageUrls?.length) return true;
  return Boolean(d.images?.[0]?.url);
}
