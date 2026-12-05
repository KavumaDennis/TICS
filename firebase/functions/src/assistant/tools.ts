/**
 * TICS AI Assistant Tools, Memory Extraction & LLM Summarization
 * ───────────────────────────────────────────────────────────────
 * Provides Gemini function-calling tool declarations & executors so
 * `assistantChat` can act as an agentic travel coordinator:
 *   - find_verified_operators: query verified operators in Firestore
 *   - save_traveler_preference: persist durable preferences to user memory
 *   - save_place_for_later: save a destination/place to users/{uid}/saved
 *   - stage_operator_request: stage a 1-tap operator match action pill
 *   - get_recovery_options: fetch live recovery plan & disruption details
 *
 * Also provides:
 *   - extractAndSaveUserMemory(): async background durable preference extraction
 *   - generateConversationSummary(): concise LLM-generated conversation summary
 */

import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import {
  getUserMemory,
  saveUserMemory,
  type AssistantContext,
  type UserMemory,
} from './context';

const db = admin.firestore();

export interface SuggestedAction {
  id: string;
  label: string;
  icon: string;
  route: string;
}

export interface ExecutedToolSummary {
  name: string;
  label: string;
  status: 'ok' | 'info';
}

/* ─── Gemini Tool Declarations ─────────────────────────────────────────────── */

export const ASSISTANT_TOOL_DECLARATIONS = [
  {
    functionDeclarations: [
      {
        name: 'find_verified_operators',
        description:
          'Search verified TICS tour/transport operators in Firestore by destination, country, or specialty (e.g., safari, airport transfer, city tour). Use this whenever the traveler asks for an operator, driver, safari guide, or local tour provider.',
        parameters: {
          type: 'OBJECT',
          properties: {
            query: {
              type: 'STRING',
              description: 'Destination, city, country, or specialty keyword (e.g., "Kampala", "Uganda", "safari", "airport pickup").',
            },
            limit: {
              type: 'NUMBER',
              description: 'Maximum number of operators to return (1-5).',
            },
          },
          required: ['query'],
        },
      },
      {
        name: 'save_traveler_preference',
        description:
          'Persist a durable traveler preference or important personal travel fact to long-term memory (e.g., preferred transport, dietary need, seating preference, common route, traveling with family). Only call when the user explicitly states a lasting preference.',
        parameters: {
          type: 'OBJECT',
          properties: {
            fact: {
              type: 'STRING',
              description: 'Concise durable fact or preference to remember (max 120 chars).',
            },
            preferredTransport: {
              type: 'STRING',
              description: 'Optional preferred transport mode (e.g., "private SUV", "airport shuttle", "train").',
            },
            commonRoute: {
              type: 'STRING',
              description: 'Optional frequent route (e.g., "EBB -> NBO").',
            },
          },
          required: ['fact'],
        },
      },
      {
        name: 'save_place_for_later',
        description:
          'Save a destination, attraction, or recommendation to the traveler\'s Saved library when they ask to bookmark or save a place.',
        parameters: {
          type: 'OBJECT',
          properties: {
            title: {
              type: 'STRING',
              description: 'Name of the destination or place to save.',
            },
            description: {
              type: 'STRING',
              description: 'Short 1-sentence description of the place.',
            },
            category: {
              type: 'STRING',
              description: 'Category such as wildlife, beach, culture, food, or city.',
            },
          },
          required: ['title'],
        },
      },
      {
        name: 'stage_operator_request',
        description:
          'Stage a 1-tap action button for the traveler to request quotes from verified TICS operators for a destination or trip.',
        parameters: {
          type: 'OBJECT',
          properties: {
            destination: {
              type: 'STRING',
              description: 'Destination name for the operator match request.',
            },
            country: {
              type: 'STRING',
              description: 'Country of the destination if known.',
            },
            category: {
              type: 'STRING',
              description: 'Trip style or service type (e.g., safari, transfer, honeymoon).',
            },
          },
          required: ['destination'],
        },
      },
      {
        name: 'get_recovery_options',
        description:
          'Fetch the live disruption recovery plan and pickup rescheduling status for the traveler\'s active/focused trip.',
        parameters: {
          type: 'OBJECT',
          properties: {
            tripId: {
              type: 'STRING',
              description: 'Optional tripId; defaults to the currently focused trip.',
            },
          },
        },
      },
    ],
  },
];

/* ─── Tool Execution Engine ────────────────────────────────────────────────── */

export async function executeAssistantTool(
  uid: string,
  toolName: string,
  args: Record<string, any>,
  context: AssistantContext,
  collectedActions: SuggestedAction[],
  executedTools: ExecutedToolSummary[],
): Promise<Record<string, any>> {
  try {
    switch (toolName) {
      case 'find_verified_operators': {
        const rawQuery = String(args?.query ?? '').trim().toLowerCase();
        const maxCount = Math.min(Math.max(Number(args?.limit) || 4, 1), 5);
        const snap = await db.collection('operators').limit(40).get();
        const tokens = rawQuery.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);

        const scored = snap.docs
          .map((d) => {
            const op = d.data();
            const isVerified = op.verified === true || op.verificationStatus === 'approved' || op.status === 'active';
            if (!isVerified) return null;

            const hay = [
              op.companyName,
              op.name,
              op.city,
              op.country,
              op.description,
              ...(Array.isArray(op.specialties) ? op.specialties : []),
              ...(Array.isArray(op.serviceAreas) ? op.serviceAreas : []),
              ...(Array.isArray(op.services) ? op.services : []),
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();

            let score = Number(op.rating ?? 4.0) * 5;
            for (const tok of tokens) {
              if (hay.includes(tok)) score += 20;
            }
            if (tokens.length > 0 && score < 25) return null;

            return {
              id: d.id,
              name: String(op.companyName || op.name || 'Verified Operator'),
              city: op.city ? String(op.city) : null,
              country: op.country ? String(op.country) : null,
              rating: typeof op.rating === 'number' ? Number(op.rating.toFixed(1)) : null,
              specialties: Array.isArray(op.specialties) ? op.specialties.slice(0, 4) : [],
              score,
            };
          })
          .filter(Boolean) as Array<{
          id: string;
          name: string;
          city: string | null;
          country: string | null;
          rating: number | null;
          specialties: string[];
          score: number;
        }>;

        scored.sort((a, b) => b.score - a.score);
        const top = scored.slice(0, maxCount);

        if (top.length > 0) {
          collectedActions.push({
            id: `op-${top[0].id}`,
            label: `View ${top[0].name.slice(0, 22)}`,
            icon: 'shield-check-outline',
            route: `/operator/details/${top[0].id}`,
          });
        }
        collectedActions.push({
          id: 'match-operator-tool',
          label: 'Match Verified Operator',
          icon: 'account-search-outline',
          route: context.currentTrip?.id
            ? `/operator/describe-trip?tripId=${encodeURIComponent(context.currentTrip.id)}`
            : '/operator/describe-trip',
        });

        executedTools.push({
          name: toolName,
          label: `Checked ${top.length} verified operator${top.length === 1 ? '' : 's'}`,
          status: 'ok',
        });

        return {
          found: top.length,
          operators: top.map(({ score: _s, ...rest }) => rest),
        };
      }

      case 'save_traveler_preference': {
        const fact = String(args?.fact ?? '').trim().slice(0, 120);
        const preferredTransport = args?.preferredTransport ? String(args.preferredTransport).trim() : undefined;
        const commonRoute = args?.commonRoute ? String(args.commonRoute).trim() : undefined;

        const existing: UserMemory = (await getUserMemory(uid)) ?? {};
        const nextFacts = Array.from(
          new Set([...(existing.importantFacts ?? []), ...(fact ? [fact] : [])]),
        ).slice(-20);
        const nextRoutes = Array.from(
          new Set([...(existing.preferences?.commonRoutes ?? []), ...(commonRoute ? [commonRoute] : [])]),
        ).slice(-10);

        await saveUserMemory(uid, {
          importantFacts: nextFacts,
          preferences: {
            ...(existing.preferences ?? {}),
            ...(preferredTransport ? { preferredTransport } : {}),
            ...(nextRoutes.length > 0 ? { commonRoutes: nextRoutes } : {}),
          },
        });

        executedTools.push({
          name: toolName,
          label: 'Saved to travel memory',
          status: 'ok',
        });

        return { saved: true, fact };
      }

      case 'save_place_for_later': {
        const title = String(args?.title ?? '').trim();
        if (!title) return { saved: false, reason: 'Missing title' };

        const slug = title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)/g, '');
        const itemId = `ai-place-${slug || Date.now()}`;
        const tripId = context.currentTrip?.id ?? 'explore';

        await db
          .collection('users')
          .doc(uid)
          .collection('saved')
          .doc(itemId)
          .set(
            {
              uid,
              itemId,
              itemType: 'recommendation',
              tripId,
              tags: [args?.category ? String(args.category) : 'discovery'],
              data: {
                title,
                message: String(args?.description ?? 'Saved from TICS AI Assistant'),
                kind: 'discovery',
                category: args?.category ? String(args.category) : 'general',
              },
              savedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );

        collectedActions.push({
          id: 'open-saved',
          label: 'Open Saved Library',
          icon: 'bookmark-check-outline',
          route: '/saved',
        });

        executedTools.push({
          name: toolName,
          label: `Saved "${title.slice(0, 24)}"`,
          status: 'ok',
        });

        return { saved: true, itemId, title };
      }

      case 'stage_operator_request': {
        const destination = String(args?.destination ?? '').trim();
        const country = args?.country ? String(args.country).trim() : '';
        const category = args?.category ? String(args.category).trim() : '';
        const params = new URLSearchParams();
        if (destination) params.set('destination', destination);
        if (country) params.set('country', country);
        if (category) params.set('category', category);
        if (context.currentTrip?.id) params.set('tripId', context.currentTrip.id);

        const route = `/operator/describe-trip${params.toString() ? `?${params.toString()}` : ''}`;
        collectedActions.push({
          id: 'staged-operator-request',
          label: destination ? `Match Operators · ${destination.slice(0, 16)}` : 'Match Verified Operator',
          icon: 'account-search-outline',
          route,
        });

        executedTools.push({
          name: toolName,
          label: `Staged operator match${destination ? ` for ${destination}` : ''}`,
          status: 'ok',
        });

        return { staged: true, route, destination };
      }

      case 'get_recovery_options': {
        const targetTripId = String(args?.tripId ?? context.currentTrip?.id ?? '').trim();
        if (!targetTripId || targetTripId.includes('/')) {
          return { available: false, reason: 'No active or upcoming trip found.' };
        }

        const tripSnap = await db.collection('trips').doc(targetTripId).get().catch(() => null);
        const tripOwner = tripSnap?.exists ? tripSnap.data()?.userId : null;
        const companions = tripSnap?.exists && Array.isArray(tripSnap.data()?.companionUids)
          ? (tripSnap.data()?.companionUids as string[])
          : [];
        const recSnap = await db.collection('recoveryPlans').doc(targetTripId).get().catch(() => null);
        const recData = recSnap?.exists ? recSnap.data() : null;

        // Enforce strict tenant/user ownership so an AI tool call cannot read another user's recovery plan
        const isAuthorizedTrip =
          tripOwner === uid ||
          companions.includes(uid) ||
          (recData && recData.travelerId === uid);
        if (!isAuthorizedTrip) {
          return { available: false, reason: 'Not authorized to access recovery plan for this trip.' };
        }

        collectedActions.push({
          id: 'open-recovery-tool',
          label: 'Open Recovery Plan',
          icon: 'shield-alert-outline',
          route: `/operator/recovery-trip/${targetTripId}`,
        });

        executedTools.push({
          name: toolName,
          label: 'Checked live recovery plan',
          status: 'ok',
        });

        if (!recData) {
          return {
            available: false,
            tripId: targetTripId,
            flightStatus: context.liveIntelligence?.flight?.normalizedStatus ?? 'unknown',
            delayMinutes: context.liveIntelligence?.flight?.delayMinutes ?? 0,
            message: 'No active disruption recovery plan is currently open for this trip.',
          };
        }

        return {
          available: true,
          tripId: targetTripId,
          status: recData.status ?? 'active',
          disruptionType: recData.disruption?.type ?? null,
          summary: recData.summary ?? null,
          newETA: recData.newETA ?? null,
          operatorNote: recData.operatorResponse?.note ?? null,
        };
      }

      default:
        return { error: `Unknown tool: ${toolName}` };
    }
  } catch (err: any) {
    logger.warn(`[assistant/tools] Tool ${toolName} failed:`, err);
    return { error: err?.message ?? 'Tool execution failed' };
  }
}

/* ─── Background Long-Term Memory Extraction ───────────────────────────────── */

const MEMORY_SIGNAL_REGEX =
  /\b(i prefer|i like|i love|i hate|i usually|i always|i travel|my favorite|allergic|vegetarian|vegan|window seat|aisle seat|with kids|with my family|business travel|budget|luxury|based in|live in|from )\b/i;

export async function extractAndSaveUserMemory(
  uid: string,
  userMessage: string,
  assistantReply: string,
  apiKey: string,
): Promise<void> {
  if (!apiKey || !MEMORY_SIGNAL_REGEX.test(userMessage)) return;

  try {
    const existing = (await getUserMemory(uid)) ?? {};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);

    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: {
            parts: [
              {
                text:
                  'Extract ONLY durable, non-transient traveler preferences or facts from the user message (e.g., preferred transport, dietary needs, seating, travel companions, frequent routes). Return JSON: {"facts": string[], "preferredTransport": string|null, "commonRoutes": string[]}. Return empty arrays if nothing durable is stated.',
              },
            ],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: `User: ${userMessage}\nAssistant: ${assistantReply.slice(0, 300)}` }],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 256,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      },
    );
    clearTimeout(timer);

    if (!resp.ok) return;
    const json: any = await resp.json();
    const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) return;

    const parsed = JSON.parse(raw);
    const extractedFacts: string[] = Array.isArray(parsed?.facts)
      ? parsed.facts.map((f: any) => String(f).trim()).filter((f: string) => f.length >= 4 && f.length <= 120)
      : [];
    const extractedTransport =
      typeof parsed?.preferredTransport === 'string' && parsed.preferredTransport.trim()
        ? parsed.preferredTransport.trim()
        : undefined;
    const extractedRoutes: string[] = Array.isArray(parsed?.commonRoutes)
      ? parsed.commonRoutes.map((r: any) => String(r).trim()).filter(Boolean)
      : [];

    if (!extractedFacts.length && !extractedTransport && !extractedRoutes.length) return;

    const mergedFacts = Array.from(new Set([...(existing.importantFacts ?? []), ...extractedFacts])).slice(-20);
    const mergedRoutes = Array.from(
      new Set([...(existing.preferences?.commonRoutes ?? []), ...extractedRoutes]),
    ).slice(-10);

    await saveUserMemory(uid, {
      importantFacts: mergedFacts,
      preferences: {
        ...(existing.preferences ?? {}),
        ...(extractedTransport ? { preferredTransport: extractedTransport } : {}),
        ...(mergedRoutes.length > 0 ? { commonRoutes: mergedRoutes } : {}),
      },
    });
  } catch (err) {
    logger.warn(`[assistant/tools] extractAndSaveUserMemory non-fatal error for ${uid}:`, err);
  }
}

/* ─── LLM-Generated Conversation Summary ───────────────────────────────────── */

export async function generateConversationSummary(
  recentTurns: Array<{ role: 'user' | 'assistant'; text: string }>,
  apiKey: string,
): Promise<string> {
  const fallback =
    recentTurns.length > 0
      ? `Topic: ${recentTurns[recentTurns.length - 1].text.slice(0, 140)}`
      : 'Travel assistant conversation';

  if (!apiKey || recentTurns.length === 0) return fallback;

  try {
    const transcript = recentTurns
      .slice(-8)
      .map((t) => `${t.role === 'user' ? 'Traveler' : 'TICS'}: ${t.text.slice(0, 240)}`)
      .join('\n');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Summarize this travel assistant conversation in 1-2 concise sentences capturing key trip details, decisions, and open questions:\n\n${transcript}`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.2, maxOutputTokens: 120 },
        }),
        signal: controller.signal,
      },
    );
    clearTimeout(timer);

    if (!resp.ok) return fallback;
    const json: any = await resp.json();
    const text = String(json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '').trim();
    return text ? text.slice(0, 280) : fallback;
  } catch {
    return fallback;
  }
}
