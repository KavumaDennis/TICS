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
import { GEMINI_API_KEY } from './secrets';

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
    };

    const userPrompt = String(data.userPrompt ?? '').trim();
    const systemPrompt = String(data.systemPrompt ?? '').trim();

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
        const body: Record<string, any> = {
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature,
            maxOutputTokens,
            responseMimeType: 'application/json',
          },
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
