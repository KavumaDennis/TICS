/**
 * TICS AI Assistant Context Builder
 * ────────────────────────────────────
 * Handles building rich context for the AI assistant from
 * user memory, trip states, and conversation history.
 * 
 * Architecture:
 *   users/{uid}/conversations/{conversationId}
 *     /messages/{messageId}   — individual chat messages
 *   users/{uid}/memory        — long-term user memory document
 *   trips/{tripId}            — trip documents with status
 */

import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';

const db = admin.firestore();

/* ─── Types ───────────────────────────────────────────────────────────────── */

export interface UserMemory {
  preferences?: {
    preferredTransport?: string;
    commonRoutes?: string[];
    savedPlaces?: string[];
  };
  importantFacts?: string[];
  updatedAt?: FirebaseFirestore.Timestamp;
}

export interface TripContext {
  id: string;
  origin: string;
  destination: string;
  status: string;
  startedAt?: string | null;
  endedAt?: string | null;
  title?: string | null;
  flightNumber?: string | null;
  airline?: string | null;
}

export interface ConversationSummary {
  summary: string;
  lastMessage: string;
  status: 'active' | 'archived';
  messageCount: number;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface LiveTripIntelligence {
  flight?: {
    flightNumber?: string | null;
    status?: string | null;
    normalizedStatus?: string | null;
    rawProviderStatus?: string | null;
    gate?: string | null;
    terminal?: string | null;
    delayMinutes?: number | null;
    scheduledArrival?: string | null;
    estimatedArrival?: string | null;
    actualArrival?: string | null;
    arrivalEstimateSource?: string | null;
    lastSyncedAt?: string | null;
  } | null;
  weather?: {
    location?: string | null;
    tempC?: number | null;
    description?: string | null;
    windKph?: number | null;
    riskScore?: number | null;
    riskSummary?: string | null;
    arrivalDayForecast?: {
      date?: string;
      tempMaxC?: number;
      tempMinC?: number;
      rainProb?: number;
      description?: string;
    } | null;
    metar?: {
      icao?: string;
      flightCategory?: string | null;
      advisory?: string | null;
      windGustKph?: number | null;
    } | null;
  } | null;
  alerts: Array<{ severity: string; category: string; title: string; message: string; source?: string }>;
  recovery?: {
    status: string;
    disruptionType?: string | null;
    summary?: string | null;
    newETA?: string | null;
    operatorNote?: string | null;
  } | null;
  accommodation?: Array<{ name?: string; address?: string; checkInAt?: string }> | null;
  lastMile?: {
    assignmentStatus?: string | null;
    driverName?: string | null;
    vehicle?: string | null;
    operatorName?: string | null;
    pickupLocation?: string | null;
    destination?: string | null;
    eta?: string | null;
    activeTravelRequests: Array<{ operatorName?: string; destination?: string; status: string }>;
  } | null;
}

export interface AssistantContext {
  userProfile: {
    name: string | null;
    email: string | null;
  };
  memory: UserMemory | null;
  currentTrip: TripContext | null;
  recentTrips: TripContext[];
  tripHistory: TripContext[];
  liveIntelligence: LiveTripIntelligence | null;
  recentConversationSummary: string | null;
}

/* ─── User Profile ────────────────────────────────────────────────────────── */

async function getUserProfile(uid: string): Promise<{ name: string | null; email: string | null }> {
  try {
    const snap = await db.collection('users').doc(uid).get();
    if (!snap.exists) return { name: null, email: null };
    const data = snap.data();
    return {
      name: data?.name ?? null,
      email: data?.email ?? null,
    };
  } catch (e) {
    logger.warn(`[assistant/context] getUserProfile error for ${uid}:`, e);
    return { name: null, email: null };
  }
}

/* ─── User Memory ─────────────────────────────────────────────────────────── */

/**
 * Fetch the user's long-term memory document.
 * Returns the memory document or null if it doesn't exist.
 */
export async function getUserMemory(uid: string): Promise<UserMemory | null> {
  try {
    const snap = await db.collection('users').doc(uid).collection('memory').doc('assistant').get();
    if (!snap.exists) return null;
    return snap.data() as UserMemory;
  } catch (e) {
    logger.warn(`[assistant/context] getUserMemory error for ${uid}:`, e);
    return null;
  }
}

/**
 * Save or update the user's memory document with new information.
 * Only stores useful, non-transient information.
 */
export async function saveUserMemory(
  uid: string,
  updates: Partial<UserMemory>,
): Promise<void> {
  try {
    await db
      .collection('users')
      .doc(uid)
      .collection('memory')
      .doc('assistant')
      .set(
        { ...updates, updatedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
    logger.info(`[assistant/context] saveUserMemory: updated for ${uid}`);
  } catch (e) {
    logger.error(`[assistant/context] saveUserMemory error for ${uid}:`, e);
  }
}

/* ─── Trip Context ────────────────────────────────────────────────────────── */

/**
 * Fetch the user's current active trip (status = 'active').
 */
async function getCurrentActiveTrip(uid: string): Promise<TripContext | null> {
  try {
    const snap = await db
      .collection('trips')
      .where('userId', '==', uid)
      .where('status', '==', 'active')
      .limit(1)
      .get();

    if (snap.empty) return null;
    const doc = snap.docs[0];
    const data = doc.data();
    return {
      id: doc.id,
      origin: data.from ?? '',
      destination: data.to ?? '',
      status: data.status ?? 'active',
      startedAt: data.departureTime ?? null,
      endedAt: data.arrivalTime ?? null,
      title: data.title ?? null,
      flightNumber: data.flightNumber ?? null,
      airline: data.airline ?? null,
    };
  } catch (e) {
    logger.warn(`[assistant/context] getCurrentActiveTrip error for ${uid}:`, e);
    return null;
  }
}

/**
 * Fetch the user's recent completed trips (last 3).
 */
async function getRecentCompletedTrips(uid: string): Promise<TripContext[]> {
  try {
    const snap = await db
      .collection('trips')
      .where('userId', '==', uid)
      .where('status', '==', 'completed')
      .orderBy('arrivalTime', 'desc')
      .limit(3)
      .get();

    return snap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        origin: data.from ?? '',
        destination: data.to ?? '',
        status: 'completed',
        startedAt: data.departureTime ?? null,
        endedAt: data.completedAt?.toDate?.()?.toISOString?.() ?? data.arrivalTime ?? null,
        title: data.title ?? null,
        flightNumber: data.flightNumber ?? null,
        airline: data.airline ?? null,
      };
    });
  } catch (e) {
    logger.warn(`[assistant/context] getRecentCompletedTrips error for ${uid}:`, e);
    return [];
  }
}

/**
 * Fetch the user's recent cancelled trips (last 2).
 */
async function getRecentCancelledTrips(uid: string): Promise<TripContext[]> {
  try {
    const snap = await db
      .collection('trips')
      .where('userId', '==', uid)
      .where('status', 'in', ['canceled', 'cancelled'])
      .orderBy('departureTime', 'desc')
      .limit(2)
      .get();

    return snap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        origin: data.from ?? '',
        destination: data.to ?? '',
        status: 'cancelled',
        startedAt: data.departureTime ?? null,
        endedAt: null,
        title: data.title ?? null,
        flightNumber: data.flightNumber ?? null,
        airline: data.airline ?? null,
      };
    });
  } catch (e) {
    logger.warn(`[assistant/context] getRecentCancelledTrips error for ${uid}:`, e);
    return [];
  }
}

/**
 * Fetch the user's upcoming trips (limit 2).
 */
async function getUpcomingTrips(uid: string): Promise<TripContext[]> {
  try {
    const snap = await db
      .collection('trips')
      .where('userId', '==', uid)
      .where('status', '==', 'upcoming')
      .orderBy('departureTime', 'asc')
      .limit(2)
      .get();

    return snap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        origin: data.from ?? '',
        destination: data.to ?? '',
        status: 'upcoming',
        startedAt: data.departureTime ?? null,
        endedAt: data.arrivalTime ?? null,
        title: data.title ?? null,
        flightNumber: data.flightNumber ?? null,
        airline: data.airline ?? null,
      };
    });
  } catch (e) {
    logger.warn(`[assistant/context] getUpcomingTrips error for ${uid}:`, e);
    return [];
  }
}

/**
 * Fetch all trip context data for the user.
 */
export async function getTripContext(uid: string): Promise<{
  currentTrip: TripContext | null;
  recentTrips: TripContext[];
  tripHistory: TripContext[];
}> {
  const [currentTrip, recentCompleted, recentCancelled, upcoming] = await Promise.all([
    getCurrentActiveTrip(uid),
    getRecentCompletedTrips(uid),
    getRecentCancelledTrips(uid),
    getUpcomingTrips(uid),
  ]);

  return {
    currentTrip,
    recentTrips: [...recentCompleted, ...recentCancelled],
    tripHistory: [...recentCompleted, ...recentCancelled, ...upcoming],
  };
}

/* ─── Conversation History ─────────────────────────────────────────────────── */

/**
 * Fetch the last N messages from a conversation for AI context.
 * Uses the new path: users/{uid}/conversations/{conversationId}/messages
 */
export async function getConversationHistory(
  uid: string,
  conversationId: string,
  limitCount: number = 10,
): Promise<Array<{ role: 'user' | 'assistant'; text: string }>> {
  try {
    const msgCol = db
      .collection('users')
      .doc(uid)
      .collection('conversations')
      .doc(conversationId)
      .collection('messages');

    // Fetch the MOST RECENT N messages in reverse chronological order, then
    // reverse back to chronological order for Gemini turns.
    const snap = await msgCol
      .orderBy('timestamp', 'desc')
      .limit(limitCount)
      .get();

    return snap.docs
      .reverse()
      .map((d) => {
        const data = d.data();
        return {
          role: data.role === 'assistant' ? 'assistant' : 'user',
          text: String(data.content ?? ''),
        };
      });
  } catch (e) {
    logger.warn(`[assistant/context] getConversationHistory error for ${uid}/${conversationId}:`, e);
    return [];
  }
}

/**
 * Get the summary of the most recent conversation for a user.
 */
export async function getRecentConversationSummary(uid: string): Promise<string | null> {
  try {
    const convCol = db
      .collection('users')
      .doc(uid)
      .collection('conversations');

    const snap = await convCol
      .where('status', '==', 'archived')
      .orderBy('updatedAt', 'desc')
      .limit(1)
      .get();

    if (snap.empty) return null;
    const conv = snap.docs[0].data() as ConversationSummary;
    return conv.summary ?? null;
  } catch (e) {
    logger.warn(`[assistant/context] getRecentConversationSummary error for ${uid}:`, e);
    return null;
  }
}

/**
 * Update the conversation summary in Firestore.
 * Called periodically after a few messages.
 */
export async function updateConversationSummary(
  uid: string,
  conversationId: string,
  summary: string,
  lastMessage: string,
): Promise<void> {
  try {
    await db
      .collection('users')
      .doc(uid)
      .collection('conversations')
      .doc(conversationId)
      .set(
        {
          summary,
          lastMessage,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
  } catch (e) {
    logger.warn(`[assistant/context] updateConversationSummary error:`, e);
  }
}

/**
 * Archive the current conversation and create a new one.
 */
export async function archiveConversation(
  uid: string,
  conversationId: string,
): Promise<void> {
  try {
    await db
      .collection('users')
      .doc(uid)
      .collection('conversations')
      .doc(conversationId)
      .update({
        status: 'archived',
        updatedAt: FieldValue.serverTimestamp(),
      });
    logger.info(`[assistant/context] archiveConversation: ${uid}/${conversationId}`);
  } catch (e) {
    logger.warn(`[assistant/context] archiveConversation error:`, e);
  }
}

/**
 * Create a new conversation document.
 */
export async function createConversation(
  uid: string,
  conversationId: string,
  tripId: string | null,
): Promise<void> {
  try {
    const data: Record<string, any> = {
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      summary: '',
      lastMessage: '',
      status: 'active',
      messageCount: 0,
    };
    if (tripId) {
      data.tripId = tripId;
    }
    await db
      .collection('users')
      .doc(uid)
      .collection('conversations')
      .doc(conversationId)
      .set(data);
    logger.info(`[assistant/context] createConversation: ${uid}/${conversationId}`);
  } catch (e) {
    logger.warn(`[assistant/context] createConversation error:`, e);
  }
}

/**
 * Increment the message count on a conversation.
 */
export async function incrementMessageCount(
  uid: string,
  conversationId: string,
): Promise<void> {
  try {
    await db
      .collection('users')
      .doc(uid)
      .collection('conversations')
      .doc(conversationId)
      .update({
        messageCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      });
  } catch (e) {
    logger.warn(`[assistant/context] incrementMessageCount error:`, e);
  }
}

/* ─── Context Builder ─────────────────────────────────────────────────────── */

/**
 * Build the full AI assistant context for a user.
 * 
 * Returns:
 * {
 *   userProfile,
 *   memory,
 *   recentConversation,
 *   currentTrip,
 *   tripHistory
 * }
 */
async function getLiveTripIntelligence(
  uid: string,
  tripId: string,
  rawTripData?: Record<string, any> | null,
): Promise<LiveTripIntelligence> {
  const [flightSnap, weatherSnap, alertsSnap, recoverySnap, assignSnap, reqSnap] = await Promise.all([
    db.collection('flight_monitoring').doc(tripId).get().catch(() => null),
    db.collection('weather_monitoring').doc(tripId).get().catch(() => null),
    db.collection('alerts').where('tripId', '==', tripId).where('userId', '==', uid).limit(8).get().catch(() => null),
    db.collection('recoveryPlans').doc(tripId).get().catch(() => null),
    db.collection('assignments').where('travelerId', '==', uid).where('tripId', '==', tripId).limit(3).get().catch(() => null),
    db.collection('travelRequests').where('travelerId', '==', uid).limit(5).get().catch(() => null),
  ]);

  const flightData = flightSnap?.exists ? flightSnap.data() : null;
  const weatherData = weatherSnap?.exists ? weatherSnap.data() : null;
  const recoveryData = recoverySnap?.exists ? recoverySnap.data() : null;

  const alerts = (alertsSnap?.docs ?? []).map((d) => {
    const a = d.data();
    return {
      severity: String(a.severity ?? 'info'),
      category: String(a.category ?? 'general'),
      title: String(a.title ?? ''),
      message: String(a.message ?? ''),
      source: a.source ? String(a.source) : undefined,
    };
  });

  const assignments = (assignSnap?.docs ?? []).map((d) => d.data());
  const latestAssign = assignments[0] ?? null;
  const activeTravelRequests = (reqSnap?.docs ?? [])
    .map((d) => d.data())
    .filter((r) => ['pending', 'accepted', 'confirmed'].includes(String(r.status ?? '')))
    .map((r) => ({
      operatorName: r.operatorName ? String(r.operatorName) : undefined,
      destination: r.destination ? String(r.destination) : undefined,
      status: String(r.status),
    }));

  const hotels = Array.isArray(rawTripData?.hotels) && rawTripData!.hotels.length > 0
    ? rawTripData!.hotels
    : rawTripData?.hotelName
      ? [{ name: String(rawTripData.hotelName) }]
      : null;

  return {
    flight: flightData
      ? {
          flightNumber: flightData.flightNumber ?? null,
          status: flightData.status ?? null,
          normalizedStatus: flightData.normalizedStatus ?? flightData.status ?? null,
          rawProviderStatus: flightData.rawProviderStatus ?? null,
          gate: flightData.gate ?? null,
          terminal: flightData.terminal ?? null,
          delayMinutes: typeof flightData.delayMinutes === 'number' ? flightData.delayMinutes : null,
          scheduledArrival: flightData.scheduledArrival ?? null,
          estimatedArrival: flightData.estimatedArrival ?? flightData.calculatedArrivalPrediction ?? null,
          actualArrival: flightData.actualArrival ?? null,
          arrivalEstimateSource: flightData.arrivalEstimateSource ?? null,
          lastSyncedAt: flightData.lastSyncedAt ?? null,
        }
      : null,
    weather: weatherData
      ? {
          location: weatherData.location ?? weatherData.locations?.[0]?.label ?? null,
          tempC: typeof weatherData.tempC === 'number' ? weatherData.tempC : (typeof weatherData.current?.temp === 'number' ? weatherData.current.temp : null),
          description: weatherData.description ?? weatherData.current?.weather?.[0]?.description ?? null,
          windKph: typeof weatherData.windKph === 'number' ? weatherData.windKph : null,
          riskScore: typeof weatherData.riskScore === 'number' ? weatherData.riskScore : null,
          riskSummary: weatherData.riskSummary ?? null,
          arrivalDayForecast: weatherData.arrivalDayForecast ?? null,
          metar: weatherData.metar ?? null,
        }
      : null,
    alerts,
    recovery: recoveryData
      ? {
          status: String(recoveryData.status ?? 'active'),
          disruptionType: recoveryData.disruption?.type ?? null,
          summary: recoveryData.summary ?? null,
          newETA: recoveryData.newETA ?? null,
          operatorNote: recoveryData.operatorResponse?.note ?? null,
        }
      : null,
    accommodation: hotels,
    lastMile: latestAssign || activeTravelRequests.length > 0
      ? {
          assignmentStatus: latestAssign?.status ?? null,
          driverName: latestAssign?.driverName ?? null,
          vehicle: latestAssign?.vehicle ?? null,
          operatorName: latestAssign?.operatorName ?? null,
          pickupLocation: latestAssign?.pickupLocation ?? null,
          destination: latestAssign?.destination ?? null,
          eta: latestAssign?.eta ?? null,
          activeTravelRequests,
        }
      : null,
  };
}

export async function buildAssistantContext(
  uid: string,
  conversationId: string | null = null,
  requestedTripId: string | null = null,
): Promise<AssistantContext> {
  const [userProfile, memory, tripCtx, recentSummary] = await Promise.all([
    getUserProfile(uid),
    getUserMemory(uid),
    getTripContext(uid),
    conversationId ? null : getRecentConversationSummary(uid),
  ]);

  let focusTrip = tripCtx.currentTrip;
  let rawFocusTripData: Record<string, any> | null = null;

  // Honor explicit client-selected tripId after verifying ownership
  if (requestedTripId) {
    try {
      const snap = await db.collection('trips').doc(requestedTripId).get();
      if (snap.exists && snap.data()?.userId === uid) {
        const d = snap.data()!;
        rawFocusTripData = d;
        focusTrip = {
          id: snap.id,
          origin: d.from ?? d.departureAirport?.city ?? 'Unknown',
          destination: d.to ?? d.destinationAirport?.city ?? 'Unknown',
          status: d.status ?? 'upcoming',
          startedAt: d.departureTime ?? null,
          endedAt: d.arrivalTime ?? null,
          title: d.title ?? null,
          flightNumber: d.flightNumber ?? null,
          airline: d.airline ?? null,
        };
      }
    } catch (e) {
      logger.warn(`[assistant/context] Could not load requestedTripId=${requestedTripId}:`, e);
    }
  } else if (!focusTrip) {
    // Fallback to nearest upcoming trip if no trip has status=='active'
    const upcoming = tripCtx.tripHistory.find((t) => t.status === 'upcoming');
    if (upcoming) focusTrip = upcoming;
  }

  let liveIntelligence: LiveTripIntelligence | null = null;
  if (focusTrip?.id) {
    if (!rawFocusTripData) {
      const rawSnap = await db.collection('trips').doc(focusTrip.id).get().catch(() => null);
      rawFocusTripData = rawSnap?.exists ? rawSnap.data() ?? null : null;
    }
    liveIntelligence = await getLiveTripIntelligence(uid, focusTrip.id, rawFocusTripData);
  }

  return {
    userProfile,
    memory,
    currentTrip: focusTrip,
    recentTrips: tripCtx.recentTrips,
    tripHistory: tripCtx.tripHistory,
    liveIntelligence,
    recentConversationSummary: recentSummary,
  };
}

/**
 * Build a system prompt string grounded in verified backend context.
 */
export function buildSystemPromptFromContext(
  context: AssistantContext,
  conversationSummary?: string | null,
): string {
  const parts: string[] = [];
  parts.push('You are TICS, a real-time travel intelligence and coordination assistant. Be concise, accurate, and actionable.');

  if (context.userProfile.name) {
    parts.push(`Traveler name: ${context.userProfile.name}.`);
  }

  if (context.currentTrip) {
    const t = context.currentTrip;
    parts.push(`FOCUSED TRIP (Verified): ${t.title || `${t.origin} to ${t.destination}`} | Route: ${t.origin} -> ${t.destination} | Status: ${t.status}.`);
    if (t.flightNumber) {
      parts.push(`Flight: ${t.flightNumber}${t.airline ? ` (${t.airline})` : ''}.`);
    }
    if (t.startedAt) parts.push(`Scheduled Departure: ${t.startedAt}.`);
    if (t.endedAt) parts.push(`Scheduled Arrival: ${t.endedAt}.`);
  } else {
    if (context.recentTrips.length > 0) {
      parts.push('Recent trips:');
      for (const t of context.recentTrips.slice(0, 3)) {
        parts.push(`- ${t.origin} -> ${t.destination} (${t.status})`);
      }
    }
    parts.push('No active or upcoming trip is currently selected.');
  }

  // Live backend intelligence (flight, weather, risks, recovery, accommodation, Last Mile)
  const live = context.liveIntelligence;
  if (live) {
    if (live.flight) {
      const f = live.flight;
      parts.push(
        `LIVE FLIGHT MONITORING (Provider: AviationStack, synced: ${f.lastSyncedAt ?? 'unknown'}): ` +
        `status=${f.normalizedStatus ?? f.status ?? 'unknown'} (raw=${f.rawProviderStatus ?? 'n/a'}), ` +
        `delay=${f.delayMinutes != null ? `${f.delayMinutes} min` : 'none reported'}, ` +
        `terminal=${f.terminal ?? 'unavailable'}, gate=${f.gate ?? 'unavailable'}, ` +
        `estimatedArrival=${f.estimatedArrival ?? 'unavailable'} (source=${f.arrivalEstimateSource ?? 'unavailable'}), ` +
        `actualArrival=${f.actualArrival ?? 'not arrived'}.`,
      );
    } else {
      parts.push('LIVE FLIGHT MONITORING: Unavailable (no live flight record synced yet).');
    }

    if (live.weather) {
      const w = live.weather;
      const arrivalFc = w.arrivalDayForecast
        ? ` | Arrival-day forecast (${w.arrivalDayForecast.date}): ${w.arrivalDayForecast.tempMinC}–${w.arrivalDayForecast.tempMaxC}°C, ${w.arrivalDayForecast.description ?? 'n/a'} (rain ${Math.round((w.arrivalDayForecast.rainProb ?? 0) * 100)}%)`
        : '';
      const metarTxt = w.metar?.icao
        ? ` | Airport METAR (${w.metar.icao}): ${w.metar.flightCategory ?? 'n/a'}${w.metar.advisory ? ` — ${w.metar.advisory}` : ''}`
        : '';
      parts.push(
        `LIVE WEATHER MONITORING (location=${w.location ?? 'destination'}): ` +
        `${w.description ?? 'unknown'}, temp=${w.tempC != null ? `${Math.round(w.tempC)}°C` : 'n/a'}, ` +
        `wind=${w.windKph != null ? `${Math.round(w.windKph)} km/h` : 'n/a'}, ` +
        `riskScore=${w.riskScore != null ? `${w.riskScore}/10` : 'n/a'} (${w.riskSummary ?? 'no summary'})${arrivalFc}${metarTxt}.`,
      );
    } else {
      parts.push('LIVE WEATHER MONITORING: Unavailable.');
    }

    if (live.alerts.length > 0) {
      parts.push('ACTIVE ALERTS & RISKS:');
      for (const a of live.alerts.slice(0, 5)) {
        parts.push(`- [${a.severity.toUpperCase()} / ${a.source ?? 'system'}] ${a.title}: ${a.message}`);
      }
    }

    if (live.recovery) {
      parts.push(
        `ACTIVE RECOVERY PLAN: status=${live.recovery.status}, disruption=${live.recovery.disruptionType ?? 'unknown'}, ` +
        `newETA=${live.recovery.newETA ?? 'unavailable'}, summary=${live.recovery.summary ?? ''}` +
        `${live.recovery.operatorNote ? `, operatorNote="${live.recovery.operatorNote}"` : ''}.`,
      );
    }

    if (live.accommodation && live.accommodation.length > 0) {
      const h = live.accommodation[0]!;
      parts.push(`ACCOMMODATION: ${h.name ?? 'Recorded'}${h.address ? ` (${h.address})` : ''}${h.checkInAt ? `, check-in ${h.checkInAt}` : ''}.`);
    }

    if (live.lastMile) {
      const lm = live.lastMile;
      if (lm.assignmentStatus) {
        parts.push(
          `LAST MILE ARRANGEMENT (Confirmed Assignment): status=${lm.assignmentStatus}, operator=${lm.operatorName ?? 'assigned'}, ` +
          `driver=${lm.driverName ?? 'pending'}, vehicle=${lm.vehicle ?? 'pending'}, pickup=${lm.pickupLocation ?? 'TBD'}, dropoff=${lm.destination ?? 'TBD'}, eta=${lm.eta ?? 'TBD'}.`,
        );
      }
      if (lm.activeTravelRequests.length > 0) {
        parts.push(
          `OPERATOR TRAVEL REQUESTS: ${lm.activeTravelRequests.map((r) => `${r.operatorName ?? 'Operator'} (${r.destination ?? 'trip'}): ${r.status}`).join('; ')}.`,
        );
      }
    }
  }

  if (context.memory) {
    const mem = context.memory;
    if (mem.preferences?.preferredTransport) {
      parts.push(`Preferred transport: ${mem.preferences.preferredTransport}.`);
    }
    if (mem.preferences?.commonRoutes && mem.preferences.commonRoutes.length > 0) {
      parts.push(`Common routes: ${mem.preferences.commonRoutes.join(', ')}.`);
    }
    if (mem.importantFacts && mem.importantFacts.length > 0) {
      parts.push('Traveler preferences/facts:');
      for (const fact of mem.importantFacts) {
        parts.push(`- ${fact}`);
      }
    }
  }

  const summary = conversationSummary ?? context.recentConversationSummary;
  if (summary) {
    parts.push(`Previous conversation summary: ${summary}`);
  }

  parts.push('');
  parts.push('GROUNDING & SAFETY RULES (STRICT):');
  parts.push('- Clearly distinguish VERIFIED FACTS (from live monitoring/records above), PROVIDER ESTIMATES, AI SUGGESTIONS, and UNAVAILABLE INFORMATION.');
  parts.push('- NEVER invent flight statuses, gate/terminal numbers, weather conditions, driver assignments, or confirmed bookings when marked unavailable.');
  parts.push('- Never represent a transportation suggestion or pending travel request as a confirmed booking.');
  parts.push('- If a trip is completed or cancelled, acknowledge that status clearly.');
  parts.push('- Keep responses concise, structured, and directly relevant to the traveler\'s question.');

  return parts.join('\n');
}