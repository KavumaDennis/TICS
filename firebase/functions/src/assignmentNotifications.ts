/**
 * Cloud Functions: Assignment & Travel Request Lifecycle Notifications + Coordination Bridge
 *
 * Triggers:
 * - notifyAssignmentCreated: onCreate assignments -> deduplicated notification + FCM push
 * - notifyAssignmentUpdated: onUpdate assignments -> deduplicated status notification + FCM push
 * - bridgeConfirmedTravelRequest: onUpdate travelRequests -> automatically establishes
 *   canonical `travelerOperators/{travelerId}_{operatorId}` link when a trip-linked request
 *   is confirmed or attached to a trip, unifying Flow A (Last Mile) and Flow B (Marketplace).
 */

import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { dispatchNotification } from './domain/notificationDispatcher';

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();

interface AssignmentData {
  tripId?: string;
  travelerId?: string;
  travelerName?: string;
  operatorId?: string;
  driverId?: string;
  driverUid?: string;
  driverName?: string;
  vehicle?: string;
  plateNumber?: string;
  pickupLocation?: string;
  eta?: string;
  status?: string;
  destination?: string;
}

/**
 * Send deduplicated in-app + FCM notification to traveler when pickup is assigned.
 */
export const notifyAssignmentCreated = onDocumentCreated(
  'assignments/{assignmentId}',
  async (event) => {
    const assignment = event.data?.data() as AssignmentData | undefined;
    const { assignmentId } = event.params;

    if (!assignment?.travelerId || !assignment?.driverName) {
      logger.info(`[assignmentNotifications] Skipping create notification ${assignmentId}: missing travelerId or driverName`);
      return;
    }

    const eta = assignment.eta
      ? (() => {
          const parsed = new Date(assignment.eta);
          return Number.isFinite(parsed.getTime())
            ? parsed.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
            : assignment.eta;
        })()
      : 'TBD';

    await dispatchNotification(db, {
      dedupId: `assignment_${assignmentId}_created`,
      userId: assignment.travelerId,
      userType: 'traveler',
      type: 'driver_assigned',
      title: 'Pickup Confirmed',
      message: `Driver ${assignment.driverName}${assignment.vehicle ? ` (${assignment.vehicle})` : ''} assigned. ETA: ${eta}.`,
      priority: 'high',
      preferenceCategory: 'tripUpdates',
      deepLink: `/last-mile/tracking?assignmentId=${assignmentId}${assignment.tripId ? `&tripId=${assignment.tripId}` : ''}`,
      data: {
        type: 'assignment_created',
        assignmentId,
        tripId: assignment.tripId || '',
        travelerId: assignment.travelerId,
        status: assignment.status || 'assigned',
        driverName: assignment.driverName,
        vehicle: assignment.vehicle || '',
        plateNumber: assignment.plateNumber || '',
        eta: assignment.eta || '',
      },
      expiresInHours: 48,
    });

    // Also notify the assigned mobile driver (if linked to a Firebase Auth UID)
    if (assignment.driverUid && assignment.driverUid !== assignment.travelerId) {
      await dispatchNotification(db, {
        dedupId: `assignment_${assignmentId}_driver_assigned`,
        userId: assignment.driverUid,
        userType: 'driver',
        type: 'driver_new_assignment',
        title: 'New Pickup Assigned',
        message: `Pickup for ${assignment.travelerName || 'Traveler'} at ${assignment.pickupLocation || 'Airport Arrival'}. ETA: ${eta}.`,
        priority: 'high',
        preferenceCategory: 'tripUpdates',
        deepLink: `/driver/assignment/${assignmentId}`,
        data: {
          type: 'driver_new_assignment',
          assignmentId,
          tripId: assignment.tripId || '',
          travelerId: assignment.travelerId,
          status: assignment.status || 'assigned',
          pickupLocation: assignment.pickupLocation || '',
          eta: assignment.eta || '',
        },
        expiresInHours: 48,
      });
    }
  },
);

/**
 * Send deduplicated in-app + FCM notification when assignment status changes.
 */
export const notifyAssignmentUpdated = onDocumentUpdated(
  'assignments/{assignmentId}',
  async (event) => {
    const before = event.data?.before?.data() as AssignmentData | undefined;
    const after = event.data?.after?.data() as AssignmentData | undefined;
    const { assignmentId } = event.params;

    if (!before || !after || before.status === after.status || !after.travelerId) {
      return;
    }

    const status = String(after.status ?? '').toLowerCase();
    const statusMessages: Record<string, { title: string; body: string; notifType: string }> = {
      en_route: {
        title: 'Driver En Route',
        body: `${after.driverName || 'Your driver'} is on the way to pick you up.`,
        notifType: 'driver_en_route',
      },
      driver_en_route: {
        title: 'Driver En Route',
        body: `${after.driverName || 'Your driver'} is on the way to pick you up.`,
        notifType: 'driver_en_route',
      },
      arrived: {
        title: 'Driver Arrived',
        body: `${after.driverName || 'Your driver'} has arrived at ${after.pickupLocation || 'the pickup location'}.`,
        notifType: 'driver_arrived',
      },
      driver_arrived: {
        title: 'Driver Has Arrived',
        body: `${after.driverName || 'Your driver'} has arrived${after.vehicle ? ` in a ${after.vehicle}` : ''}${after.plateNumber ? ` (${after.plateNumber})` : ''}.`,
        notifType: 'driver_arrived',
      },
      picked_up: {
        title: 'Pickup Complete',
        body: `You have been picked up by ${after.driverName || 'your driver'}.`,
        notifType: 'ride_started',
      },
      ride_started: {
        title: 'Ride Started',
        body: `Your ride to ${after.destination || 'your destination'} has started.`,
        notifType: 'ride_started',
      },
      in_progress: {
        title: 'Ride In Progress',
        body: `Your ride to ${after.destination || 'your destination'} is underway.`,
        notifType: 'ride_started',
      },
      near_destination: {
        title: 'Near Destination',
        body: `Approaching ${after.destination || 'your destination'}.`,
        notifType: 'near_destination',
      },
      completed: {
        title: 'Ride Completed',
        body: `You have arrived at ${after.destination || 'your destination'}.`,
        notifType: 'ride_completed',
      },
      cancelled: {
        title: 'Ride Cancelled',
        body: 'Your ride has been cancelled. Contact your operator if you need a replacement pickup.',
        notifType: 'ride_cancelled',
      },
    };

    const msg = statusMessages[status];
    if (!msg) return;

    await dispatchNotification(db, {
      dedupId: `assignment_${assignmentId}_status_${status}`,
      userId: after.travelerId,
      userType: 'traveler',
      type: msg.notifType,
      title: msg.title,
      message: msg.body,
      priority: status === 'cancelled' || status === 'driver_arrived' || status === 'arrived' ? 'high' : 'normal',
      preferenceCategory: status === 'cancelled' ? 'disruptionAlerts' : 'tripUpdates',
      deepLink: `/last-mile/tracking?assignmentId=${assignmentId}${after.tripId ? `&tripId=${after.tripId}` : ''}`,
      data: {
        type: 'assignment_updated',
        assignmentId,
        tripId: after.tripId || '',
        travelerId: after.travelerId,
        status,
        driverName: after.driverName || '',
        vehicle: after.vehicle || '',
        plateNumber: after.plateNumber || '',
        eta: after.eta || '',
      },
      expiresInHours: 48,
    });
  },
);

/**
 * Bridge confirmed trip-linked travelRequests into canonical `travelerOperators/{travelerId}_{operatorId}`
 * so Last Mile coordination and tenant-scoped Operator Portal views automatically stay in sync.
 */
export const bridgeConfirmedTravelRequest = onDocumentUpdated(
  'travelRequests/{requestId}',
  async (event) => {
    const before = event.data?.before?.data() as Record<string, any> | undefined;
    const after = event.data?.after?.data() as Record<string, any> | undefined;
    const { requestId } = event.params;

    if (!before || !after) return;

    const becameConfirmed = before.status !== 'confirmed' && after.status === 'confirmed';
    const tripAttachedWhileConfirmed =
      after.status === 'confirmed' && !before.tripId && Boolean(after.tripId);

    if ((becameConfirmed || tripAttachedWhileConfirmed) && after.travelerId && after.operatorId) {
      const linkId = `${after.travelerId}_${after.operatorId}`;
      try {
        const opSnap = await db.collection('users').doc(after.operatorId).get();
        const opData = opSnap.data() ?? {};
        await db.collection('travelerOperators').doc(linkId).set(
          {
            travelerId: after.travelerId,
            operatorId: after.operatorId,
            operatorName: after.operatorName || opData.lodgeName || opData.name || 'Operator',
            operatorPhone: opData.contactPhone || opData.phone || '',
            operatorLogo: opData.logoUrl || '',
            travelerName: after.travelerName || null,
            tripId: after.tripId || null,
            travelRequestId: requestId,
            active: true,
            assignedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        if (after.tripId) {
          await db.collection('trips').doc(after.tripId).set(
            {
              lastMileStatus: 'scheduled',
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
        }
        logger.info(`[bridgeConfirmedTravelRequest] Synced link ${linkId} for request ${requestId}`);
      } catch (err) {
        logger.warn(`[bridgeConfirmedTravelRequest] Failed to sync link ${linkId}:`, err);
      }
    }

    // Dispatch server-side notification on operator proposal/decline or traveler cancel/complete
    if (before.status !== after.status) {
      if (after.status === 'accepted' || after.status === 'declined') {
        await dispatchNotification(db, {
          dedupId: `travel_req_${requestId}_${after.status}`,
          userId: after.travelerId,
          userType: 'traveler',
          type: 'travel_request_response',
          title: after.status === 'accepted' ? 'Proposal Received' : 'Request Declined',
          message:
            after.status === 'accepted'
              ? `${after.operatorName || 'Your operator'} sent a proposal for ${after.destination || 'your trip'}.`
              : `${after.operatorName || 'An operator'} declined your request for ${after.destination || 'your trip'}.`,
          priority: 'high',
          preferenceCategory: 'tripUpdates',
          deepLink: '/operator/trip-requests',
          data: { requestId, status: after.status, tripId: String(after.tripId ?? '') },
          expiresInHours: 72,
        });
      } else if (after.status === 'cancelled' || after.status === 'completed') {
        await dispatchNotification(db, {
          dedupId: `travel_req_${requestId}_op_${after.status}`,
          userId: after.operatorId,
          userType: 'operator',
          type: after.status === 'cancelled' ? 'travel_request_cancelled' : 'travel_request_completed',
          title: after.status === 'cancelled' ? 'Booking Cancelled' : 'Booking Completed',
          message: `${after.travelerName || 'A traveler'} marked request for ${after.destination || 'a trip'} as ${after.status}.`,
          priority: after.status === 'cancelled' ? 'high' : 'normal',
          preferenceCategory: 'tripUpdates',
          deepLink: '/travel-requests',
          data: { requestId, status: after.status, tripId: String(after.tripId ?? '') },
          expiresInHours: 72,
        });
      }
    }
  },
);

/**
 * Send push + in-app notifications when a new contextual chat message is posted
 * in `conversations/{convId}/messages/{msgId}` (Traveler <-> Driver/Operator).
 */
export const notifyConversationMessage = onDocumentCreated(
  'conversations/{convId}/messages/{msgId}',
  async (event) => {
    const msg = event.data?.data() as
      | { senderId?: string; senderRole?: string; type?: string; text?: string }
      | undefined;
    const { convId, msgId } = event.params;

    if (!msg?.text || !msg.senderId || msg.senderRole === 'system' || msg.type === 'system_event') {
      return;
    }

    const convSnap = await db.collection('conversations').doc(convId).get();
    if (!convSnap.exists) return;
    const conv = convSnap.data() as {
      entityType?: string;
      entityId?: string;
      tripId?: string | null;
      travelerId?: string;
      operatorId?: string;
      driverUid?: string;
      participantIds?: string[];
    };

    const recipients = new Set<string>();
    if (Array.isArray(conv.participantIds)) {
      for (const uid of conv.participantIds) {
        if (uid && uid !== msg.senderId && uid !== 'system') recipients.add(uid);
      }
    }
    if (conv.travelerId && conv.travelerId !== msg.senderId) recipients.add(conv.travelerId);
    if (conv.driverUid && conv.driverUid !== msg.senderId) recipients.add(conv.driverUid);
    if (conv.operatorId && conv.operatorId !== msg.senderId) recipients.add(conv.operatorId);

    if (recipients.size === 0) return;

    const senderLabel =
      msg.senderRole === 'driver'
        ? 'Your Driver'
        : msg.senderRole === 'operator'
          ? 'Your Operator'
          : 'Traveler';
    const preview = msg.text.trim().slice(0, 140);

    await Promise.all(
      Array.from(recipients).map((recipientId) => {
        const isDriverRecipient = Boolean(conv.driverUid && recipientId === conv.driverUid);
        const isTravelerRecipient = Boolean(conv.travelerId && recipientId === conv.travelerId);
        const userType: 'traveler' | 'operator' | 'driver' = isDriverRecipient
          ? 'driver'
          : isTravelerRecipient
            ? 'traveler'
            : 'operator';

        const deepLink =
          conv.entityType === 'assignment' && conv.entityId
            ? isDriverRecipient
              ? `/driver/assignment/${conv.entityId}`
              : `/last-mile/tracking?assignmentId=${conv.entityId}${conv.tripId ? `&tripId=${conv.tripId}` : ''}`
            : '/alerts-center';

        return dispatchNotification(db, {
          dedupId: `conv_${convId}_msg_${msgId}_to_${recipientId}`,
          userId: recipientId,
          userType,
          type: 'chat_message',
          title: `Message from ${senderLabel}`,
          message: preview,
          priority: 'high',
          preferenceCategory: 'tripUpdates',
          deepLink,
          data: {
            type: 'chat_message',
            conversationId: convId,
            entityType: conv.entityType || '',
            entityId: conv.entityId || '',
            senderRole: msg.senderRole || '',
          },
          expiresInHours: 48,
        });
      }),
    );
  },
);
