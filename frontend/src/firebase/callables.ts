import { httpsCallable } from 'firebase/functions';
import { getFirebaseFunctions } from '@/src/firebase/firebaseApp';

export type AssistantHistoryItem = { role: 'user' | 'assistant'; text: string };

export type AssistantSuggestedAction = {
  id: string;
  label: string;
  icon: string;
  route: string;
};

export type AssistantExecutedTool = {
  name: string;
  label: string;
  status: 'ok' | 'info';
};

export type ProactiveTripBriefing = {
  tripId: string;
  stage: 'disrupted' | 't_minus_3h' | 't_minus_24h' | 'arrived' | 'upcoming';
  badge: string;
  headline: string;
  summary: string;
  prompt: string;
  actions: AssistantSuggestedAction[];
};

export type AlertContext = {
  alertTitle: string;
  alertMessage: string;
  alertSeverity: string;
  alertCategory?: string;
  alertSource?: string;
  recommendation?: string;
};

export type DestinationContext = {
  destination: string;
  departureDate: string;
  returnDate?: string;
  weather?: string;
  tempC?: number;
  description?: string;
  flightNumber?: string;
  airline?: string;
};

/** AI assistant chat */
export async function assistantChat(input: {
  message: string;
  tripId?: string | null;
  conversationId?: string | null;
  reset?: boolean;
  history?: AssistantHistoryItem[];
  /** @deprecated Structured Explore AI now uses exploreDiscoverAI */
  instruction?: string;
}) {
  const fn = httpsCallable(getFirebaseFunctions(), 'assistantChat');
  const res = await fn(input);
  const data: any = res.data;
  return {
    answer: String(data?.answer ?? ''),
    conversationId: data?.conversationId ? String(data.conversationId) : null,
    degraded: Boolean(data?.degraded),
    suggestedActions: Array.isArray(data?.suggestedActions)
      ? (data.suggestedActions as AssistantSuggestedAction[])
      : [],
    executedTools: Array.isArray(data?.executedTools)
      ? (data.executedTools as AssistantExecutedTool[])
      : [],
  };
}

/** Proactive trip-stage briefing for AI Assistant */
export async function getProactiveTripBriefing(
  tripId?: string | null,
): Promise<ProactiveTripBriefing | null> {
  const fn = httpsCallable(getFirebaseFunctions(), 'getProactiveTripBriefing');
  const res = await fn({ tripId: tripId ?? null });
  const data: any = res.data;
  return (data?.briefing as ProactiveTripBriefing) ?? null;
}

/** Stateless structured AI callable for Explore Discovery & Ranking */
export async function exploreDiscoverAI(input: {
  systemPrompt?: string;
  userPrompt: string;
  maxOutputTokens?: number;
  temperature?: number;
  responseSchema?: Record<string, unknown>;
}): Promise<{ text: string; model: string }> {
  const fn = httpsCallable(getFirebaseFunctions(), 'exploreDiscoverAI');
  const res = await fn(input);
  const data: any = res.data;
  return {
    text: String(data?.text ?? ''),
    model: String(data?.model ?? ''),
  };
}

/** Cached backend weather proxy for AI Discovery & Insights (no client API key required) */
export async function getDiscoveryWeather(
  latOrInput: number | { lat?: number; lng?: number; city?: string },
  lng?: number,
): Promise<{
  location?: string;
  tempC?: number;
  condition?: string;
  weatherMain?: string;
  icon?: string;
  humidity?: number;
  windKph?: number;
} | null> {
  const payload =
    typeof latOrInput === 'number'
      ? { lat: latOrInput, lng }
      : latOrInput;
  const fn = httpsCallable(getFirebaseFunctions(), 'getDiscoveryWeather');
  const res = await fn(payload);
  const data: any = res.data;
  return data?.weather ?? null;
}

/** Cached backend Pexels image search proxy (no client API key required) */
export async function searchPexelsImages(input: {
  query: string;
  perPage?: number;
  orientation?: string;
}): Promise<string[]> {
  const fn = httpsCallable(getFirebaseFunctions(), 'searchPexelsImages');
  const res = await fn(input);
  const data: any = res.data;
  return Array.isArray(data?.urls) ? data.urls.map(String) : [];
}

/** Unified backend events proxy: curated Firestore regional events + Ticketmaster v2 */
export async function discoverEventsProxy(input: {
  lat?: number;
  lng?: number;
  radiusKm?: number;
} = {}): Promise<any[]> {
  const fn = httpsCallable(getFirebaseFunctions(), 'discoverEventsProxy');
  const res = await fn(input);
  const data: any = res.data;
  return Array.isArray(data?.events) ? data.events : [];
}

/** Unregister a push token on sign-out */
export async function unregisterPushToken(token: string): Promise<boolean> {
  const fn = httpsCallable(getFirebaseFunctions(), 'unregisterPushToken');
  const res = await fn({ token });
  return Boolean((res.data as any)?.ok);
}

/** Ensure user Firestore document exists */
export async function ensureUserDoc() {
  const fn = httpsCallable(getFirebaseFunctions(), 'ensureUserDoc');
  const res = await fn({});
  return Boolean((res.data as any)?.ok);
}

/** Register Expo push token */
export async function registerPushToken(token: string) {
  const fn = httpsCallable(getFirebaseFunctions(), 'registerPushToken');
  const res = await fn({ token });
  return Boolean((res.data as any)?.ok);
}

/** Trigger full monitoring cycle for a trip */
export async function refreshTripMonitoring(tripId: string): Promise<{ ok: boolean }> {
  const fn = httpsCallable(getFirebaseFunctions(), 'refreshTripMonitoring');
  const res = await fn({ tripId });
  return { ok: Boolean((res.data as any)?.ok) };
}

/** Save an item (alert/recommendation/insight) to the user's saved list */
export async function saveItem(input: {
  itemId: string;
  itemType: 'alert' | 'recommendation' | 'insight';
  tripId: string;
  data: Record<string, unknown>;
}): Promise<{ ok: boolean; savedId: string }> {
  const fn = httpsCallable(getFirebaseFunctions(), 'saveItem');
  const res = await fn(input);
  const data: any = res.data;
  return { ok: Boolean(data?.ok), savedId: String(data?.savedId ?? '') };
}

/** Remove a saved item from the user's saved list */
export async function unsaveItem(input: {
  itemId: string;
}): Promise<{ ok: boolean }> {
  const fn = httpsCallable(getFirebaseFunctions(), 'unsaveItem');
  const res = await fn(input);
  return { ok: Boolean((res.data as any)?.ok) };
}

/** Submit an app rating (1–5 stars) */
export async function submitAppRating(stars: number, feedback?: string): Promise<{ ok: boolean }> {
  const fn = httpsCallable(getFirebaseFunctions(), 'submitAppRating');
  const res = await fn({ stars, feedback });
  return { ok: Boolean((res.data as any)?.ok) };
}

/** Generate a shareable trip update text */
export async function generateShareUpdate(tripId: string): Promise<{ ok: boolean; shareText: string }> {
  const fn = httpsCallable(getFirebaseFunctions(), 'generateShareUpdate');
  const res = await fn({ tripId });
  const data: any = res.data;
  return { ok: Boolean(data?.ok), shareText: String(data?.shareText ?? '') };
}

/** Generate destination tips via AI */
export async function generateDestinationTips(destination: string, tripData: Record<string, unknown>): Promise<string> {
  const fn = httpsCallable(getFirebaseFunctions(), 'generateDestinationTips');
  const res = await fn({ destination, tripData });
  const data: any = res.data;
  return String(data?.tips ?? '');
}

/** Sync a trip from email content (Gmail/Outlook) */
export async function syncFromEmail(input: {
  subject: string;
  body: string;
  source: 'gmail' | 'outlook';
  emailId?: string;
}): Promise<{ ok: boolean; reason?: string; tripId?: string; trip?: Record<string, unknown> }> {
  const fn = httpsCallable(getFirebaseFunctions(), 'syncFromEmail');
  const res = await fn(input);
  const data: any = res.data;
  return {
    ok: Boolean(data?.ok),
    reason: data?.reason ? String(data.reason) : undefined,
    tripId: data?.tripId ? String(data.tripId) : undefined,
    trip: data?.trip ?? undefined,
  };
}

/** Import a trip from a booking confirmation (Expedia, Booking.com, etc.) */
export async function importFromBooking(input: {
  subject: string;
  body: string;
  fromEmail?: string;
}): Promise<{ ok: boolean; reason?: string; tripId?: string; trip?: Record<string, unknown> }> {
  const fn = httpsCallable(getFirebaseFunctions(), 'importFromBooking');
  const res = await fn(input);
  const data: any = res.data;
  return {
    ok: Boolean(data?.ok),
    reason: data?.reason ? String(data.reason) : undefined,
    tripId: data?.tripId ? String(data.tripId) : undefined,
    trip: data?.trip ?? undefined,
  };
}
