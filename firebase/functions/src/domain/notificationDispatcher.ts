/**
 * Unified Backend Notification Dispatcher.
 *
 * - Deduplicates notifications via deterministic doc IDs (`dedupKey`).
 * - Respects `users/{uid}.notificationPreferences` while permitting critical
 *   safety/cancellation alerts unless explicitly muted.
 * - Writes in-app notification docs (`notifications/{id}`) AND sends FCM push
 *   with deep-link metadata.
 * - Automatically prunes invalid/unregistered FCM tokens.
 * - Isolates failures so notification errors never break core travel workflows.
 */

import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'critical';

export interface NotificationDispatchInput {
  dedupId: string;
  userId: string;
  userType: 'traveler' | 'operator' | 'driver';
  type: string;
  title: string;
  message: string;
  priority: NotificationPriority;
  preferenceCategory?: 'tripUpdates' | 'disruptionAlerts' | 'always';
  deepLink?: string;
  data?: Record<string, string>;
  expiresInHours?: number;
}

export interface UserNotificationPrefs {
  tripUpdates?: boolean;
  disruptionAlerts?: boolean;
  emailDigest?: boolean;
}

export function shouldSendPushForPreferences(
  prefs: UserNotificationPrefs | undefined,
  category: NotificationDispatchInput['preferenceCategory'],
  priority: NotificationPriority,
): boolean {
  if (priority === 'critical' || category === 'always') return true;
  if (!prefs) return true;
  if (category === 'disruptionAlerts' && prefs.disruptionAlerts === false) return false;
  if (category === 'tripUpdates' && prefs.tripUpdates === false) return false;
  return true;
}

export function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export async function dispatchNotification(
  db: FirebaseFirestore.Firestore,
  input: NotificationDispatchInput,
): Promise<{ created: boolean; pushSent: number; prunedTokens: number }> {
  const docId = sanitizeDocId(input.dedupId);
  const notifRef = db.collection('notifications').doc(docId);

  try {
    const existing = await notifRef.get();
    if (existing.exists) {
      // Idempotent duplicate suppression
      return { created: false, pushSent: 0, prunedTokens: 0 };
    }

    const expiresAt = input.expiresInHours
      ? admin.firestore.Timestamp.fromMillis(Date.now() + input.expiresInHours * 3_600_000)
      : null;

    await notifRef.set({
      userId: input.userId,
      userType: input.userType,
      type: input.type,
      title: input.title,
      message: input.message,
      priority: input.priority,
      deepLink: input.deepLink ?? null,
      data: input.data ?? {},
      read: false,
      expiresAt,
      createdAt: FieldValue.serverTimestamp(),
    });

    const userSnap = await db.collection('users').doc(input.userId).get();
    const userData = userSnap.data() as
      | { devicePushTokens?: string[]; notificationPreferences?: UserNotificationPrefs }
      | undefined;

    const tokens = Array.isArray(userData?.devicePushTokens)
      ? userData!.devicePushTokens.filter((t) => typeof t === 'string' && t.length > 0)
      : [];

    if (
      tokens.length === 0 ||
      !shouldSendPushForPreferences(userData?.notificationPreferences, input.preferenceCategory, input.priority)
    ) {
      return { created: true, pushSent: 0, prunedTokens: 0 };
    }

    const dataPayload: Record<string, string> = {
      type: input.type,
      notificationId: docId,
      priority: input.priority,
      ...(input.deepLink ? { deepLink: input.deepLink } : {}),
      ...(input.data ?? {}),
    };

    const resolveAndroidChannel = (): string => {
      if (input.priority === 'critical') return 'critical_alerts';
      const t = input.type.toLowerCase();
      if (
        t.includes('assignment') ||
        t.includes('pickup') ||
        t.includes('ride') ||
        t.includes('driver') ||
        t.includes('transfer')
      ) {
        return 'assignments';
      }
      return 'default';
    };

    const androidChannelId = resolveAndroidChannel();
    const isHighOrCritical = input.priority === 'critical' || input.priority === 'high';

    const response = await admin.messaging().sendEachForMulticast({
      tokens,
      notification: { title: input.title, body: input.message },
      data: dataPayload,
      android: {
        priority: isHighOrCritical ? 'high' : 'normal',
        notification: {
          channelId: androidChannelId,
          visibility: 'public',
          priority: input.priority === 'critical' ? 'max' : isHighOrCritical ? 'high' : 'default',
          sound: 'default',
          color: '#1e56cd',
          tag: docId,
        },
      },
      apns: {
        headers: {
          'apns-priority': isHighOrCritical ? '10' : '5',
        },
        payload: {
          aps: {
            sound: 'default',
            ...(isHighOrCritical ? { 'interruption-level': 'time-sensitive' } : {}),
          },
        },
      },
    });

    let prunedTokens = 0;
    if (response.failureCount > 0) {
      const invalid: string[] = [];
      response.responses.forEach((r, idx) => {
        const code = r.error?.code;
        if (
          !r.success &&
          (code === 'messaging/invalid-registration-token' ||
            code === 'messaging/registration-token-not-registered')
        ) {
          invalid.push(tokens[idx]!);
        }
      });
      if (invalid.length > 0) {
        await userSnap.ref.update({
          devicePushTokens: FieldValue.arrayRemove(...invalid),
          updatedAt: FieldValue.serverTimestamp(),
        });
        prunedTokens = invalid.length;
      }
    }

    return { created: true, pushSent: response.successCount, prunedTokens };
  } catch (err) {
    logger.warn(`[notificationDispatcher] Failed to dispatch ${docId}:`, err);
    return { created: false, pushSent: 0, prunedTokens: 0 };
  }
}
