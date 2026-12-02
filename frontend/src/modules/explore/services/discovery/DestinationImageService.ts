/**
 * DestinationImageService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Zero-cost multi-tier cascading image resolution algorithm for TICS Explore.
 *
 * Designed so EVERY place type (curated global destinations, game parks,
 * museums, schools/universities, local restaurants, hotels, landmarks) gets an
 * accurate photo with automatic cascading fallback — at $0 API cost:
 *
 *   Tier 0: Direct OSM / metadata tags (`image`, `wikimedia_commons`, `wikidata` P18, `wikipedia`)
 *   Tier 1: Unsplash API (free tier — auto-active when EXPO_PUBLIC_UNSPLASH_ACCESS_KEY is set)
 *   Tier 2: Exact Wikipedia / Wikidata entity photo (accuracy-verified, rejects flags/maps/logos)
 *   Tier 3: Official place website OpenGraph (`og:image` / `twitter:image` — great for local restaurants/schools/hotels)
 *   Tier 4: Wikimedia Commons (GPS-verified name search + tight-radius geosearch)
 *   Tier 5: Pexels API exact place match (uses existing EXPO_PUBLIC_PEXELS_API_KEY, alt-text verified)
 *   Tier 6: Street-level geo-imagery — Mapillary API v4 (free token) + Panoramax (keyless & free)
 *   Tier 7: Openverse CC photos (keyless, token-verified) → Pexels category-matched real photo
 *   Tier 8 (in UI): Category-aware bundled local assets (offline-safe, never blank)
 *
 * Crucially, this service returns an ORDERED LIST of candidate URLs
 * (`resolveImageCandidates`) rather than a single URL. If candidate #1 fails
 * to render at runtime (403, 404, timeout), `FallbackImage` automatically
 * cascades to candidate #2, #3, etc. before ever touching a local fallback.
 *
 * Performance & reliability:
 *   - Non-blocking & never throws.
 *   - Shared global concurrency pool (max 8 in-flight lookups across all sections).
 *   - In-flight deduplication per canonical place key.
 *   - 2-layer cache: in-memory + AsyncStorage (`@tics/destination_images/v3`, 30-day TTL).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  isGooglePlacePhotosEnabled,
  isRemoteImageEnrichmentEnabled,
} from '@/src/modules/explore/config/exploreConfig';
import { googlePlacesAvailable } from './providers/config';
import type {
  Destination,
  NearbyItem,
  WeekendEscape,
} from '@/src/modules/explore/types';

/* ── Endpoints & constants ─────────────────────────────────────────────────── */

const WIKI_API_BASE = 'https://en.wikipedia.org/w/api.php';
const WIKI_REST_BASE = 'https://en.wikipedia.org/api/rest_v1';
const WIKIDATA_API_BASE = 'https://www.wikidata.org/w/api.php';
const COMMONS_API_BASE = 'https://commons.wikimedia.org/w/api.php';
const UNSPLASH_SEARCH_BASE = 'https://api.unsplash.com/search/photos';
const PEXELS_SEARCH_BASE = 'https://api.pexels.com/v1/search';
const MAPILLARY_IMAGES_BASE = 'https://graph.mapillary.com/images';
const PANORAMAX_SEARCH_BASE = 'https://api.panoramax.xyz/api/search';
const OPENVERSE_SEARCH_BASE = 'https://api.openverse.org/v1/images/';

// Google Places — ONLY used if explicitly enabled via EXPO_PUBLIC_TICS_ENABLE_GOOGLE_PLACE_PHOTOS=true.
const PLACES_TEXT_SEARCH_BASE =
  'https://maps.googleapis.com/maps/api/place/textsearch/json';
const PLACE_DETAILS_BASE =
  'https://maps.googleapis.com/maps/api/place/details/json';
const PLACE_PHOTO_BASE = 'https://maps.googleapis.com/maps/api/place/photo';

const IMAGE_MAX_WIDTH = 800;
const REQUEST_TIMEOUT_MS = 4_500;
const WEBSITE_TIMEOUT_MS = 3_500;
const CONCURRENCY_LIMIT = 8;
const TARGET_CANDIDATES = 2; // Collect up to 2 accurate remote backups for runtime failover

// Persistent cache (v3: stores ordered candidate arrays + source provenance).
const STORAGE_KEY = '@tics/destination_images/v3';
const STORAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const USER_AGENT = 'TICS-Explore/1.0 (https://tics.app; contact@tics.app)';

const BAD_TITLE_RE =
  /(map|logo|icon|flag|coat[_ -]of[_ -]arms|plan|diagram|chart|graph|seal|stamp|banner|emblem|crest|locator|blank|silhouette|placeholder|favicon|sprite)/i;
const BAD_URL_RE =
  /(\.svg(\?|$)|\.ico(\?|$)|\.gif(\?|$)|favicon|sprite|pixel|1x1|blank|spacer|default-avatar|gravatar)/i;
const OK_MIME_RE = /^(image\/(jpeg|jpg|png|webp))/i;

const GENERIC_TOKENS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'near',
  'park',
  'garden',
  'gardens',
  'centre',
  'center',
  'hotel',
  'hotels',
  'lodge',
  'resort',
  'restaurant',
  'cafe',
  'coffee',
  'museum',
  'beach',
  'house',
  'club',
  'bar',
  'pub',
  'shop',
  'store',
  'mall',
  'market',
  'school',
  'primary',
  'secondary',
  'high',
  'college',
  'university',
  'institute',
  'academy',
  'national',
  'international',
  'city',
  'town',
  'road',
  'street',
  'avenue',
  'place',
  'square',
  'building',
  'tower',
  'hall',
  'view',
  'point',
  'pointe',
  'grand',
  'royal',
  'new',
  'old',
]);

/* ── Types ──────────────────────────────────────────────────────────────────── */

export type ImageResolutionTier =
  | 'osm_direct'
  | 'unsplash'
  | 'wikidata_wikipedia'
  | 'website_og'
  | 'wikimedia_commons'
  | 'pexels_exact'
  | 'mapillary'
  | 'panoramax'
  | 'openverse'
  | 'pexels_category'
  | 'google_places';

export interface ResolvedImageCandidate {
  url: string;
  source: ImageResolutionTier;
}

/** Shape accepted by the cascading resolver (backwards-compatible with Destination & NearbyItem). */
export interface ImageSubject {
  name?: string | null;
  city?: string | null;
  country?: string | null;
  category?: string | null;
  categories?: string[] | null;
  type?: string | null;
  website?: string | null;
  wikidata?: string | null;
  wikipedia?: string | null;
  wikimediaCommons?: string | null;
  directImage?: string | null;
  coordinates?: { lat: number; lng: number } | null;
}

interface PersistentEntry {
  urls: string[];
  sources?: ImageResolutionTier[];
  ts: number;
}

/* ── Caches & Concurrency Gate ─────────────────────────────────────────────── */

const memoryCache = new Map<string, string[]>(); // key -> ordered candidate URLs ([] = verified miss)
const inFlight = new Map<string, Promise<string[]>>();
const categoryPexelsPoolCache = new Map<string, string[]>();

let persistentCache: Record<string, PersistentEntry> = {};
let persistenceLoaded = false;
let persistScheduled = false;

let activeRequests = 0;
const waiters: Array<() => void> = [];

function acquireSlot(): Promise<() => void> {
  return new Promise((resolve) => {
    const tryAcquire = (): void => {
      if (activeRequests < CONCURRENCY_LIMIT) {
        activeRequests += 1;
        resolve(() => {
          activeRequests -= 1;
          const next = waiters.shift();
          if (next) next();
        });
      } else {
        waiters.push(tryAcquire);
      }
    };
    tryAcquire();
  });
}

/* ── Env key accessors (static dot-access for Expo Metro inlining) ─────────── */

function getUnsplashKey(): string {
  return process.env.EXPO_PUBLIC_UNSPLASH_ACCESS_KEY || '';
}

function getPexelsKey(): string {
  return process.env.EXPO_PUBLIC_PEXELS_API_KEY || '';
}

function getMapillaryToken(): string {
  return process.env.EXPO_PUBLIC_MAPILLARY_ACCESS_TOKEN || '';
}

function getGooglePlacesKey(): string {
  return process.env.EXPO_PUBLIC_GOOGLE_PLACES_API_KEY || '';
}

/* ── Pure helpers ───────────────────────────────────────────────────────────── */

function buildKey(subject: ImageSubject): string {
  const name = (subject?.name || '').trim().toLowerCase();
  const place = (subject?.city || subject?.country || '').trim().toLowerCase();
  const cat = (
    subject?.category ||
    subject?.type ||
    subject?.categories?.[0] ||
    ''
  )
    .trim()
    .toLowerCase();
  if (!name) return '';
  if (place) return `${name}|${place}`;
  if (subject?.coordinates && Number.isFinite(subject.coordinates.lat)) {
    return `${name}|${subject.coordinates.lat.toFixed(2)},${subject.coordinates.lng.toFixed(2)}`;
  }
  return cat ? `${name}|${cat}` : name;
}

function hasUsableUrl(url?: string | null): boolean {
  return !!url && /^https?:\/\//i.test(url.trim()) && !BAD_URL_RE.test(url.trim());
}

function cleanImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  if (BAD_URL_RE.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    u.searchParams.delete('utm_source');
    u.searchParams.delete('utm_campaign');
    u.searchParams.delete('utm_content');
    return u.toString();
  } catch {
    return null;
  }
}

function extractCoords(subject: ImageSubject): { lat: number; lng: number } | null {
  const c = subject?.coordinates;
  if (
    c &&
    typeof c.lat === 'number' &&
    typeof c.lng === 'number' &&
    Number.isFinite(c.lat) &&
    Number.isFinite(c.lng) &&
    !(c.lat === 0 && c.lng === 0)
  ) {
    return { lat: c.lat, lng: c.lng };
  }
  return null;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function significantTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !GENERIC_TOKENS.has(t));
}

function matchesSubjectTokens(haystack: string, name: string): boolean {
  const tokens = significantTokens(name);
  if (tokens.length === 0) return true;
  const lower = haystack.toLowerCase();
  const hits = tokens.filter((tok) => lower.includes(tok)).length;
  // Require ALL significant tokens for 1–2 token names (prevents "Mama Sarah
  // Kitchen" from falsely matching "Sarah Bush Lincoln") and ≥70% for longer names.
  const required = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.7);
  return hits >= required;
}

function stableHash(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) {
    h = ((h << 5) - h + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function inferPrimaryCategory(subject: ImageSubject): string {
  const raw = [
    subject.category,
    subject.type,
    ...(subject.categories || []),
    subject.name,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/(wildlife|safari|game[_ ]?park|national[_ ]?park|zoo|reserve|sanctuary|gorilla|chimpanzee)/i.test(raw)) {
    return 'wildlife';
  }
  if (/(restaurant|bistro|grill|kitchen|diner|eatery|food|steakhouse|pizzeria|bakery)/i.test(raw)) {
    return 'restaurant';
  }
  if (/(cafe|coffee|espresso|roastery|tea[_ ]?house)/i.test(raw)) {
    return 'cafe';
  }
  if (/(university|college|school|academy|campus|institute|polytechnic)/i.test(raw)) {
    return 'school';
  }
  if (/(museum|gallery|art[_ ]?gallery|heritage|exhibit|monument|palace|cathedral|temple|mosque|church|historic|castle|fort)/i.test(raw)) {
    return 'museum';
  }
  if (/(hotel|lodge|resort|inn|hostel|guest[_ ]?house|motel|accommodation|stay|villa|camp)/i.test(raw)) {
    return 'hotel';
  }
  if (/(beach|island|coast|bay|lagoon|shore|ocean|sea)/i.test(raw)) {
    return 'beach';
  }
  if (/(waterfall|falls|lake|river|mountain|hill|volcano|crater|forest|canyon|valley|viewpoint|botanical|park|garden|nature)/i.test(raw)) {
    return 'nature';
  }
  if (/(bar|pub|club|nightlife|lounge|cinema|theatre|theater|stadium|arena|entertainment)/i.test(raw)) {
    return 'nightlife';
  }
  if (/(mall|market|shopping|craft|bazaar|plaza)/i.test(raw)) {
    return 'shopping';
  }
  return 'landmark';
}

function isLocalPoiCategory(category: string): boolean {
  return ['restaurant', 'cafe', 'school', 'hotel', 'nightlife', 'shopping', 'museum'].includes(
    category
  );
}

/* ── Persistence ────────────────────────────────────────────────────────────── */

async function ensurePersistenceLoaded(): Promise<void> {
  if (persistenceLoaded) return;
  persistenceLoaded = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    persistentCache = raw ? JSON.parse(raw) : {};
  } catch {
    persistentCache = {};
  }
}

function schedulePersist(): void {
  if (persistScheduled) return;
  persistScheduled = true;
  setTimeout(async () => {
    persistScheduled = false;
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(persistentCache));
    } catch {
      // non-critical
    }
  }, 450);
}

/* ── Network helpers ────────────────────────────────────────────────────────── */

async function fetchJson(
  url: string,
  extraHeaders: Record<string, string> = {},
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<any | null> {
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'Accept-Language': 'en',
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        ...extraHeaders,
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHtmlHead(url: string): Promise<string | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBSITE_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'User-Agent': USER_AGENT,
      },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (contentType && !/text\/html|application\/xhtml/i.test(contentType)) {
      return null;
    }
    const text = await res.text();
    // Only inspect the <head> / opening chunk for speed.
    return text.slice(0, 48_000);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ── Tier 0: Direct OSM / Wikidata / Commons Metadata ──────────────────────── */

async function resolveCommonsFileTitle(fileTitle: string): Promise<string | null> {
  const cleanTitle = fileTitle.trim().replace(/^File:/i, '');
  if (!cleanTitle || BAD_TITLE_RE.test(cleanTitle)) return null;
  const params = new URLSearchParams({
    action: 'query',
    titles: `File:${cleanTitle}`,
    prop: 'imageinfo',
    iiprop: 'url|mime',
    iiurlwidth: String(IMAGE_MAX_WIDTH),
    format: 'json',
    origin: '*',
  });
  const data = await fetchJson(`${COMMONS_API_BASE}?${params.toString()}`);
  const pages = Object.values((data?.query?.pages || {}) as Record<string, any>);
  const ii = pages[0]?.imageinfo?.[0];
  if (!ii) return null;
  if (ii.mime && !OK_MIME_RE.test(ii.mime)) return null;
  return cleanImageUrl(ii.thumburl || ii.url);
}

async function fetchWikidataP18(wikidataId: string): Promise<string | null> {
  const qid = wikidataId.trim().toUpperCase();
  if (!/^Q\d+$/.test(qid)) return null;
  const params = new URLSearchParams({
    action: 'wbgetentities',
    ids: qid,
    props: 'claims',
    format: 'json',
    origin: '*',
  });
  const data = await fetchJson(`${WIKIDATA_API_BASE}?${params.toString()}`);
  const fileName: string | undefined =
    data?.entities?.[qid]?.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
  if (!fileName) return null;
  return resolveCommonsFileTitle(fileName);
}

async function fetchWikipediaSummaryByTag(wikiTag: string): Promise<string | null> {
  const trimmed = wikiTag.trim();
  if (!trimmed) return null;
  // Format may be "en:Uganda Museum" or plain "Uganda Museum"
  const colonIdx = trimmed.indexOf(':');
  const lang = colonIdx > 0 && colonIdx <= 3 ? trimmed.slice(0, colonIdx) : 'en';
  const title = colonIdx > 0 && colonIdx <= 3 ? trimmed.slice(colonIdx + 1) : trimmed;
  if (!title) return null;
  const summary = await fetchJson(
    `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`
  );
  const thumb = summary?.thumbnail?.source || summary?.originalimage?.source;
  if (!thumb || BAD_TITLE_RE.test(thumb)) return null;
  return cleanImageUrl(thumb);
}

async function fetchTier0DirectMetadata(subject: ImageSubject): Promise<string[]> {
  const out: string[] = [];
  if (hasUsableUrl(subject.directImage)) {
    const cleaned = cleanImageUrl(subject.directImage);
    if (cleaned) out.push(cleaned);
  }
  if (subject.wikimediaCommons) {
    const val = subject.wikimediaCommons.trim();
    if (/^File:/i.test(val) || /\.(jpe?g|png|webp)$/i.test(val)) {
      const url = await resolveCommonsFileTitle(val);
      if (url && !out.includes(url)) out.push(url);
    }
  }
  if (subject.wikidata && out.length < TARGET_CANDIDATES) {
    const url = await fetchWikidataP18(subject.wikidata);
    if (url && !out.includes(url)) out.push(url);
  }
  if (subject.wikipedia && out.length < TARGET_CANDIDATES) {
    const url = await fetchWikipediaSummaryByTag(subject.wikipedia);
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

/* ── Tier 1: Unsplash API (Free Tier, Landmark/Place Relevance Guarded) ─────── */

async function fetchUnsplashImage(subject: ImageSubject): Promise<string[]> {
  const key = getUnsplashKey();
  const name = (subject?.name || '').trim();
  if (!key || name.length < 3) return [];

  const placeCtx = [subject.city, subject.country].filter(Boolean).join(' ').trim();
  const query = placeCtx && !name.toLowerCase().includes(placeCtx.toLowerCase())
    ? `${name} ${placeCtx}`
    : name;

  const params = new URLSearchParams({
    query,
    per_page: '5',
    orientation: 'landscape',
    content_filter: 'high',
  });
  const data = await fetchJson(`${UNSPLASH_SEARCH_BASE}?${params.toString()}`, {
    Authorization: `Client-ID ${key}`,
  });
  const results = (data?.results || []) as Array<{
    urls?: { regular?: string; small?: string };
    alt_description?: string | null;
    description?: string | null;
    slug?: string | null;
  }>;

  const hits: string[] = [];
  for (const r of results) {
    const url = cleanImageUrl(r?.urls?.regular || r?.urls?.small);
    if (!url) continue;
    const haystack = `${r.description || ''} ${r.alt_description || ''} ${r.slug || ''}`;
    if (!matchesSubjectTokens(haystack, name)) continue;
    if (!hits.includes(url)) hits.push(url);
    if (hits.length >= 2) break;
  }
  return hits;
}

/* ── Tier 2: Exact Wikipedia / Wikidata Entity Search ───────────────────────── */

async function fetchWikipediaPageThumbnail(title: string): Promise<string | null> {
  if (!title) return null;
  // Use MediaWiki pageimages at 800px (crisper than REST summary's 330px thumb).
  const params = new URLSearchParams({
    action: 'query',
    titles: title,
    prop: 'pageimages',
    piprop: 'thumbnail|original',
    pithumbsize: String(IMAGE_MAX_WIDTH),
    redirects: '1',
    format: 'json',
    origin: '*',
  });
  const data = await fetchJson(`${WIKI_API_BASE}?${params.toString()}`);
  const pages = Object.values((data?.query?.pages || {}) as Record<string, any>);
  const thumb = pages[0]?.thumbnail?.source || pages[0]?.original?.source;
  if (thumb && !BAD_TITLE_RE.test(thumb)) {
    const valid = cleanImageUrl(thumb);
    if (valid) return valid;
  }
  // Fallback to REST summary if pageimages returned nothing.
  const summary = await fetchJson(
    `${WIKI_REST_BASE}/page/summary/${encodeURIComponent(title)}`
  );
  const restThumb = summary?.thumbnail?.source || summary?.originalimage?.source;
  if (restThumb && !BAD_TITLE_RE.test(restThumb)) {
    return cleanImageUrl(restThumb);
  }
  return null;
}

async function fetchWikipediaEntityImage(subject: ImageSubject): Promise<string | null> {
  const name = (subject?.name || '').trim();
  const coords = extractCoords(subject);
  const category = inferPrimaryCategory(subject);

  // 1) Exact name first, then name + context — prevents "Uganda Museum Kampala"
  //    or "Cafe Javas Kampala" from falsely matching the generic "Kampala" article.
  if (name.length >= 2) {
    const placeCtx = [subject.city, subject.country].filter(Boolean).join(' ').trim();
    const cleaned = name.replace(/\s*\(.*\)\s*$/, '').trim();
    const variants = Array.from(
      new Set([
        cleaned,
        cleaned.replace(/^(the|a|an)\s+/i, '').trim(),
        placeCtx && !name.toLowerCase().includes(placeCtx.toLowerCase())
          ? `${cleaned} ${placeCtx}`
          : '',
      ])
    ).filter((v) => v.length >= 2);

    for (const variant of variants) {
      const sParams = new URLSearchParams({
        action: 'query',
        list: 'search',
        srsearch: variant,
        srlimit: '3',
        format: 'json',
        origin: '*',
      });
      const sData = await fetchJson(`${WIKI_API_BASE}?${sParams.toString()}`);
      const results = (sData?.query?.search || []) as Array<{
        title?: string;
      }>;
      for (const hit of results) {
        const title = hit?.title;
        if (!title) continue;
        // Strict TITLE-only verification (never match on snippet alone, which
        // would falsely map "Cafe Javas" to the "Kampala" article).
        if (!matchesSubjectTokens(title, cleaned)) continue;
        const thumb = await fetchWikipediaPageThumbnail(title);
        if (thumb) return thumb;
      }
    }
  }

  // 2) Tight geosearch fallback ONLY for geographic/landmark places (not random local cafés).
  if (coords && !isLocalPoiCategory(category)) {
    const params = new URLSearchParams({
      action: 'query',
      generator: 'geosearch',
      ggscoord: `${coords.lat}|${coords.lng}`,
      ggsradius: '2500',
      ggslimit: '5',
      prop: 'pageimages',
      piprop: 'thumbnail',
      pithumbsize: String(IMAGE_MAX_WIDTH),
      format: 'json',
      origin: '*',
    });
    const data = await fetchJson(`${WIKI_API_BASE}?${params.toString()}`);
    const pages = Object.values((data?.query?.pages || {}) as Record<string, any>);
    for (const p of pages) {
      const thumb = p?.thumbnail?.source;
      if (!thumb || BAD_TITLE_RE.test(thumb)) continue;
      if (name && !matchesSubjectTokens(p?.title || '', name)) continue;
      const valid = cleanImageUrl(thumb);
      if (valid) return valid;
    }
  }

  return null;
}

/* ── Tier 3: Official Website OpenGraph (`og:image` / `twitter:image`) ─────── */

function extractMetaImageFromHtml(html: string, baseUrl: string): string | null {
  // Match <meta property="og:image" content="..."> or <meta name="twitter:image" content="...">
  // handling either attribute ordering and single/double quotes.
  const metaTagRe = /<meta\s+[^>]*>/gi;
  let match: RegExpExecArray | null;
  const candidates: string[] = [];

  while ((match = metaTagRe.exec(html)) !== null) {
    const tag = match[0];
    const isOgOrTwitter =
      /(?:property|name)\s*=\s*["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["']/i.test(
        tag
      );
    if (!isOgOrTwitter) continue;
    const contentMatch = /content\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (contentMatch?.[1]) {
      candidates.push(contentMatch[1].trim());
    }
  }

  for (const raw of candidates) {
    try {
      const resolved = new URL(raw, baseUrl).toString();
      if (BAD_URL_RE.test(resolved) || BAD_TITLE_RE.test(resolved)) continue;
      const cleaned = cleanImageUrl(resolved);
      if (cleaned) return cleaned;
    } catch {
      // ignore malformed URL
    }
  }
  return null;
}

async function fetchWebsiteOgImage(subject: ImageSubject): Promise<string | null> {
  const rawWebsite = (subject?.website || '').trim();
  if (!rawWebsite) return null;
  const normalizedUrl = /^https?:\/\//i.test(rawWebsite)
    ? rawWebsite
    : `https://${rawWebsite}`;
  const html = await fetchHtmlHead(normalizedUrl);
  if (!html) return null;
  return extractMetaImageFromHtml(html, normalizedUrl);
}

/* ── Tier 4: Wikimedia Commons (GPS-Verified Search + Tight Geosearch) ─────── */

async function fetchCommonsImage(subject: ImageSubject): Promise<string | null> {
  const name = (subject?.name || '').trim();
  const coords = extractCoords(subject);
  const category = inferPrimaryCategory(subject);
  if (!name && !coords) return null;

  const attempt = async (
    params: URLSearchParams,
    opts: { requireGpsNear?: { lat: number; lng: number }; maxKm?: number } = {}
  ): Promise<string | null> => {
    const p = new URLSearchParams(params);
    p.set('origin', '*');
    if (opts.requireGpsNear) {
      p.set('iiprop', 'url|mime|extmetadata');
      p.set('iiextmetadatafilter', 'GPSLatitude|GPSLongitude');
    }
    const data = await fetchJson(`${COMMONS_API_BASE}?${p.toString()}`);
    const pages = Object.values((data?.query?.pages || {}) as Record<string, any>);
    const maxKm = opts.maxKm ?? 35;

    for (const page of pages) {
      if (BAD_TITLE_RE.test(page?.title || '')) continue;
      const ii = page?.imageinfo?.[0];
      if (!ii) continue;
      if (ii.mime && !OK_MIME_RE.test(ii.mime)) continue;
      if (opts.requireGpsNear) {
        const lat = parseFloat(ii.extmetadata?.GPSLatitude?.value ?? '');
        const lng = parseFloat(ii.extmetadata?.GPSLongitude?.value ?? '');
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        if (haversineKm(opts.requireGpsNear.lat, opts.requireGpsNear.lng, lat, lng) > maxKm) {
          continue;
        }
      }
      const thumb = cleanImageUrl(ii.thumburl || ii.url);
      if (thumb) return thumb;
    }
    return null;
  };

  // 1) Name search with GPS verification when coordinates exist.
  if (name.length >= 3) {
    const cleaned = name.replace(/\s*\(.*\)\s*$/, '').trim();
    const found = await attempt(
      new URLSearchParams({
        action: 'query',
        generator: 'search',
        gsrsearch: cleaned,
        gsrnamespace: '6',
        gsrlimit: '8',
        prop: 'imageinfo',
        iiprop: 'url|mime',
        iiurlwidth: String(IMAGE_MAX_WIDTH),
        format: 'json',
      }),
      coords ? { requireGpsNear: coords, maxKm: 40 } : {}
    );
    if (found) return found;
  }

  // 2) Tight geosearch on Commons — photos physically taken right at the place.
  if (coords) {
    const radiusMeters = isLocalPoiCategory(category) ? '1200' : '6000';
    const geo = await attempt(
      new URLSearchParams({
        action: 'query',
        generator: 'geosearch',
        ggscoord: `${coords.lat}|${coords.lng}`,
        ggsradius: radiusMeters,
        ggslimit: '8',
        ggsnamespace: '6',
        prop: 'imageinfo',
        iiprop: 'url|mime',
        iiurlwidth: String(IMAGE_MAX_WIDTH),
        format: 'json',
      })
    );
    if (geo) return geo;
  }

  return null;
}

/* ── Tier 5: Pexels API — Exact Place Match (Already Configured in .env) ───── */

async function fetchPexelsExactImage(subject: ImageSubject): Promise<string[]> {
  const key = getPexelsKey();
  const name = (subject?.name || '').trim();
  if (!key || name.length < 3) return [];

  const placeCtx = [subject.city, subject.country].filter(Boolean).join(' ').trim();
  const query = placeCtx && !name.toLowerCase().includes(placeCtx.toLowerCase())
    ? `${name} ${placeCtx}`
    : name;

  const params = new URLSearchParams({
    query,
    per_page: '6',
    orientation: 'landscape',
  });
  const data = await fetchJson(`${PEXELS_SEARCH_BASE}?${params.toString()}`, {
    Authorization: key,
  });
  const photos = (data?.photos || []) as Array<{
    alt?: string;
    url?: string;
    src?: { landscape?: string; large?: string };
  }>;

  const hits: string[] = [];
  for (const p of photos) {
    const url = cleanImageUrl(p?.src?.landscape || p?.src?.large);
    if (!url) continue;
    const haystack = `${p.alt || ''} ${p.url || ''}`;
    if (!matchesSubjectTokens(haystack, name)) continue;
    if (!hits.includes(url)) hits.push(url);
    if (hits.length >= 2) break;
  }
  return hits;
}

/* ── Tier 6: Street-Level Geo-Imagery (Mapillary v4 + Panoramax Keyless) ───── */

async function fetchMapillaryStreetImage(subject: ImageSubject): Promise<string | null> {
  const token = getMapillaryToken();
  const coords = extractCoords(subject);
  if (!token || !coords) return null;

  // ~110 m bounding box around the place's exact coordinates.
  const delta = 0.001;
  const bbox = `${(coords.lng - delta).toFixed(5)},${(coords.lat - delta).toFixed(5)},${(
    coords.lng + delta
  ).toFixed(5)},${(coords.lat + delta).toFixed(5)}`;

  const params = new URLSearchParams({
    access_token: token,
    fields: 'id,thumb_1024_url,thumb_256_url,is_pano',
    bbox,
    limit: '5',
  });
  const data = await fetchJson(`${MAPILLARY_IMAGES_BASE}?${params.toString()}`);
  const items = (data?.data || []) as Array<{
    thumb_1024_url?: string;
    thumb_256_url?: string;
    is_pano?: boolean;
  }>;
  // Prefer non-360 standard photos (look cleaner in rectangular cards).
  const preferred = items.find((i) => !i.is_pano && i.thumb_1024_url) || items[0];
  return cleanImageUrl(preferred?.thumb_1024_url || preferred?.thumb_256_url);
}

async function fetchPanoramaxStreetImage(subject: ImageSubject): Promise<string | null> {
  const coords = extractCoords(subject);
  if (!coords) return null;

  // Keyless open street-level imagery (~150 m bbox around the exact POI).
  const delta = 0.0014;
  const bbox = `${(coords.lng - delta).toFixed(5)},${(coords.lat - delta).toFixed(5)},${(
    coords.lng + delta
  ).toFixed(5)},${(coords.lat + delta).toFixed(5)}`;

  const params = new URLSearchParams({
    bbox,
    limit: '5',
  });
  const data = await fetchJson(`${PANORAMAX_SEARCH_BASE}?${params.toString()}`);
  const features = (data?.features || []) as Array<{
    assets?: {
      sd?: { href?: string };
      thumb?: { href?: string };
      hd?: { href?: string };
    };
  }>;
  for (const f of features) {
    const url = cleanImageUrl(
      f?.assets?.sd?.href || f?.assets?.thumb?.href || f?.assets?.hd?.href
    );
    if (url) return url;
  }
  return null;
}

/* ── Tier 7: Openverse CC + Category-Accurate Pexels Visual Fallback ────────── */

async function fetchOpenverseImage(subject: ImageSubject): Promise<string | null> {
  const name = (subject?.name || '').trim();
  if (name.length < 3) return null;

  const params = new URLSearchParams({
    q: name,
    page_size: '8',
    license_type: 'all-cc',
  });
  const data = await fetchJson(`${OPENVERSE_SEARCH_BASE}?${params.toString()}`);
  const results = (data?.results || []) as Array<{
    url?: string;
    thumbnail?: string;
    title?: string;
    tags?: Array<{ name?: string }>;
  }>;

  const HOTLINK_SAFE =
    /(^|\.)?(upload\.wikimedia\.org|staticflickr\.com|live\.staticflickr\.com)$/i;

  for (const r of results) {
    const url = cleanImageUrl(r?.url || r?.thumbnail);
    if (!url) continue;
    try {
      const host = new URL(url).hostname;
      if (!HOTLINK_SAFE.test(host)) continue;
    } catch {
      continue;
    }
    const haystack = `${r.title || ''} ${(r.tags || [])
      .map((t) => t?.name || '')
      .join(' ')}`;
    if (!matchesSubjectTokens(haystack, name)) continue;
    return url;
  }
  return null;
}

const CATEGORY_PEXELS_QUERIES: Record<string, string> = {
  wildlife: 'african wildlife safari national park',
  restaurant: 'modern restaurant dining food interior',
  cafe: 'cozy coffee shop cafe interior',
  school: 'university campus library building architecture',
  museum: 'museum art gallery exhibition interior',
  hotel: 'luxury boutique hotel resort lounge',
  beach: 'tropical beach ocean coastline sunset',
  nature: 'scenic mountain waterfall forest nature landscape',
  nightlife: 'evening lounge bar city nightlife lights',
  shopping: 'vibrant local market shopping plaza',
  landmark: 'scenic city travel landmark architecture',
};

async function fetchPexelsCategoryPhoto(subject: ImageSubject): Promise<string | null> {
  const key = getPexelsKey();
  if (!key) return null;

  const category = inferPrimaryCategory(subject);
  const query = CATEGORY_PEXELS_QUERIES[category] || CATEGORY_PEXELS_QUERIES.landmark;

  let pool = categoryPexelsPoolCache.get(category);
  if (!pool) {
    const params = new URLSearchParams({
      query,
      per_page: '15',
      orientation: 'landscape',
    });
    const data = await fetchJson(`${PEXELS_SEARCH_BASE}?${params.toString()}`, {
      Authorization: key,
    });
    const photos = (data?.photos || []) as Array<{
      src?: { landscape?: string; large?: string };
    }>;
    pool = photos
      .map((p) => cleanImageUrl(p?.src?.landscape || p?.src?.large))
      .filter((u): u is string => Boolean(u));
    if (pool.length > 0) {
      categoryPexelsPoolCache.set(category, pool);
    }
  }

  if (!pool || pool.length === 0) return null;
  const idx = stableHash(`${subject.name || ''}|${category}`) % pool.length;
  return pool[idx];
}

/* ── Optional Opt-in Google Places Photo (OFF by default — $0 safe) ────────── */

async function fetchGooglePlacesPhoto(subject: ImageSubject): Promise<string | null> {
  if (!isGooglePlacePhotosEnabled() || !googlePlacesAvailable()) return null;
  const key = getGooglePlacesKey();
  if (!key) return null;

  const query = [subject?.name, subject?.city, subject?.country]
    .filter(Boolean)
    .join(', ')
    .trim();
  if (!query) return null;

  const params = new URLSearchParams({ query, key, language: 'en' });
  const coords = extractCoords(subject);
  if (coords) {
    params.set('location', `${coords.lat},${coords.lng}`);
    params.set('radius', '50000');
  }

  const data = await fetchJson(`${PLACES_TEXT_SEARCH_BASE}?${params.toString()}`);
  if (!data || data.status !== 'OK' || !data.results?.length) return null;

  const best = data.results[0];
  let photoRef: string | null = best?.photos?.[0]?.photo_reference || null;
  if (!photoRef && best?.place_id) {
    const details = await fetchJson(
      `${PLACE_DETAILS_BASE}?${new URLSearchParams({
        place_id: best.place_id,
        fields: 'photos',
        key,
      }).toString()}`
    );
    photoRef = details?.result?.photos?.[0]?.photo_reference || null;
  }
  if (!photoRef) return null;
  return `${PLACE_PHOTO_BASE}?maxwidth=${IMAGE_MAX_WIDTH}&photoreference=${encodeURIComponent(
    photoRef
  )}&key=${key}`;
}

/* ── Core Cascading Waterfall Algorithm ─────────────────────────────────────── */

/**
 * Resolve an ORDERED list of candidate image URLs for a destination or local POI
 * using the zero-cost multi-tier cascading algorithm.
 *
 * If an earlier source fails (no hit or unreachable), execution cascades to the
 * next source. Returning multiple candidates also allows the UI renderer
 * (`FallbackImage`) to cascade immediately if candidate #1 fails at render time.
 */
export async function resolveImageCandidates(
  subject: ImageSubject
): Promise<string[]> {
  if (!isRemoteImageEnrichmentEnabled()) return [];

  const key = buildKey(subject);
  if (!key) return [];

  // 1) In-memory session cache
  const memo = memoryCache.get(key);
  if (memo !== undefined) return memo;

  // 2) Persistent AsyncStorage cache
  await ensurePersistenceLoaded();
  const stored = persistentCache[key];
  if (stored && Array.isArray(stored.urls) && Date.now() - stored.ts <= STORAGE_TTL_MS) {
    memoryCache.set(key, stored.urls);
    return stored.urls;
  }

  // 3) Single-flight deduplication
  if (inFlight.has(key)) return inFlight.get(key) as Promise<string[]>;

  const promise = (async (): Promise<string[]> => {
    const candidates: ResolvedImageCandidate[] = [];
    const seenUrls = new Set<string>();

    const pushCandidate = (url: string | null | undefined, source: ImageResolutionTier) => {
      const cleaned = cleanImageUrl(url);
      if (!cleaned || seenUrls.has(cleaned)) return;
      seenUrls.add(cleaned);
      candidates.push({ url: cleaned, source });
    };

    const release = await acquireSlot();
    try {
      // Tier 0: Direct OSM / Wikidata / Commons metadata tags
      const directHits = await fetchTier0DirectMetadata(subject);
      for (const u of directHits) pushCandidate(u, 'osm_direct');

      const category = inferPrimaryCategory(subject);
      const localVenueWithSite = isLocalPoiCategory(category) && Boolean(subject.website);

      // For local venues (restaurants, cafes, hotels, schools) that have an official
      // website, prefer their own og:image first so we get their exact venue photo.
      if (localVenueWithSite && candidates.length < TARGET_CANDIDATES) {
        pushCandidate(await fetchWebsiteOgImage(subject), 'website_og');
      }

      // Tier 1: Unsplash API (free tier when key is present — iconic landmarks/cities)
      if (candidates.length < TARGET_CANDIDATES) {
        const unsplashHits = await fetchUnsplashImage(subject);
        for (const u of unsplashHits) pushCandidate(u, 'unsplash');
      }

      // Tier 2: Exact Wikipedia / Wikidata entity photo (parks, museums, schools, landmarks)
      if (candidates.length < TARGET_CANDIDATES) {
        pushCandidate(await fetchWikipediaEntityImage(subject), 'wikidata_wikipedia');
      }

      // Tier 3: Official place website og:image (for non-local POIs with a website)
      if (!localVenueWithSite && candidates.length < TARGET_CANDIDATES && subject.website) {
        pushCandidate(await fetchWebsiteOgImage(subject), 'website_og');
      }

      // Tier 4: Wikimedia Commons (GPS-verified search + tight-radius geosearch)
      if (candidates.length < TARGET_CANDIDATES) {
        pushCandidate(await fetchCommonsImage(subject), 'wikimedia_commons');
      }

      // Tier 5: Pexels API exact place match (alt-text verified)
      if (candidates.length < TARGET_CANDIDATES) {
        const pexelsExact = await fetchPexelsExactImage(subject);
        for (const u of pexelsExact) pushCandidate(u, 'pexels_exact');
      }

      // Tier 6: Street-level geo-imagery (Mapillary v4 → keyless Panoramax)
      if (candidates.length < TARGET_CANDIDATES) {
        pushCandidate(await fetchMapillaryStreetImage(subject), 'mapillary');
      }
      if (candidates.length < TARGET_CANDIDATES) {
        pushCandidate(await fetchPanoramaxStreetImage(subject), 'panoramax');
      }

      // Tier 7a: Openverse CC photos (keyless, name-token & hotlink-safe)
      if (candidates.length < TARGET_CANDIDATES) {
        pushCandidate(await fetchOpenverseImage(subject), 'openverse');
      }

      // Optional opt-in Google Places photo (OFF by default for $0 guarantee)
      if (candidates.length === 0) {
        pushCandidate(await fetchGooglePlacesPhoto(subject), 'google_places');
      }

      // Tier 7b: Category-accurate Pexels real photo (only if NO exact/geo photo exists anywhere)
      if (candidates.length === 0) {
        pushCandidate(await fetchPexelsCategoryPhoto(subject), 'pexels_category');
      }
    } finally {
      release();
    }

    const urls = candidates.map((c) => c.url);
    memoryCache.set(key, urls);
    if (urls.length > 0) {
      persistentCache[key] = {
        urls,
        sources: candidates.map((c) => c.source),
        ts: Date.now(),
      };
    } else {
      delete persistentCache[key];
    }
    schedulePersist();
    return urls;
  })();

  inFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlight.delete(key);
  }
}

/** Convenience wrapper returning the primary resolved URL (or null). */
export async function resolveImageUrl(subject: ImageSubject): Promise<string | null> {
  const candidates = await resolveImageCandidates(subject);
  return candidates[0] ?? null;
}

/* ── Helpers to attach resolved candidates onto domain models ───────────────── */

function subjectFromDestination(dest: Destination): ImageSubject {
  const d = dest as any;
  return {
    name: dest.name,
    city: dest.city,
    country: dest.country,
    categories: dest.categories,
    category: d.primaryCategory || dest.categories?.[0],
    website: d.website,
    wikidata: d.metadata?.wikidata,
    wikipedia: d.metadata?.wikipedia,
    wikimediaCommons: d.metadata?.wikimediaCommons,
    directImage: d.metadata?.directImage,
    coordinates: dest.coordinates,
  };
}

function subjectFromNearby(item: NearbyItem): ImageSubject {
  const i = item as any;
  return {
    name: item.name,
    country: item.country,
    type: item.type,
    category: item.type,
    categories: item.tags,
    website: item.website,
    wikidata: i.metadata?.wikidata,
    wikipedia: i.metadata?.wikipedia,
    wikimediaCommons: i.metadata?.wikimediaCommons,
    directImage: i.metadata?.directImage,
    coordinates: item.coordinates,
  };
}

function applyCandidatesToDestination(dest: Destination, urls: string[]): void {
  if (!dest || !urls.length) return;
  const existing = Array.isArray(dest.images) ? dest.images : [];
  const existingUrls = new Set(existing.map((im) => im?.url).filter(Boolean));
  const additions = urls
    .filter((u) => !existingUrls.has(u))
    .map((url) => ({ url, caption: '', credit: '' }));
  if (existing.length === 0) {
    dest.images = additions;
  } else if (additions.length > 0) {
    dest.images = [...existing, ...additions];
  }
}

/* ── Concurrency-limited pool ───────────────────────────────────────────────── */

async function runPool<T>(
  items: T[],
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (!items.length) return;
  let cursor = 0;
  const workerCount = Math.min(CONCURRENCY_LIMIT, items.length);

  const run = async (): Promise<void> => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      try {
        await worker(item);
      } catch {
        // never let one failing destination halt the rest
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => run()));
}

/* ── Public enrichment API ─────────────────────────────────────────────────── */

/**
 * Fill accurate candidate images for every Destination missing one (or with
 * only a single image so runtime failover has a backup).
 */
export async function enrichDestinations(
  destinations: Destination[]
): Promise<Destination[]> {
  if (!isRemoteImageEnrichmentEnabled()) return destinations;

  const missing = (destinations || []).filter(
    (d) => d && !hasUsableUrl(d.images?.[0]?.url)
  );
  if (!missing.length) return destinations;

  await runPool(missing, async (d) => {
    const urls = await resolveImageCandidates(subjectFromDestination(d));
    if (urls.length > 0) applyCandidatesToDestination(d, urls);
  });

  return destinations;
}

/** Enrich the destination inside each weekend escape. */
export async function enrichWeekendEscapes(
  escapes: WeekendEscape[]
): Promise<WeekendEscape[]> {
  if (!isRemoteImageEnrichmentEnabled()) return escapes;

  const missing = (escapes || []).filter(
    (e) => e?.destination && !hasUsableUrl(e.destination.images?.[0]?.url)
  );
  if (!missing.length) return escapes;

  await runPool(missing, async (e) => {
    const urls = await resolveImageCandidates(subjectFromDestination(e.destination));
    if (urls.length > 0) applyCandidatesToDestination(e.destination, urls);
  });

  return escapes;
}

/**
 * Ensure every NearbyItem has a primary `imageUrl` plus backup `imageUrls[]`
 * for runtime failover.
 */
export async function enrichNearbyItems(
  items: NearbyItem[]
): Promise<NearbyItem[]> {
  if (!isRemoteImageEnrichmentEnabled()) return items;

  const missing = (items || []).filter((i) => i && !hasUsableUrl(i.imageUrl));
  if (!missing.length) return items;

  await runPool(missing, async (i) => {
    const urls = await resolveImageCandidates(subjectFromNearby(i));
    if (urls.length > 0) {
      i.imageUrl = urls[0];
      (i as any).imageUrls = urls;
    }
  });

  return items;
}

/**
 * One-shot enrichment of every Explore home-screen section.
 * Best-effort and non-blocking.
 */
export async function enrichExploreSections(input: {
  trending?: Destination[];
  popular?: Destination[];
  weekendEscapes?: WeekendEscape[];
  nearby?: NearbyItem[];
}): Promise<void> {
  const jobs: Array<Promise<unknown>> = [];
  if (input.trending?.length) jobs.push(enrichDestinations(input.trending));
  if (input.popular?.length) jobs.push(enrichDestinations(input.popular));
  if (input.weekendEscapes?.length) {
    jobs.push(enrichWeekendEscapes(input.weekendEscapes));
  }
  if (input.nearby?.length) jobs.push(enrichNearbyItems(input.nearby));
  await Promise.all(jobs);
}
