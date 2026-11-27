/**
 * operatorMetrics.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Closed-loop trust & execution metrics for the TICS Operator Ecosystem.
 *
 * Computes verified, un-gameable operator reliability signals from real
 * `travelRequests` history:
 *  - avgResponseMinutes (real latency from request creation to operator response)
 *  - acceptanceRate (accepted+confirmed+completed / responded)
 *  - completedBookings (count of delivered bookings)
 *  - completionRate (completed / (confirmed + completed))
 *
 * Written exclusively by Cloud Functions (Admin SDK) to `operators/{operatorId}`
 * and consumed by `OperatorMatchingService` on mobile.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { FieldValue } from 'firebase-admin/firestore';

export interface TravelRequestMetricSample {
  status?: string;
  createdAt?: any;
  operatorResponse?: {
    decision?: string;
    respondedAt?: any;
  } | null;
}

export interface OperatorPerformanceMetrics {
  avgResponseMinutes: number | null;
  acceptanceRate: number | null;
  completedBookings: number;
  completionRate: number | null;
  totalHandledRequests: number;
}

function toMillis(value: any): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

export function computeOperatorPerformanceMetrics(
  samples: TravelRequestMetricSample[],
): OperatorPerformanceMetrics {
  const responseMinutes: number[] = [];
  let responded = 0;
  let accepted = 0;
  let confirmedOrCompleted = 0;
  let completedBookings = 0;

  for (const sample of samples) {
    const status = String(sample.status || '').toLowerCase();
    const createdMs = toMillis(sample.createdAt);
    const respondedMs = toMillis(sample.operatorResponse?.respondedAt);

    if (createdMs != null && respondedMs != null && respondedMs >= createdMs) {
      const diffMins = (respondedMs - createdMs) / 60_000;
      // Ignore implausible >30d clock outliers
      if (diffMins <= 43_200) {
        responseMinutes.push(diffMins);
      }
    }

    const decision = String(sample.operatorResponse?.decision || '').toLowerCase();
    if (decision === 'accepted' || status === 'accepted' || status === 'confirmed' || status === 'completed') {
      responded++;
      accepted++;
    } else if (decision === 'declined' || status === 'declined') {
      responded++;
    }

    if (status === 'confirmed' || status === 'completed') {
      confirmedOrCompleted++;
    }
    if (status === 'completed') {
      completedBookings++;
    }
  }

  let avgResponseMinutes: number | null = null;
  if (responseMinutes.length > 0) {
    responseMinutes.sort((a, b) => a - b);
    const mid = Math.floor(responseMinutes.length / 2);
    const median =
      responseMinutes.length % 2 === 0
        ? (responseMinutes[mid - 1]! + responseMinutes[mid]!) / 2
        : responseMinutes[mid]!;
    avgResponseMinutes = Math.max(1, Math.round(median));
  }

  const acceptanceRate = responded > 0 ? Math.round((accepted / responded) * 1000) / 1000 : null;
  const completionRate =
    confirmedOrCompleted > 0
      ? Math.round((completedBookings / confirmedOrCompleted) * 1000) / 1000
      : null;

  return {
    avgResponseMinutes,
    acceptanceRate,
    completedBookings,
    completionRate,
    totalHandledRequests: responded,
  };
}

export const syncOperatorMetricsOnTravelRequest = onDocumentWritten(
  'travelRequests/{requestId}',
  async (event) => {
    const beforeOp = event.data?.before?.data()?.operatorId as string | undefined;
    const afterOp = event.data?.after?.data()?.operatorId as string | undefined;
    const operatorIds = Array.from(new Set([beforeOp, afterOp].filter((id): id is string => !!id)));
    if (operatorIds.length === 0) return;

    const db = admin.firestore();

    await Promise.all(
      operatorIds.map(async (operatorId) => {
        try {
          const snap = await db
            .collection('travelRequests')
            .where('operatorId', '==', operatorId)
            .limit(200)
            .get();

          const samples = snap.docs.map((d) => d.data() as TravelRequestMetricSample);
          const metrics = computeOperatorPerformanceMetrics(samples);

          await db.collection('operators').doc(operatorId).set(
            {
              avgResponseMinutes: metrics.avgResponseMinutes,
              acceptanceRate: metrics.acceptanceRate,
              completedBookings: metrics.completedBookings,
              completionRate: metrics.completionRate,
              totalHandledRequests: metrics.totalHandledRequests,
              metricsUpdatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
        } catch (err) {
          logger.warn(`syncOperatorMetricsOnTravelRequest failed for operator=${operatorId}`, err);
        }
      }),
    );
  },
);
