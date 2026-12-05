/**
 * AIDiscoveryEngine.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Main AI Discovery engine - the orchestrator for the complete pipeline.
 *
 * Pipeline:
 *   1. Build user context from all data sources
 *   2. Gather verified candidate data from providers
 *   3. Score candidates with personalization
 *   4. Try Gemini for reasoning/ranking (non-blocking)
 *   5. Rank candidates using weighted system
 *   6. Assign to discovery sections
 *   7. Cache and return feed
 *
 * Fallback hierarchy:
 *   Cached AI recommendations
 *     → Previously generated recommendations
 *       → Personalized real-data ranking (no AI)
 *         → Trending/nearby real data
 *           → Firestore fallback
 *
 * Never shows fake AI content when Gemini fails.
 * Clearly distinguishes AI-generated reasoning from ordinary ranked recommendations.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { exploreDiscoverAI } from '@/src/firebase/callables';
import { withTimeout, PROVIDER_TIMEOUTS } from '@/src/modules/explore/utils/withTimeout';
import { DiscoveryContextBuilder } from './DiscoveryContextBuilder';
import { DiscoveryCandidateService } from './DiscoveryCandidateService';
import { DiscoveryPersonalizationService } from './DiscoveryPersonalizationService';
import { DiscoveryRankingService } from './DiscoveryRankingService';
import { DiscoveryCacheService } from './DiscoveryCacheService';
import { OperatorAvailabilityService } from './OperatorAvailabilityService';
import type {
  DiscoveryFeed,
  DiscoveryOptions,
  DiscoveryUserContext,
  DiscoveryCandidate,
  AIRecommendation,
  DiscoverySection,
  DiscoverySectionType,
  GeminiDiscoveryResponse,
  DiscoveryError,
} from './types';

/* ── Section config ─────────────────────────────────────────────────────────── */

const SECTION_CONFIG: Record<DiscoverySectionType, { title: string; subtitle: string }> = {
  for_you: { title: 'For You', subtitle: 'Personalized recommendations based on your preferences' },
  near_you: { title: 'Near You', subtitle: 'Experiences close to your current location' },
  this_weekend: { title: 'This Weekend', subtitle: 'Perfect for an upcoming short getaway' },
  hidden_gems: { title: 'Hidden Gems', subtitle: 'Less obvious but highly relevant experiences' },
  trending: { title: 'Trending', subtitle: 'Currently popular travel experiences' },
  because_you_like: { title: 'Because You Like...', subtitle: 'Recommendations based on your previous activity' },
  perfect_for_your_trip: { title: 'Perfect For Your Trip', subtitle: 'Related to your active or upcoming journey' },
  explore_something_new: { title: 'Explore Something New', subtitle: 'Step outside your usual travel style' },
};

/* ── Gemini Prompt Builder ──────────────────────────────────────────────────── */

// Dedicated `exploreDiscoverAI` callable allows up to 16,000 chars for userPrompt.
// Keep candidate list generous while never truncating the trailing JSON output schema.
const MAX_PROMPT_CANDIDATES = 24;
const MAX_PROMPT_CHARS = 12_000;

function buildGeminiPrompt(
  context: DiscoveryUserContext,
  candidates: DiscoveryCandidate[]
): string {
  const headerParts: string[] = [];

  headerParts.push(`You are TICS AI Discovery. Rank these VERIFIED travel experiences for this user. ONLY use candidates below. Never invent places.`);
  headerParts.push('');
  headerParts.push('RULES:');
  headerParts.push('1. Assign each to sections: for_you, near_you, this_weekend, hidden_gems, trending, because_you_like, perfect_for_your_trip, explore_something_new.');
  headerParts.push('2. Provide reason, relevanceScore (0-100), confidence (0-100).');
  headerParts.push('3. Return ONLY valid JSON. No markdown.');
  headerParts.push('');
  headerParts.push('USER CONTEXT:');
  if (context.name) headerParts.push(`- Name: ${context.name}`);
  if (context.currentCity) headerParts.push(`- City: ${context.currentCity}`);
  if (context.currentCountry) headerParts.push(`- Country: ${context.currentCountry}`);
  if (context.interests?.length) headerParts.push(`- Interests: ${context.interests.slice(0, 5).join(', ')}`);
  if (context.travelPreferences?.length) headerParts.push(`- Prefs: ${context.travelPreferences.slice(0, 5).join(', ')}`);
  if (context.preferredTravelStyles?.length) headerParts.push(`- Styles: ${context.preferredTravelStyles.slice(0, 5).join(', ')}`);
  if (context.savedPlaces?.length) headerParts.push(`- Saved: ${context.savedPlaces.slice(0, 5).join(', ')}`);
  if (context.previousTrips?.length) headerParts.push(`- Visited: ${context.previousTrips.slice(0, 5).join(', ')}`);
  if (context.activeTrip?.destination) headerParts.push(`- Active trip: ${context.activeTrip.destination}`);
  if (context.upcomingTrip?.to) headerParts.push(`- Upcoming: ${context.upcomingTrip.to}`);
  if (context.searchHistory?.length) headerParts.push(`- Searches: ${context.searchHistory.slice(0, 5).join(', ')}`);
  if (context.currentSeason) headerParts.push(`- Season: ${context.currentSeason}`);
  if (context.weather?.weatherMain) headerParts.push(`- Weather: ${context.weather.weatherMain} (${context.weather.tempC || '?'}°C)`);
  if (context.tripStage) headerParts.push(`- Trip stage: ${context.tripStage}`);
  headerParts.push(`- Preference: ${context.localVsRegionalVsInternational || 'mixed'}`);
  headerParts.push('');
  headerParts.push('CANDIDATES:');

  const footer =
    `\nOUTPUT (valid JSON only):\n` +
    `{"recommendations":[{"candidateId":"id","title":"exact title","type":"type","category":"category","reason":"1-2 sentence reason","bestTimeToVisit":"best time","bestFor":["weekend"],"relevanceScore":85,"confidence":90,"weatherSuitability":"any","tripTypeSuitability":["local"],"noveltyScore":60}],"sectionAssignments":{"for_you":["id1"],"near_you":["id2"],"this_weekend":["id3"],"hidden_gems":["id4"],"trending":["id5"],"because_you_like":["id6"],"perfect_for_your_trip":["id7"],"explore_something_new":["id8"]}}`;

  const headerStr = headerParts.join('\n');
  const candidateLines: string[] = [];
  let currentLength = headerStr.length + footer.length + 2;

  for (const candidate of candidates.slice(0, MAX_PROMPT_CANDIDATES)) {
    const distance = candidate.distanceKm !== undefined ? `${candidate.distanceKm.toFixed(1)}km` : '?';
    const line = `- ${candidate.id}|${candidate.title}|${candidate.type}|${candidate.category}|${distance}|${candidate.rating || 'N/A'}`;
    if (currentLength + line.length + 1 > MAX_PROMPT_CHARS) break;
    candidateLines.push(line);
    currentLength += line.length + 1;
  }

  return `${headerStr}\n${candidateLines.join('\n')}${footer}`;
}

/* ── Gemini Response Parser ─────────────────────────────────────────────────── */

function parseGeminiDiscoveryResponse(text: string): GeminiDiscoveryResponse | null {
  try {
    // Try direct JSON parse first
    return JSON.parse(text);
  } catch {
    // Try extracting from markdown code blocks
    const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) {
      try {
        return JSON.parse(jsonMatch[1]);
      } catch {}
    }
    // Try finding JSON object
    const objectMatch = text.match(/\{[\s\S]*"recommendations"[\s\S]*\}/);
    if (objectMatch) {
      try {
        return JSON.parse(objectMatch[0]);
      } catch {}
    }
  }
  return null;
}

/* ── AIDiscoveryEngine ──────────────────────────────────────────────────────── */

export const AIDiscoveryEngine = {
  /**
   * Main entry point: generate a personalized AI discovery feed.
   *
   * Strategy:
   *  1. Check cache → return immediately if fresh
   *  2. Build context + gather candidates in parallel
   *  3. Score candidates locally (always works)
   *  4. Try Gemini reasoning (non-blocking, may fail)
   *  5. Rank + assign sections
   *  6. Cache and return
   */
  async discover(options: DiscoveryOptions = {}): Promise<DiscoveryFeed> {
    const dedupKey = DiscoveryCacheService.buildDedupKey(options);

    return DiscoveryCacheService.dedupeRequest(dedupKey, async () => {
      const startTime = Date.now();

      // ── 1. Build user context ────────────────────────────────────────────
      const context = await DiscoveryContextBuilder.buildContext({
        userId: options.userId,
        location: options.location,
      });

      // ── 2. Gather candidate data + warm verified operator index in parallel
      const [{ candidates, providersUsed, errors }] = await Promise.all([
        DiscoveryCandidateService.gatherCandidates({
          location: options.location,
          userId: options.userId,
        }),
        OperatorAvailabilityService.warmIndex(),
      ]);

      // Attach verified operator counts to candidates
      for (const candidate of candidates) {
        const opCount = OperatorAvailabilityService.countForPlace(
          candidate.title,
          candidate.destination?.country,
        );
        if (opCount > 0) candidate.verifiedOperatorCount = opCount;
      }

      // ── 3. Load personalization preferences ──────────────────────────────
      const preferences = await DiscoveryPersonalizationService.getPreferences(options.userId);

      // ── 4. Score candidates with personalization ─────────────────────────
      const personalScores = new Map<string, number>();
      for (const candidate of candidates) {
        const score = DiscoveryPersonalizationService.scoreCandidateForUser(candidate, context, preferences);
        personalScores.set(candidate.id, score);
      }

      // ── 5. Try Gemini for AI reasoning (non-blocking, may fail) ──────────
      let geminiResult: GeminiDiscoveryResponse | null = null;
      let geminiFailed = false;

      if (candidates.length > 0) {
        try {
          const prompt = buildGeminiPrompt(context, candidates);
          const geminiResponse = await withTimeout(
            exploreDiscoverAI({
              systemPrompt: 'You are TICS AI Discovery. Reason over the candidate list and produce structured JSON output only.',
              userPrompt: prompt,
              maxOutputTokens: 1400,
              temperature: 0.4,
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  recommendations: {
                    type: 'ARRAY',
                    items: {
                      type: 'OBJECT',
                      properties: {
                        candidateId: { type: 'STRING' },
                        title: { type: 'STRING' },
                        type: { type: 'STRING' },
                        category: { type: 'STRING' },
                        reason: { type: 'STRING' },
                        bestTimeToVisit: { type: 'STRING' },
                        bestFor: { type: 'ARRAY', items: { type: 'STRING' } },
                        relevanceScore: { type: 'NUMBER' },
                        confidence: { type: 'NUMBER' },
                        weatherSuitability: { type: 'STRING' },
                        tripTypeSuitability: { type: 'ARRAY', items: { type: 'STRING' } },
                        noveltyScore: { type: 'NUMBER' },
                      },
                      required: ['candidateId', 'reason', 'relevanceScore'],
                    },
                  },
                  sectionAssignments: {
                    type: 'OBJECT',
                    properties: {
                      for_you: { type: 'ARRAY', items: { type: 'STRING' } },
                      near_you: { type: 'ARRAY', items: { type: 'STRING' } },
                      this_weekend: { type: 'ARRAY', items: { type: 'STRING' } },
                      hidden_gems: { type: 'ARRAY', items: { type: 'STRING' } },
                      trending: { type: 'ARRAY', items: { type: 'STRING' } },
                      because_you_like: { type: 'ARRAY', items: { type: 'STRING' } },
                      perfect_for_your_trip: { type: 'ARRAY', items: { type: 'STRING' } },
                      explore_something_new: { type: 'ARRAY', items: { type: 'STRING' } },
                    },
                  },
                },
                required: ['recommendations'],
              },
            }),
            PROVIDER_TIMEOUTS.GEMINI + 5000,
            'gemini_discovery'
          );

          if (geminiResponse?.text) {
            geminiResult = parseGeminiDiscoveryResponse(geminiResponse.text);
          }
        } catch (err) {
          geminiFailed = true;
          console.warn('[AIDiscoveryEngine] Gemini reasoning failed (continuing with rule-based ranking):', err);
          errors.push('Gemini unavailable - using rule-based ranking');
        }
      }

      // ── 6. Rank candidates using weighted system ─────────────────────────
      const ranked = DiscoveryRankingService.rankCandidates(candidates, context, personalScores);

      // ── 7. Apply Gemini reasoning if available ───────────────────────────
      let finalRecommendations = ranked;
      if (geminiResult?.recommendations?.length) {
        finalRecommendations = this.applyGeminiReasoning(ranked, geminiResult);
      }

      // ── 8. Assign to sections (honoring valid Gemini sectionAssignments first,
      //       then filling remaining sections deterministically) ───────────────
      const ruleSectionMap = DiscoveryRankingService.assignToSections(finalRecommendations, context);
      const sectionMap: Record<string, AIRecommendation[]> = {};
      const recById = new Map(finalRecommendations.map((r) => [r.id, r]));
      const assignedByGemini = new Set<string>();

      if (geminiResult?.sectionAssignments) {
        for (const [secKey, ids] of Object.entries(geminiResult.sectionAssignments)) {
          if (!SECTION_CONFIG[secKey as DiscoverySectionType] || !Array.isArray(ids)) continue;
          const validRecs: AIRecommendation[] = [];
          for (const id of ids) {
            const rec = recById.get(id);
            if (rec && !assignedByGemini.has(id)) {
              validRecs.push(rec);
              assignedByGemini.add(id);
            }
          }
          if (validRecs.length > 0) {
            sectionMap[secKey] = validRecs;
          }
        }
      }

      // Merge deterministic sections for any remaining candidates/sections
      for (const [secKey, recs] of Object.entries(ruleSectionMap)) {
        const existing = sectionMap[secKey] ?? [];
        const existingIds = new Set(existing.map((r) => r.id));
        const additions = recs.filter((r) => !assignedByGemini.has(r.id) && !existingIds.has(r.id));
        const merged = [...existing, ...additions].slice(0, 8);
        if (merged.length > 0) {
          sectionMap[secKey] = merged;
        }
      }

      // ── 9. Build section objects ──────────────────────────────────────────
      const candidateById = new Map(candidates.map((c) => [c.id, c]));
      const sections: DiscoverySection[] = [];
      for (const [type, recommendations] of Object.entries(sectionMap)) {
        const sectionType = type as DiscoverySectionType;
        const config = SECTION_CONFIG[sectionType];
        if (!config || recommendations.length === 0) continue;

        // Ensure every recommendation has a personalized reason (preserving Gemini's if present)
        const withReasons = recommendations.map((rec) => {
          if (rec.isAIReasoned && rec.reason) return rec;
          const candidate = candidateById.get(rec.id);
          const reason = candidate
            ? DiscoveryPersonalizationService.generateReason(candidate, context, preferences, rec.relevanceScore)
            : rec.reason || 'Recommended for your travel profile';
          return { ...rec, reason };
        });

        sections.push({
          id: `${sectionType}_${Date.now()}`,
          type: sectionType,
          title: config.title,
          subtitle: config.subtitle,
          recommendations: withReasons,
          source: geminiResult ? 'ai' : 'ranked',
          generatedAt: Date.now(),
        });
      }

      // ── 10. Build the final feed ─────────────────────────────────────────
      const feed: DiscoveryFeed = {
        sections,
        generatedAt: Date.now(),
        source: geminiResult ? 'ai' : 'ranked',
        context,
        providersUsed,
        errors,
        isStale: false,
      };

      // ── 11. Cache the feed ───────────────────────────────────────────────
      await DiscoveryCacheService.set(feed, options);

      const elapsed = Date.now() - startTime;
      const aiMode = geminiResult ? 'AI reasoning' : geminiFailed ? 'rule-based (Gemini failed)' : 'rule-based';
      console.log(`[AIDiscoveryEngine] Generated discovery feed in ${elapsed}ms (${aiMode})`);
      console.log(`[AIDiscoveryEngine] ${sections.length} sections, ${finalRecommendations.length} total recommendations`);
      console.log(`[AIDiscoveryEngine] Providers: ${providersUsed.join(', ')}`);

      return feed;
    });
  },

  /**
   * Apply Gemini reasoning scores to ranked recommendations.
   */
  applyGeminiReasoning(
    recommendations: AIRecommendation[],
    geminiResult: GeminiDiscoveryResponse
  ): AIRecommendation[] {
    const geminiMap = new Map(
      geminiResult.recommendations?.map((r) => [r.candidateId, r]) || []
    );

    return recommendations.map((rec) => {
      const geminiRec = geminiMap.get(rec.id);
      if (!geminiRec) return rec;

      return {
        ...rec,
        reason: geminiRec.reason || rec.reason,
        bestTimeToVisit: geminiRec.bestTimeToVisit || rec.bestTimeToVisit,
        bestFor: geminiRec.bestFor || rec.bestFor,
        relevanceScore: geminiRec.relevanceScore || rec.relevanceScore,
        confidence: geminiRec.confidence || rec.confidence,
        isAIReasoned: true,
        weatherSuitability: geminiRec.weatherSuitability || rec.weatherSuitability,
        tripTypeSuitability: geminiRec.tripTypeSuitability || rec.tripTypeSuitability,
        noveltyScore: geminiRec.noveltyScore || rec.noveltyScore,
      };
    });
  },

  /**
   * Refresh an existing feed in the background.
   * Returns old feed immediately, then updates cache when new one is ready.
   */
  async refreshInBackground(
    options: DiscoveryOptions,
    onNewFeed?: (feed: DiscoveryFeed) => void
  ): Promise<DiscoveryFeed> {
    // First, try to get cached feed for immediate rendering
    const cached = await DiscoveryCacheService.getImmediate(options);
    if (cached) {
      // Fire background refresh
      DiscoveryCacheService.dedupeRequest(
        `${DiscoveryCacheService.buildDedupKey(options)}_bg`,
        async () => {
          const fresh = await this.discover({ ...options, forceRefresh: true });
          if (onNewFeed) onNewFeed(fresh);
          return fresh;
        }
      ).catch(() => {});
      return cached;
    }

    // No cache - wait for fresh discovery
    return this.discover(options);
  },
};

/* ── Error helper ───────────────────────────────────────────────────────────── */

export function createDiscoveryError(code: DiscoveryError['code'], message: string, retryable = true): DiscoveryError {
  return { code, message, retryable };
}