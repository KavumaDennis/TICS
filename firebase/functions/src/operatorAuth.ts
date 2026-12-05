/**
 * Server-Managed Operator Authentication, Custom Claims, Approval-Controlled
 * Onboarding & Tenant-Verified Operator Trip Briefing.
 */

import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { GEMINI_API_KEY } from './secrets';

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();

async function isCallerAdmin(req: { auth?: { uid: string; token?: Record<string, any> } }): Promise<boolean> {
  if (!req.auth?.uid) return false;
  if (req.auth.token?.role === 'admin') return true;
  const snap = await db.collection('users').doc(req.auth.uid).get();
  return snap.data()?.role === 'admin';
}

async function isCallerOperator(req: { auth?: { uid: string; token?: Record<string, any> } }): Promise<boolean> {
  if (!req.auth?.uid) return false;
  if (req.auth.token?.role === 'operator' || req.auth.token?.role === 'admin') return true;
  const snap = await db.collection('users').doc(req.auth.uid).get();
  const role = snap.data()?.role;
  return role === 'operator' || role === 'admin';
}

/**
 * Approval-controlled operator onboarding.
 * Authenticated applicants submit their organization details; an administrator
 * must approve the application before `role: 'operator'` custom claims are issued.
 */
export const requestOperatorOnboarding = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  const data = (req.data ?? {}) as {
    name?: string;
    email?: string;
    country?: string;
    operatingCountries?: string[];
    services?: string[];
    lodgeName?: string;
    phone?: string;
  };

  const name = String(data.name ?? '').trim();
  // Always trust the verified Firebase Auth token email rather than client-supplied email
  // to prevent email spoofing in users/{uid}.email.
  const email = String(req.auth?.token?.email ?? '').trim().toLowerCase();
  const country = String(data.country ?? '').trim();
  const lodgeName = String(data.lodgeName ?? '').trim();
  const phone = String(data.phone ?? '').trim();
  const rawCountries = Array.isArray(data.operatingCountries) ? data.operatingCountries : [];
  const operatingCountries = Array.from(
    new Set(
      [country, ...rawCountries]
        .map((c) => String(c ?? '').trim())
        .filter(Boolean),
    ),
  );
  const services = Array.isArray(data.services)
    ? Array.from(new Set(data.services.map((s) => String(s ?? '').trim().toLowerCase()).filter(Boolean)))
    : [];

  if (!name || !email || !country) {
    throw new HttpsError('invalid-argument', 'name, email, and country are required.');
  }
  if (services.length === 0) {
    throw new HttpsError('invalid-argument', 'Please select at least one service you offer.');
  }

  // Ensure a basic traveler user doc exists without granting operator role
  await db.collection('users').doc(uid).set(
    {
      email,
      name,
      country,
      operatingCountries,
      services,
      ...(lodgeName ? { lodgeName } : {}),
      ...(phone ? { phone } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  // Store pending application for admin approval
  await db.collection('operatorApplications').doc(uid).set(
    {
      applicantId: uid,
      name,
      email,
      country,
      operatingCountries,
      services,
      lodgeName: lodgeName || name,
      phone: phone || null,
      status: 'pending',
      submittedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  logger.info(`[operatorAuth] Operator onboarding application submitted for ${uid}`);
  return { ok: true, status: 'pending' };
});

/**
 * Admin-only approval callable: promotes an applicant to `operator`, sets
 * Firebase Auth Custom Claims (`role: 'operator'`), updates `users/{uid}.role`,
 * and initializes the public `operators/{uid}` catalog document.
 */
export const approveOperatorApplication = onCall(async (req) => {
  if (!(await isCallerAdmin(req))) {
    throw new HttpsError('permission-denied', 'Administrator role required.');
  }

  const applicantId = String((req.data as any)?.applicantId ?? '').trim();
  const decision = String((req.data as any)?.decision ?? 'approved');
  if (!applicantId) {
    throw new HttpsError('invalid-argument', 'applicantId is required.');
  }
  if (decision !== 'approved' && decision !== 'rejected') {
    throw new HttpsError('invalid-argument', 'decision must be approved or rejected.');
  }

  const appRef = db.collection('operatorApplications').doc(applicantId);
  const appSnap = await appRef.get();
  const appData = appSnap.data() ?? {};

  if (decision === 'rejected') {
    await appRef.set(
      {
        status: 'rejected',
        reviewedBy: req.auth!.uid,
        reviewedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return { ok: true, status: 'rejected' };
  }

  // Issue server-managed Auth Custom Claims
  const userRecord = await admin.auth().getUser(applicantId);
  const existingClaims = userRecord.customClaims ?? {};
  await admin.auth().setCustomUserClaims(applicantId, {
    ...existingClaims,
    role: 'operator',
    operatorId: applicantId,
  });

  const approvedCountry = String(appData.country ?? '').trim();
  const approvedOperatingCountries: string[] = Array.isArray(appData.operatingCountries) && appData.operatingCountries.length
    ? appData.operatingCountries
    : approvedCountry
      ? [approvedCountry]
      : [];
  const approvedServices: string[] = Array.isArray(appData.services) ? appData.services : [];

  const batch = db.batch();
  batch.set(
    db.collection('users').doc(applicantId),
    {
      role: 'operator',
      active: true,
      name: appData.name ?? userRecord.displayName ?? '',
      lodgeName: appData.lodgeName ?? appData.name ?? '',
      country: approvedCountry,
      operatingCountries: approvedOperatingCountries,
      services: approvedServices,
      email: appData.email ?? userRecord.email ?? '',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  batch.set(
    db.collection('operators').doc(applicantId),
    {
      operatorId: applicantId,
      name: appData.name ?? userRecord.displayName ?? '',
      lodgeName: appData.lodgeName ?? appData.name ?? '',
      country: approvedCountry,
      operatingCountries: approvedOperatingCountries,
      services: approvedServices,
      contactEmail: appData.email ?? userRecord.email ?? '',
      active: true,
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  batch.set(
    appRef,
    {
      status: 'approved',
      reviewedBy: req.auth!.uid,
      reviewedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await batch.commit();

  logger.info(`[operatorAuth] Approved operator ${applicantId} by admin ${req.auth!.uid}`);
  return { ok: true, status: 'approved' };
});

/**
 * Allows an already-verified operator/admin (from server-locked `users/{uid}.role`)
 * to synchronize their Firebase Auth Custom Claims (`role`, `operatorId`).
 */
export const syncOperatorClaims = onCall(async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');

  const userSnap = await db.collection('users').doc(uid).get();
  const role = userSnap.data()?.role;
  // Never mint 'admin' custom claims from Firestore — admin claims must be
  // provisioned out-of-band via Admin SDK scripts only.
  if (role !== 'operator') {
    throw new HttpsError('permission-denied', 'Account is not an approved operator.');
  }

  const userRecord = await admin.auth().getUser(uid);
  const existing = userRecord.customClaims ?? {};
  if (existing.role !== role || existing.operatorId !== uid) {
    await admin.auth().setCustomUserClaims(uid, {
      ...existing,
      role,
      operatorId: uid,
    });
  }

  return { ok: true, role };
});

/**
 * Replaces the Web Portal's fake client-side "Ask AI" template in TravelerDetailPage.
 * Verifies strict tenant authorization (active travelerOperators link or admin),
 * gathers authoritative trip, flight, weather, alerts, recovery, and assignment
 * records from Firestore, and returns a grounded operational briefing (with
 * optional Gemini synthesis and deterministic verified-fact fallback).
 */
export const operatorTripBriefing = onCall(
  { secrets: [GEMINI_API_KEY] },
  async (req) => {
    const operatorUid = req.auth?.uid;
    if (!operatorUid) throw new HttpsError('unauthenticated', 'Sign in required.');
    if (!(await isCallerOperator(req))) {
      throw new HttpsError('permission-denied', 'Operator role required.');
    }

    const tripId = String((req.data as any)?.tripId ?? '').trim();
    const question = String((req.data as any)?.question ?? 'Summarize current operational status and recommended actions for this arrival.').trim().slice(0, 500);
    if (!tripId) throw new HttpsError('invalid-argument', 'tripId is required.');

    const tripSnap = await db.collection('trips').doc(tripId).get();
    if (!tripSnap.exists) throw new HttpsError('not-found', 'Trip not found.');
    const trip = tripSnap.data()!;
    const travelerId = String(trip.userId ?? '');

    // Enforce strict tenant isolation: operator must be linked to this traveler or be admin
    const adminUser = await isCallerAdmin(req);
    if (!adminUser) {
      const linkSnap = await db.collection('travelerOperators').doc(`${travelerId}_${operatorUid}`).get();
      const recoverySnap = await db.collection('recoveryPlans').doc(tripId).get();
      const hasLink = linkSnap.exists && linkSnap.data()?.active === true;
      const hasRecovery = recoverySnap.exists && recoverySnap.data()?.operatorId === operatorUid;
      if (!hasLink && !hasRecovery) {
        throw new HttpsError('permission-denied', 'You are not linked to this traveler or trip.');
      }
    }

    const [flightSnap, weatherSnap, alertsSnap, recoverySnap, assignSnap] = await Promise.all([
      db.collection('flight_monitoring').doc(tripId).get(),
      db.collection('weather_monitoring').doc(tripId).get(),
      db.collection('alerts').where('tripId', '==', tripId).limit(10).get(),
      db.collection('recoveryPlans').doc(tripId).get(),
      db.collection('assignments').where('tripId', '==', tripId).where('operatorId', '==', operatorUid).limit(5).get(),
    ]);

    const flight = flightSnap.exists ? flightSnap.data() : null;
    const weather = weatherSnap.exists ? weatherSnap.data() : null;
    const alerts = alertsSnap.docs.map((d) => d.data());
    const recovery = recoverySnap.exists ? recoverySnap.data() : null;
    const assignments = assignSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const facts: string[] = [
      `Trip: ${trip.title ?? 'Untitled'} (${trip.from ?? '?'} -> ${trip.to ?? '?'})`,
      `Trip Status: ${trip.status ?? 'unknown'} | Monitoring: ${trip.monitoringStatus ?? 'unknown'} | Last Mile: ${trip.lastMileStatus ?? 'none'}`,
      `Scheduled Arrival: ${trip.arrivalTime ?? 'unknown'}`,
      flight
        ? `Flight ${flight.flightNumber ?? trip.flightNumber ?? ''}: status=${flight.normalizedStatus ?? flight.status ?? 'unknown'}, delay=${flight.delayMinutes ?? 0}m, terminal=${flight.terminal ?? 'N/A'}, gate=${flight.gate ?? 'N/A'}`
        : `Flight Monitoring: unavailable`,
      weather
        ? `Weather (${weather.location ?? trip.to}): ${weather.description ?? 'unknown'}, ${weather.tempC ?? '?'}°C, riskScore=${weather.riskScore ?? 0}/10`
        : `Weather Monitoring: unavailable`,
      `Active Alerts: ${alerts.length}${alerts.length ? ` (${alerts.slice(0, 3).map((a) => `${a.severity}: ${a.title}`).join('; ')})` : ''}`,
      recovery
        ? `Recovery Plan: status=${recovery.status}, disruption=${recovery.disruption?.type ?? 'unknown'}, newETA=${recovery.newETA ?? 'N/A'}`
        : `Recovery Plan: none active`,
      `Operator Assignments: ${assignments.length}${assignments.length ? ` (latest status: ${(assignments[0] as any).status}, driver: ${(assignments[0] as any).driverName ?? 'unassigned'})` : ''}`,
    ];

    // Deterministic verified-fact fallback (used if Gemini is unavailable)
    const fallbackBriefing = [
      'Verified Operational Snapshot:',
      ...facts.map((f) => `• ${f}`),
    ].join('\n');

    const apiKey = GEMINI_API_KEY.value() || process.env.GEMINI_API_KEY || '';
    if (!apiKey) {
      return { briefing: fallbackBriefing, source: 'verified_facts', generatedAt: new Date().toISOString() };
    }

    const prompt = [
      'You are TICS Operations Briefing Assistant for a licensed tour/transfer operator.',
      'Use ONLY the verified facts below. Never invent flight times, driver availability, or weather.',
      'Clearly separate verified facts from operational recommendations in 4-6 concise bullet points.',
      '',
      'VERIFIED FACTS:',
      ...facts,
      '',
      `OPERATOR QUESTION: ${question}`,
    ].join('\n');

    for (const model of ['gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.3, maxOutputTokens: 512 },
            }),
            signal: controller.signal,
          },
        );
        clearTimeout(timer);

        if (resp.ok) {
          const json: any = await resp.json();
          const text = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (text) {
            return { briefing: text, source: `gemini:${model}`, generatedAt: new Date().toISOString() };
          }
        }
      } catch (e) {
        logger.warn(`[operatorTripBriefing] ${model} failed:`, e);
      }
    }

    return { briefing: fallbackBriefing, source: 'verified_facts_fallback', generatedAt: new Date().toISOString() };
  },
);
