/**
 * GeminiService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Service for communicating with Google Gemini API for travel recommendations.
 * Gemini should NEVER retrieve data - it should only rank, explain, and personalize
 * using data provided from Firestore and Google Places.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { AIRecommendation, AIDiscoveryResponse, TravelIntent, ExtractedEntities } from './types';

/* ── Types ───────────────────────────────────────────────────────────────────── */

interface GeminiResponse {
  recommendations: Array<{
    destinationName: string;
    country: string;
    explanation: string;
    confidence: number;
    estimatedBudget: { min: number; max: number; currency: string };
    recommendedDuration: string;
    bestTimeToVisit: string;
    travelStyle: string;
    matchReasons: string[];
    travelTips: string[];
  }>;
  followUpSuggestions: string[];
}

/* ── GeminiService ──────────────────────────────────────────────────────────── */

export const GeminiService = {
  /**
   * Call Gemini via dedicated stateless Firebase callable (`exploreDiscoverAI`).
   * Never uses client-bundled Gemini API keys or deprecated `gemini-pro`, and
   * never pollutes conversational `assistantChat` history.
   */
  async callGemini(prompt: string): Promise<GeminiResponse> {
    const startTime = Date.now();
    const response = await this.callFirebaseFunction(prompt);
    console.log('[GeminiService] exploreDiscoverAI responded in', Date.now() - startTime, 'ms');
    return response;
  },

  /**
   * Call Gemini via stateless Firebase callable function (`exploreDiscoverAI`).
   */
  async callFirebaseFunction(prompt: string): Promise<GeminiResponse> {
    const { exploreDiscoverAI } = await import('@/src/firebase/callables');

    const result = await exploreDiscoverAI({
      systemPrompt:
        'You are TICS travel discovery AI. Return ONLY valid JSON matching the requested schema. No markdown, no code fences, no commentary outside JSON.',
      userPrompt: prompt,
      maxOutputTokens: 1600,
      temperature: 0.4,
    });

    if (!result?.text) {
      throw new Error('Empty response from exploreDiscoverAI');
    }

    return this.parseGeminiResponse(result.text);
  },

  /**
   * Parse Gemini's response text into structured JSON.
   */
  parseGeminiResponse(text: string): GeminiResponse {
    // Try direct JSON parse first
    try {
      return JSON.parse(text);
    } catch {
      // Try to extract JSON from markdown code blocks
      const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
      if (jsonMatch) {
        try {
          return JSON.parse(jsonMatch[1]);
        } catch {
          // Continue to next attempt
        }
      }

      // Try to find JSON object in the text
      const objectMatch = text.match(/\{[\s\S]*"recommendations"[\s\S]*\}/);
      if (objectMatch) {
        try {
          return JSON.parse(objectMatch[0]);
        } catch {
          // Continue to next attempt
        }
      }

      // If all parsing fails, throw
      throw new Error('INVALID_RESPONSE');
    }
  },

  /**
   * Parse AI discovery from Gemini response.
   */
  async parseAIDiscovery(
    response: GeminiResponse,
    query: string,
    intent: TravelIntent,
    entities: ExtractedEntities,
    destinations: Array<{ name: string; country: string; [key: string]: any }>,
    conversationId: string
  ): Promise<AIDiscoveryResponse> {
    const startTime = Date.now();

    // Map Gemini recommendations to full AIRecommendation objects
    const recommendations: AIRecommendation[] = [];

    for (const rec of response.recommendations || []) {
      // Find matching destination from Firestore data
      const matchingDest = destinations.find(
        (d) => d.name.toLowerCase() === rec.destinationName.toLowerCase()
      );

      if (!matchingDest) {
        console.warn(`[GeminiService] Destination not found in dataset: ${rec.destinationName}`);
        continue; // Skip hallucinated destinations
      }

      recommendations.push({
        destination: matchingDest as any,
        confidence: rec.confidence || 70,
        explanation: rec.explanation || `Recommended based on your preferences`,
        estimatedBudget: rec.estimatedBudget || { min: 0, max: 0, currency: 'USD' },
        weather: undefined, // Filled later by enrichment
        nearbyAttractions: [], // Filled later by enrichment
        events: [], // Filled later by enrichment
        recommendedDuration: rec.recommendedDuration || '3-5 days',
        travelTips: rec.travelTips || [],
        bestTimeToVisit: rec.bestTimeToVisit || 'Year-round',
        travelStyle: rec.travelStyle || 'General',
        matchReasons: rec.matchReasons || [],
      });
    }

    return {
      recommendations,
      intent,
      entities,
      query,
      totalResults: recommendations.length,
      processingTime: Date.now() - startTime,
      source: 'ai',
      conversationId,
      followUpSuggestions: response.followUpSuggestions || [],
    };
  },
};