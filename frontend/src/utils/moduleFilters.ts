/**
 * moduleFilters.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Pure, deterministic filtering, sorting, deduplication, staleness, score
 * normalization, and cross-screen consistency helpers shared by:
 *   - Explore (Search, Categories, Events, Weekend Escapes)
 *   - Alerts & Disruptions
 *   - Recommendations (Trip Smart Recommendations & Personalized Destinations)
 *   - Trip Recovery
 *
 * Keeping this logic pure ensures 100% unit-testability and prevents screens
 * from diverging on risk thresholds, score interpretation, or filter behavior.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/* ── Shared Helpers ────────────────────────────────────────────────────────── */

export function toMillis(ts: any): number | null {
  if (!ts) return null;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (ts instanceof Date) return Number.isFinite(ts.getTime()) ? ts.getTime() : null;
  if (typeof ts?.toDate === 'function') {
    const d = ts.toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d.getTime() : null;
  }
  if (typeof ts?.seconds === 'number') return ts.seconds * 1000;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function formatRelativeFreshness(ts: any, nowMs = Date.now()): string | null {
  const ms = toMillis(ts);
  if (ms == null) return null;
  const diffMin = Math.max(0, Math.round((nowMs - ms) / 60_000));
  if (diffMin < 1) return 'Updated just now';
  if (diffMin < 60) return `Updated ${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `Updated ${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return `Updated ${diffDay}d ago`;
}

/**
 * Canonical weather risk classification shared across Alerts, Recommendations,
 * and Recovery (aligned with firebase/functions/src/domain/riskAssessment.ts).
 */
export function classifyWeatherRisk(riskScore: number): {
  level: 'severe' | 'moderate' | 'mild' | 'low';
  label: string;
  color: string;
} {
  const clamped = Math.max(0, Math.min(10, Number.isFinite(riskScore) ? riskScore : 0));
  if (clamped >= 7) return { level: 'severe', label: 'Severe', color: '#EF4444' };
  if (clamped >= 4) return { level: 'moderate', label: 'Moderate', color: '#F59E0B' };
  if (clamped >= 2) return { level: 'mild', label: 'Mild', color: '#3B82F6' };
  return { level: 'low', label: 'Low', color: '#22C55E' };
}

/* ── Alerts Filtering, Deduplication & Accuracy ────────────────────────────── */

export interface AlertLike {
  id: string;
  tripId: string;
  category?: string;
  severity: 'critical' | 'warning' | 'info' | 'low';
  title: string;
  message: string;
  recommendation?: string;
  source?: string;
  active: boolean;
  read: boolean;
  createdAt?: any;
  updatedAt?: any;
  expiresAt?: any;
}

export type AlertStatusFilter = 'all' | 'active' | 'unread' | 'resolved';
export type AlertSeverityFilter = 'all' | 'critical' | 'warning' | 'info';
export type AlertCategoryFilter = 'all' | 'flight' | 'weather' | 'transport' | 'general';
export type AlertSortOption = 'newest' | 'severity';

const SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  warning: 1,
  info: 2,
  low: 3,
};

export function isAlertExpired(alert: AlertLike, nowMs = Date.now()): boolean {
  const exp = toMillis(alert.expiresAt);
  return exp != null && exp <= nowMs;
}

export function isAlertEffectivelyActive(
  alert: AlertLike,
  tripEnded = false,
  nowMs = Date.now(),
): boolean {
  if (tripEnded) return false;
  if (!alert.active) return false;
  if (isAlertExpired(alert, nowMs)) return false;
  return true;
}

export function isAlertStale(
  alert: AlertLike,
  staleThresholdMs = 6 * 60 * 60 * 1000,
  nowMs = Date.now(),
): boolean {
  const updated = toMillis(alert.updatedAt) ?? toMillis(alert.createdAt);
  if (updated == null) return false;
  return nowMs - updated > staleThresholdMs;
}

export function normalizeAlertCategory(category?: string): Exclude<AlertCategoryFilter, 'all'> {
  const c = (category || 'general').toLowerCase();
  if (['flight', 'gate', 'boarding', 'check_in', 'baggage'].includes(c)) return 'flight';
  if (c === 'weather') return 'weather';
  if (c === 'transport') return 'transport';
  return 'general';
}

/**
 * Deduplicate alerts that share the same trip, normalized category, severity,
 * and title — keeping the newest record while preserving unread/active flags.
 */
export function dedupeAlerts<T extends AlertLike>(alerts: T[]): T[] {
  const sorted = [...alerts].sort((a, b) => {
    const tb = toMillis(b.updatedAt) ?? toMillis(b.createdAt) ?? 0;
    const ta = toMillis(a.updatedAt) ?? toMillis(a.createdAt) ?? 0;
    return tb - ta;
  });

  const seen = new Set<string>();
  const out: T[] = [];
  for (const a of sorted) {
    const key = [
      a.tripId,
      normalizeAlertCategory(a.category),
      a.severity,
      (a.title || '').trim().toLowerCase(),
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

export function filterAndSortAlerts<T extends AlertLike>(
  alerts: T[],
  opts: {
    status?: AlertStatusFilter;
    severity?: AlertSeverityFilter;
    category?: AlertCategoryFilter;
    sort?: AlertSortOption;
    tripEnded?: boolean;
    nowMs?: number;
  } = {},
): T[] {
  const {
    status = 'all',
    severity = 'all',
    category = 'all',
    sort = 'severity',
    tripEnded = false,
    nowMs = Date.now(),
  } = opts;

  const unique = dedupeAlerts(alerts);

  const filtered = unique.filter((a) => {
    const effectiveActive = isAlertEffectivelyActive(a, tripEnded, nowMs);

    if (status === 'active' && !effectiveActive) return false;
    if (status === 'unread' && a.read) return false;
    if (status === 'resolved' && effectiveActive) return false;

    if (severity !== 'all') {
      if (severity === 'info') {
        if (a.severity !== 'info' && a.severity !== 'low') return false;
      } else if (a.severity !== severity) {
        return false;
      }
    }

    if (category !== 'all' && normalizeAlertCategory(a.category) !== category) {
      return false;
    }

    return true;
  });

  return filtered.sort((a, b) => {
    const activeA = isAlertEffectivelyActive(a, tripEnded, nowMs) ? 0 : 1;
    const activeB = isAlertEffectivelyActive(b, tripEnded, nowMs) ? 0 : 1;
    if (activeA !== activeB) return activeA - activeB;

    if (sort === 'severity') {
      const sevDiff = (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3);
      if (sevDiff !== 0) return sevDiff;
    }
    const tb = toMillis(b.updatedAt) ?? toMillis(b.createdAt) ?? 0;
    const ta = toMillis(a.updatedAt) ?? toMillis(a.createdAt) ?? 0;
    return tb - ta;
  });
}

/* ── Recommendations Filtering, Scoring & Sorting ──────────────────────────── */

export interface RecommendationLike {
  id: string;
  tripId?: string;
  title?: string;
  kind: string;
  urgency?: 'high' | 'medium' | 'low';
  confidenceScore?: number;
  expiresAt?: any;
  createdAt?: any;
}

export type RecTabId = 'all' | 'weather' | 'flight' | 'timing' | 'tips';
export type RecSortOption = 'priority' | 'confidence' | 'newest';

const REC_TAB_KINDS: Record<RecTabId, string[]> = {
  all: [],
  weather: ['weather_advisory'],
  flight: ['action', 'alternative_flight'],
  timing: ['time_optimization', 'transport'],
  tips: ['smart_tip', 'alternative_route'],
};

const URGENCY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

export function isRecommendationExpired(rec: RecommendationLike, nowMs = Date.now()): boolean {
  const exp = toMillis(rec.expiresAt);
  return exp != null && exp <= nowMs;
}

/**
 * Deduplicate recommendations that share the same trip, kind, and normalized
 * title — keeping the newest record so repeated monitoring cycles never stack
 * duplicate cards.
 */
export function dedupeRecommendations<T extends RecommendationLike>(items: T[]): T[] {
  const sorted = [...items].sort(
    (a, b) => (toMillis(b.createdAt) ?? 0) - (toMillis(a.createdAt) ?? 0),
  );

  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of sorted) {
    const titleKey = (item.title || '').trim().toLowerCase();
    const key = titleKey
      ? [item.tripId ?? '', item.kind, titleKey].join('|')
      : item.id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function countRecommendationsByTab<T extends RecommendationLike>(
  items: T[],
  opts: { dismissedIds?: Set<string>; nowMs?: number } = {},
): Record<RecTabId, number> {
  const active = filterAndSortRecommendations(items, {
    tab: 'all',
    dismissedIds: opts.dismissedIds,
    nowMs: opts.nowMs,
  });
  return {
    all: active.length,
    weather: active.filter((r) => REC_TAB_KINDS.weather.includes(r.kind)).length,
    flight: active.filter((r) => REC_TAB_KINDS.flight.includes(r.kind)).length,
    timing: active.filter((r) => REC_TAB_KINDS.timing.includes(r.kind)).length,
    tips: active.filter((r) => REC_TAB_KINDS.tips.includes(r.kind)).length,
  };
}

export function filterAndSortRecommendations<T extends RecommendationLike>(
  items: T[],
  opts: {
    tab?: RecTabId;
    sort?: RecSortOption;
    dismissedIds?: Set<string>;
    nowMs?: number;
  } = {},
): T[] {
  const { tab = 'all', sort = 'priority', dismissedIds, nowMs = Date.now() } = opts;
  const kinds = REC_TAB_KINDS[tab] ?? [];

  const unique = dedupeRecommendations(items);
  const filtered = unique.filter((item) => {
    if (dismissedIds?.has(item.id)) return false;
    if (isRecommendationExpired(item, nowMs)) return false;
    if (kinds.length > 0 && !kinds.includes(item.kind)) return false;
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sort === 'confidence') {
      return (b.confidenceScore ?? 0) - (a.confidenceScore ?? 0);
    }
    if (sort === 'newest') {
      return (toMillis(b.createdAt) ?? 0) - (toMillis(a.createdAt) ?? 0);
    }
    const urgDiff = (URGENCY_RANK[a.urgency ?? 'low'] ?? 2) - (URGENCY_RANK[b.urgency ?? 'low'] ?? 2);
    if (urgDiff !== 0) return urgDiff;
    return (b.confidenceScore ?? 0) - (a.confidenceScore ?? 0);
  });
}

/**
 * Convert raw backend destination recommendation score (historically 0–145 max
 * across proximity + similarity + season + weather + geminiRanking + budget)
 * into an honest, bounded 0–100% match percentage.
 */
export function normalizeDestinationMatchPercent(
  score: number,
  breakdown?: {
    proximity?: number;
    similarity?: number;
    season?: number;
    weather?: number;
    geminiRanking?: number;
    budget?: number;
  } | null,
): number {
  if (!Number.isFinite(score) || score <= 0) return 0;
  const hasBudget = (breakdown?.budget ?? 0) > 0;
  // Backend max weights: proximity(25)+similarity(25)+season(20)+weather(20)+gemini(20)+budget(15) = 125 (or 110 without budget)
  const theoreticalMax = hasBudget ? 125 : 110;
  return Math.max(1, Math.min(100, Math.round((score / theoreticalMax) * 100)));
}

/* ── Explore Search, Category, Events & Weekend Escapes Filters ────────────── */

export interface SearchResultLike {
  id: string;
  type: 'destination' | 'event' | 'place' | string;
  name: string;
  rating?: number;
  city?: string;
  country?: string;
}

export type SearchTypeFilter = 'all' | 'destination' | 'event';
export type SearchSortOption = 'relevance' | 'rating' | 'name';

export function filterAndSortSearchResults<T extends SearchResultLike>(
  results: T[],
  opts: { typeFilter?: SearchTypeFilter; sortBy?: SearchSortOption } = {},
): T[] {
  const { typeFilter = 'all', sortBy = 'relevance' } = opts;
  const filtered = results.filter((r) => {
    if (typeFilter === 'all') return true;
    if (typeFilter === 'event') return r.type === 'event';
    return r.type !== 'event';
  });

  if (sortBy === 'relevance') return filtered;
  return [...filtered].sort((a, b) => {
    if (sortBy === 'rating') return (b.rating ?? 0) - (a.rating ?? 0);
    return (a.name || '').localeCompare(b.name || '');
  });
}

export interface DestinationLike {
  id: string;
  name: string;
  rating?: number;
  popularity?: number;
  country?: string;
  city?: string;
}

export type DestinationSortOption = 'popularity' | 'rating' | 'name';

export function filterAndSortDestinations<T extends DestinationLike>(
  destinations: T[],
  opts: { sortBy?: DestinationSortOption; minRating?: number; searchQuery?: string } = {},
): T[] {
  const { sortBy = 'popularity', minRating = 0, searchQuery = '' } = opts;
  const q = searchQuery.trim().toLowerCase();

  const filtered = destinations.filter((d) => {
    if (minRating > 0 && (d.rating ?? 0) < minRating) return false;
    if (q) {
      const hay = [d.name, d.city, d.country].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sortBy === 'rating') return (b.rating ?? 0) - (a.rating ?? 0);
    if (sortBy === 'name') return (a.name || '').localeCompare(b.name || '');
    return (b.popularity ?? 0) - (a.popularity ?? 0);
  });
}

/* ── Recovery Consistency Helpers ──────────────────────────────────────────── */

export interface RecoveryLiveCheckInput {
  planDisruptionType: string;
  planStatus: string;
  flightStatus?: string | null;
  delayMinutes?: number | null;
  weatherRiskScore?: number | null;
}

/**
 * Detect whether current live flight/weather monitoring contradicts an open
 * recovery plan (e.g., flight has landed/arrived or delay cleared), so the
 * recovery screen never silently contradicts live monitoring state.
 */
export function detectRecoveryLiveConflict(input: RecoveryLiveCheckInput): string | null {
  if (input.planStatus === 'completed' || input.planStatus === 'dismissed') return null;

  const fs = (input.flightStatus || '').toLowerCase();
  if (input.planDisruptionType === 'flight_delayed') {
    if (fs === 'landed' || fs === 'arrived') {
      return 'Live flight monitoring shows your flight has already landed. You can complete or dismiss this recovery plan.';
    }
    if (fs === 'cancelled' || fs === 'canceled') {
      return 'Live flight monitoring now reports a cancellation rather than a delay. Refresh to generate updated cancellation guidance.';
    }
    if (typeof input.delayMinutes === 'number' && input.delayMinutes <= 15 && fs === 'active') {
      return 'Live flight monitoring currently shows minimal or no delay. Verify with your airline before making changes.';
    }
  }

  if (input.planDisruptionType === 'flight_diverted') {
    if (fs === 'landed' || fs === 'arrived') {
      return 'Live flight monitoring shows your flight has landed. Confirm your arrival airport and complete or dismiss this plan.';
    }
  }

  if (input.planDisruptionType === 'weather_severe') {
    if (typeof input.weatherRiskScore === 'number' && input.weatherRiskScore < 4) {
      return 'Current weather risk has dropped to low/mild. Review before changing bookings.';
    }
  }

  return null;
}
