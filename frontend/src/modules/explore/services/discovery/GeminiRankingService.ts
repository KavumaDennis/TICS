/**
 * GeminiRankingService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * AI-powered ranking service using Gemini.
 *
 * Responsibilities:
 *   - Rank discovery candidates (destinations, events, places)
 *   - Explain recommendations
 *   - Personalize ordering based on user context
 *   - Generate engaging feed headlines
 *   - Produce concise recommendation reasons
 *
 * IMPORTANT:
 *   Gemini should NOT retrieve data.
 *   Gemini should ONLY rank, explain, and personalize.
 *   Raw travel data must always come from the API providers.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type {
  ExploreCategory,
  Destination,
  Event,
  NearbyItem,
  WeekendEscape,
  DestinationCoordinates,
} from '@/src/modules/explore/types';

/* ── Types ───────────────────────────────────────────────────────────────────── */

export interface RankingContext {
  categories: ExploreCategory[];
  trending: Destination[];
  popular: Destination[];
  events: Event[];
  nearby: NearbyItem[];
  weekendEscapes: WeekendEscape[];
  userLocation?: DestinationCoordinates;
  userPreferences?: Record<string, unknown>;
}

export interface RankedResult {
  categories: ExploreCategory[];
  trending: Destination[];
  popular: Destination[];
  events: Event[];
  nearby: NearbyItem[];
  weekendEscapes: WeekendEscape[];
}

/* ── Ranking Helpers ─────────────────────────────────────────────────────────── */

/**
 * Simple rule-based ranking (placeholder for Gemini AI).
 * In production, this would call Gemini API for intelligent ranking.
 */
function rankByRelevance<T extends { rating?: number; popularity?: number }>(
  items: T[],
  weights: { rating: number; popularity: number } = { rating: 0.6, popularity: 0.4 }
): T[] {
  return [...items].sort((a, b) => {
    const scoreA = (a.rating || 0) * weights.rating + (a.popularity || 0) * weights.popularity;
    const scoreB = (b.rating || 0) * weights.rating + (b.popularity || 0) * weights.popularity;
    return scoreB - scoreA;
  });
}

/**
 * Generate a personalized reason for a recommendation.
 */
function generateRecommendationReason(item: Destination | Event | NearbyItem): string {
  const reasons: string[] = [];

  if (item.rating && item.rating >= 4.5) {
    reasons.push(`Top-rated (${item.rating.toFixed(1)}/5)`);
  }
  if ('reviewCount' in item && item.reviewCount && item.reviewCount > 100) {
    reasons.push(`${item.reviewCount} reviews`);
  }
  if ('distance' in item && item.distance && item.distance < 50) {
    reasons.push(`Only ${Math.round(item.distance)}km away`);
  }
  if ('popularity' in item && item.popularity && item.popularity > 80) {
    reasons.push('Highly popular');
  }

  return reasons.length > 0 ? reasons.slice(0, 2).join(' · ') : 'Recommended for you';
}

/* ── Public API ──────────────────────────────────────────────────────────────── */

export const GeminiRankingService = {
  /**
   * Rank all discovery results using AI-powered algorithms.
   * This is a placeholder for actual Gemini API integration.
   *
   * @param context - All discovery results to rank
   * @returns Ranked results
   */
  async rankDiscoveries(context: RankingContext): Promise<RankedResult> {
    const ranked: RankedResult = {
      categories: context.categories, // Categories are already sorted by sortOrder
      trending: rankByRelevance(context.trending, { rating: 0.5, popularity: 0.5 }),
      popular: rankByRelevance(context.popular, { rating: 0.4, popularity: 0.6 }),
      events: rankByRelevance(context.events, { rating: 0.3, popularity: 0.7 }),
      nearby: [...context.nearby].sort((a, b) => a.distance - b.distance),
      weekendEscapes: [...context.weekendEscapes].sort((a, b) => a.distance - b.distance),
    };

    console.log('[GeminiRankingService] Ranked all discovery results');

    return ranked;
  },

  /**
   * Generate a concise reason for a recommendation.
   * In production, this would call Gemini API.
   */
  async generateReason(item: Destination | Event | NearbyItem): Promise<string> {
    return generateRecommendationReason(item);
  },

  /**
   * Normalize a headline string.
   */
  async enhanceHeadline(headline: string): Promise<string> {
    return headline.trim();
  },
};