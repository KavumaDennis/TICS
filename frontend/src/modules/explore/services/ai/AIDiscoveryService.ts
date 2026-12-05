/**
 * AIDiscoveryService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Core AI Discovery Service - the main entry point for AI-powered travel discovery.
 * Implements the full processing pipeline:
 *   User Prompt → Intent Detection → Entity Extraction → Travel Preference Analysis
 *   → Recommendation Generation → Destination Enrichment → Ranking → Journey Suggestions
 *
 * Architecture:
 *   AIDiscoveryService
 *   ├── IntentDetector
 *   ├── EntityExtractor
 *   ├── PromptBuilder
 *   ├── GeminiService (primary)
 *   ├── FallbackEngine (when AI unavailable)
 *   ├── AIDiscoveryCache
 *   └── ConversationManager
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { AIDiscoveryResponse, AIUserContext, AIDiscoveryOptions, AIDiscoveryError } from './types';
import type { TravelIntent, ExtractedEntities } from './types';
import { IntentDetector } from './IntentDetector';
import { EntityExtractor } from './EntityExtractor';
import { PromptBuilder } from './PromptBuilder';
import { GeminiService } from './GeminiService';
import { FallbackEngine } from './FallbackEngine';
import { AIDiscoveryCache } from './AIDiscoveryCache';
import { ConversationManager } from './ConversationManager';
import { FirestoreExploreRepository } from '../firestore/FirestoreExploreRepository';
import { DiscoveryCandidateService } from '../ai-discovery/DiscoveryCandidateService';
import { OperatorAvailabilityService } from '../ai-discovery/OperatorAvailabilityService';

/* ── Constants ──────────────────────────────────────────────────────────────── */

const MAX_RETRIES = 2;
const TIMEOUT_MS = 30000;
const DEBOUNCE_MS = 500;

/* ── Active request tracking for cancellation ───────────────────────────────── */

let activeRequestId: string | null = null;
let abortController: AbortController | null = null;

/* ── AIDiscoveryService ──────────────────────────────────────────────────────── */

export const AIDiscoveryService = {
  /**
   * Main entry point for AI-powered travel discovery.
   * Processes a natural language prompt through the full pipeline.
   */
  async discover(
    prompt: string,
    userContext?: AIUserContext,
    options: AIDiscoveryOptions = {}
  ): Promise<AIDiscoveryResponse> {
    const startTime = Date.now();
    const requestId = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Cancel any previous request
    this.cancelPreviousRequest();

    // Set this as the active request
    activeRequestId = requestId;
    abortController = new AbortController();

    try {
      // 1. Reuse existing conversationId for follow-ups or generate a new one
      const hasExistingConv = Boolean(options.conversationId && ConversationManager.get(options.conversationId));
      const conversationId = hasExistingConv
        ? options.conversationId!
        : ConversationManager.generateConversationId(options.userId);

      // 2. Detect if this is a follow-up question BEFORE mutating conversation history
      const isFollowUp = hasExistingConv && (Boolean(options.isFollowUp) || IntentDetector.isFollowUp(prompt));
      const conversationHistory = isFollowUp
        ? ConversationManager.getConversationHistory(conversationId)
        : '';

      // 3. Check cache first (skip cache for contextual follow-up turns)
      if (options.useCache !== false && !isFollowUp) {
        const cached = await AIDiscoveryCache.get(prompt, options.userId);
        if (cached) {
          console.log('[AIDiscoveryService] Cache hit for prompt:', prompt.substring(0, 50));
          return { ...cached, conversationId, source: 'cache' };
        }
      }

      // 4. Record user message in conversation
      ConversationManager.addUserMessage(conversationId, prompt);

      // 5. Detect intent
      const intent = IntentDetector.detectIntent(prompt);

      // 6. Extract entities
      const entities = EntityExtractor.extract(prompt);

      // 7. Load unified candidate pool (Firestore destinations + events + cached nearby places + verified operator counts)
      const allDestinations = await this.loadDestinations(options.location ?? userContext?.currentLocation, options.userId);
      const destinations = this.selectRelevantDestinations(
        allDestinations,
        prompt,
        intent,
        entities,
        userContext,
        isFollowUp ? ConversationManager.getLastRecommendations(conversationId) : undefined,
      );

      // 8. Build user context for personalization
      const aiUserContext: AIUserContext | undefined = userContext;

      // 9. Try Gemini AI first
      try {
        const response = await this.generateWithGemini(
          prompt,
          intent,
          entities,
          aiUserContext,
          destinations,
          isFollowUp,
          conversationHistory,
          conversationId,
          abortController.signal
        );

        // If Gemini returned 0 grounded matches, fall back to deterministic ranking
        if (!response.recommendations.length && destinations.length > 0) {
          throw new Error('EMPTY_GROUNDED_RESULTS');
        }

        // Update conversation context
        ConversationManager.updateContext(conversationId, intent, entities);
        ConversationManager.addAssistantMessage(
          conversationId,
          `Found ${response.recommendations.length} recommendations for you`,
          response.recommendations
        );

        // Cache non-follow-up responses
        if (!isFollowUp) {
          await AIDiscoveryCache.set(prompt, response, options.userId);
        }

        return response;
      } catch (geminiError) {
        console.warn('[AIDiscoveryService] Gemini failed, using fallback:', geminiError);

        // 10. Fallback to rule-based engine
        const fallbackResponse = await FallbackEngine.generateFallbackRecommendations(
          prompt,
          intent,
          entities,
          destinations,
          aiUserContext,
          conversationId
        );

        // Update conversation context
        ConversationManager.updateContext(conversationId, intent, entities);
        ConversationManager.addAssistantMessage(
          conversationId,
          `Found ${fallbackResponse.recommendations.length} recommendations for you (fallback mode)`,
          fallbackResponse.recommendations
        );

        return fallbackResponse;
      }
    } catch (error) {
      // Handle errors gracefully
      const errorResponse = this.handleError(error, prompt);
      throw errorResponse;
    } finally {
      if (activeRequestId === requestId) {
        activeRequestId = null;
        abortController = null;
      }
    }
  },

  /**
   * Pre-rank Firestore destinations by prompt keywords, detected intent,
   * extracted entities (location, country, style, budget), and prior turn
   * recommendations so Gemini receives the 30 most relevant candidates
   * instead of an arbitrary Firestore slice.
   */
  selectRelevantDestinations(
    destinations: any[],
    prompt: string,
    intent: TravelIntent,
    entities: ExtractedEntities,
    userContext?: AIUserContext,
    priorRecommendations?: Array<{ destination?: { name?: string } }>,
  ): any[] {
    if (destinations.length <= 30) return destinations;

    const lowerPrompt = prompt.toLowerCase();
    const tokens = lowerPrompt
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3);
    const priorNames = new Set(
      (priorRecommendations ?? [])
        .map((r) => r.destination?.name?.toLowerCase())
        .filter(Boolean) as string[],
    );
    const targetLoc = (entities.destination || entities.currentLocation || '').toLowerCase();
    const targetStyle = (entities.travelStyle || '').toLowerCase();

    const scored = destinations.map((d) => {
      let score = 0;
      const name = String(d.name ?? '').toLowerCase();
      const country = String(d.country ?? '').toLowerCase();
      const desc = String(d.description ?? '').toLowerCase();
      const cats = (d.categories || d.travelCategories || []).map((c: string) => String(c).toLowerCase());

      // Keep prior recommendations in context for follow-up questions
      if (priorNames.has(name)) score += 60;

      // Direct mention of destination or country in prompt or extracted entities
      if (targetLoc && (name.includes(targetLoc) || country.includes(targetLoc))) score += 50;
      if (name.length >= 3 && lowerPrompt.includes(name)) score += 45;
      if (country.length >= 3 && lowerPrompt.includes(country)) score += 35;

      // Travel style & category alignment
      if (targetStyle && (cats.some((c: string) => c.includes(targetStyle)) || desc.includes(targetStyle))) {
        score += 20;
      }

      // Prompt token overlap
      for (const tok of tokens) {
        if (name.includes(tok) || country.includes(tok)) score += 12;
        else if (cats.some((c: string) => c.includes(tok))) score += 10;
        else if (desc.includes(tok)) score += 4;
      }

      // Intent boost via FallbackEngine helper
      score += FallbackEngine.scoreByIntent(d, intent, []);
      if (entities.budget) score += FallbackEngine.scoreByBudget(d, entities, []);
      if (entities.season) score += FallbackEngine.scoreBySeason(d, entities, []);
      if (userContext) score += FallbackEngine.scoreByUserPreferences(d, userContext, []);

      // Quality tie-breaker
      score += ((d.rating || 0) / 5) * 8 + ((d.popularity || 0) / 100) * 4;

      return { d, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 30).map((s) => s.d);
  },

  /**
   * Generate recommendations using Gemini AI.
   */
  async generateWithGemini(
    prompt: string,
    intent: TravelIntent,
    entities: ExtractedEntities,
    userContext: AIUserContext | undefined,
    destinations: any[],
    isFollowUp: boolean,
    conversationHistory: string,
    conversationId: string,
    signal: AbortSignal
  ): Promise<AIDiscoveryResponse> {
    // Build dedicated system + user prompts (avoids duplicating system prompt inside userPrompt)
    const systemPrompt = PromptBuilder.buildSystemPrompt();
    const userPrompt = PromptBuilder.buildUserPrompt({
      prompt,
      intent,
      entities,
      userContext,
      destinations: destinations.map((d: any) => ({
        name: d.name,
        country: d.country,
        description: d.description,
        categories: d.categories || d.travelCategories,
        bestTimeToVisit: d.bestTimeToVisit,
        estimatedBudget: d.estimatedBudget,
        topAttractions: d.topAttractions,
      })),
      isFollowUp,
      conversationHistory: isFollowUp ? conversationHistory : undefined,
    });

    // Call Gemini with timeout
    const geminiResponse = await this.callGeminiWithTimeout(userPrompt, signal, systemPrompt);

    // Parse into structured response
    return GeminiService.parseAIDiscovery(
      geminiResponse,
      prompt,
      intent,
      entities,
      destinations,
      conversationId
    );
  },

  /**
   * Call Gemini with timeout support.
   */
  async callGeminiWithTimeout(
    prompt: string,
    signal: AbortSignal,
    systemPrompt?: string
  ): Promise<any> {
    return new Promise(async (resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('TIMEOUT'));
      }, TIMEOUT_MS);

      // Check if aborted
      if (signal.aborted) {
        clearTimeout(timeout);
        reject(new Error('CANCELLED'));
        return;
      }

      try {
        const result = await GeminiService.callGemini(prompt, systemPrompt);
        clearTimeout(timeout);
        resolve(result);
      } catch (error) {
        clearTimeout(timeout);
        reject(error);
      }
    });
  },

  /**
   * Load unified candidate pool: Firestore destinations (cached 12h) merged with
   * live events & cached nearby places from DiscoveryCandidateService, enriched
   * with live verified TICS operator counts.
   */
  async loadDestinations(
    location?: { lat: number; lng: number },
    userId?: string,
  ): Promise<any[]> {
    try {
      const [dataset, candidateBundle] = await Promise.all([
        FirestoreExploreRepository.load(),
        DiscoveryCandidateService.gatherCandidates({ location, userId }).catch(() => ({
          candidates: [],
          providersUsed: [],
          errors: [],
        })),
        OperatorAvailabilityService.warmIndex(),
      ]);

      const seenNames = new Set<string>();
      const unified: any[] = [];

      for (const d of dataset.destinations as any[]) {
        const key = String(d.name ?? '').trim().toLowerCase();
        if (!key || seenNames.has(key)) continue;
        seenNames.add(key);
        const opCount = OperatorAvailabilityService.countForPlace(d.name, d.country);
        unified.push({
          ...d,
          name: d.name,
          country: d.country,
          countryCode: d.countryCode,
          description: d.description,
          categories: d.categories || d.rawCategories || [],
          bestTimeToVisit: d.bestTimeToVisit,
          estimatedBudget: d.estimatedBudget,
          topAttractions: d.topAttractions || [],
          rating: d.rating || 0,
          popularity: d.popularity || 0,
          images: d.images || [],
          coordinates: d.coordinates,
          candidateType: 'destination',
          verifiedOperatorCount: opCount > 0 ? opCount : undefined,
        });
      }

      // Merge live events & cached nearby places so queries like "events this month"
      // or "top restaurants near me" return real grounded results.
      for (const c of candidateBundle.candidates) {
        if (c.type === 'destination' || c.destinationId) continue;
        const key = String(c.title ?? '').trim().toLowerCase();
        if (!key || seenNames.has(key)) continue;
        seenNames.add(key);
        const opCount = OperatorAvailabilityService.countForPlace(c.title, c.destination?.country);
        unified.push({
          id: c.id,
          name: c.title,
          country: c.destination?.country || '',
          description: c.description || '',
          categories: Array.from(new Set([c.category, c.type, ...(c.tags || [])].filter(Boolean))),
          bestTimeToVisit: c.startDate ? new Date(c.startDate).toLocaleDateString() : c.bestTimeToVisit || 'Year-round',
          estimatedBudget: c.estimatedBudget,
          topAttractions: c.topAttractions || [],
          rating: c.rating || 0,
          popularity: c.popularity || 0,
          images: c.imageUrl ? [{ url: c.imageUrl }] : [],
          coordinates: c.coordinates,
          candidateType: c.type,
          eventId: c.eventId,
          verifiedOperatorCount: opCount > 0 ? opCount : undefined,
        });
      }

      return unified;
    } catch (err) {
      console.warn('[AIDiscoveryService] Failed to load unified destinations:', err);
      return [];
    }
  },

  /**
   * Cancel the current active request.
   */
  cancelPreviousRequest(): void {
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    activeRequestId = null;
  },

  /**
   * Handle errors and return user-friendly error objects.
   */
  handleError(error: any, prompt: string): AIDiscoveryError {
    const message = error?.message || String(error);

    if (message.includes('QUOTA_EXCEEDED') || message.includes('429')) {
      return {
        code: 'QUOTA_EXCEEDED',
        message: 'AI service is temporarily unavailable due to high demand. Please try again shortly.',
        retryable: true,
      };
    }

    if (message.includes('GEMINI_UNAVAILABLE') || message.includes('500') || message.includes('503')) {
      return {
        code: 'GEMINI_UNAVAILABLE',
        message: 'AI service is currently unavailable. Please try again later.',
        retryable: true,
      };
    }

    if (message.includes('TIMEOUT') || message.includes('timeout')) {
      return {
        code: 'TIMEOUT',
        message: 'Request timed out. Please check your connection and try again.',
        retryable: true,
      };
    }

    if (message.includes('INVALID_RESPONSE')) {
      return {
        code: 'INVALID_RESPONSE',
        message: 'Received an unexpected response. Please try rephrasing your request.',
        retryable: true,
      };
    }

    if (message.includes('CANCELLED')) {
      return {
        code: 'TIMEOUT',
        message: 'Previous request was cancelled.',
        retryable: false,
      };
    }

    if (message.includes('network') || message.includes('fetch') || message.includes('Network')) {
      return {
        code: 'NO_INTERNET',
        message: 'No internet connection. Please check your connection and try again.',
        retryable: true,
      };
    }

    return {
      code: 'UNKNOWN',
      message: 'Something went wrong. Please try again.',
      retryable: true,
    };
  },

  /**
   * Get suggested prompts for the initial screen.
   */
  getSuggestedPrompts(): Array<{ id: string; text: string; icon: string; category: string }> {
    return [
      { id: '1', text: 'Weekend getaway near me', icon: 'sunny-outline', category: 'Weekend' },
      { id: '2', text: 'Beach destinations under $1000', icon: 'water-outline', category: 'Beach' },
      { id: '3', text: 'Romantic honeymoon', icon: 'heart-outline', category: 'Romance' },
      { id: '4', text: 'Wildlife adventures', icon: 'paw-outline', category: 'Wildlife' },
      { id: '5', text: 'Family vacation ideas', icon: 'people-outline', category: 'Family' },
      { id: '6', text: 'Road trips', icon: 'car-outline', category: 'Adventure' },
      { id: '7', text: 'Luxury escapes', icon: 'diamond-outline', category: 'Luxury' },
      { id: '8', text: 'Business travel', icon: 'briefcase-outline', category: 'Business' },
      { id: '9', text: 'Festivals this month', icon: 'calendar-outline', category: 'Festivals' },
      { id: '10', text: 'Food and culture', icon: 'restaurant-outline', category: 'Culture' },
    ];
  },

  /**
   * Get conversation history for a session.
   */
  getConversationHistory(conversationId: string): string {
    return ConversationManager.getConversationHistory(conversationId);
  },

  /**
   * Clear a conversation.
   */
  clearConversation(conversationId: string): void {
    ConversationManager.clear(conversationId);
  },
};