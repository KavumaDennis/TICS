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

const AI_DISCOVERY_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    recommendations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          destinationName: { type: 'STRING' },
          country: { type: 'STRING' },
          explanation: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
          estimatedBudget: {
            type: 'OBJECT',
            properties: {
              min: { type: 'NUMBER' },
              max: { type: 'NUMBER' },
              currency: { type: 'STRING' },
            },
          },
          recommendedDuration: { type: 'STRING' },
          bestTimeToVisit: { type: 'STRING' },
          travelStyle: { type: 'STRING' },
          matchReasons: { type: 'ARRAY', items: { type: 'STRING' } },
          travelTips: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['destinationName', 'explanation', 'confidence'],
      },
    },
    followUpSuggestions: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['recommendations', 'followUpSuggestions'],
};

/* ── GeminiService ──────────────────────────────────────────────────────────── */

export const GeminiService = {
  /**
   * Call Gemini via dedicated stateless Firebase callable (`exploreDiscoverAI`).
   * Never uses client-bundled Gemini API keys or deprecated `gemini-pro`, and
   * never pollutes conversational `assistantChat` history.
   */
  async callGemini(prompt: string, systemPrompt?: string): Promise<GeminiResponse> {
    const startTime = Date.now();
    const response = await this.callFirebaseFunction(prompt, systemPrompt);
    console.log('[GeminiService] exploreDiscoverAI responded in', Date.now() - startTime, 'ms');
    return response;
  },

  /**
   * Call Gemini via stateless Firebase callable function (`exploreDiscoverAI`)
   * with strict Gemini `responseSchema` structured output.
   */
  async callFirebaseFunction(prompt: string, systemPrompt?: string): Promise<GeminiResponse> {
    const { exploreDiscoverAI } = await import('@/src/firebase/callables');

    const result = await exploreDiscoverAI({
      systemPrompt:
        systemPrompt ||
        'You are TICS travel discovery AI. Return ONLY valid JSON matching the requested schema. No markdown, no code fences, no commentary outside JSON.',
      userPrompt: prompt,
      maxOutputTokens: 1600,
      temperature: 0.4,
      responseSchema: AI_DISCOVERY_RESPONSE_SCHEMA,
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
      const rawName = String(rec.destinationName ?? '').trim().toLowerCase();
      if (!rawName) continue;
      // Strip optional ", Country" suffix if Gemini includes it in destinationName
      const baseName = rawName.split(',')[0].trim();

      // Find matching destination from Firestore data (exact -> base name -> normalized contains)
      const matchingDest =
        destinations.find((d) => d.name.toLowerCase() === rawName) ||
        destinations.find((d) => d.name.toLowerCase() === baseName) ||
        destinations.find((d) => {
          const dn = d.name.toLowerCase();
          return (dn.length >= 4 && baseName.includes(dn)) || (baseName.length >= 4 && dn.includes(baseName));
        });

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
        verifiedOperatorCount: matchingDest.verifiedOperatorCount,
        candidateType: matchingDest.candidateType,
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