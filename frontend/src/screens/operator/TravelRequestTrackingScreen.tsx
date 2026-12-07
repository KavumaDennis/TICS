/**
 * TravelRequestTrackingScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * "My Requests & Bookings" — the traveler's single place to track every
 * operator request: standalone or trip-linked, pending proposals, confirmed
 * bookings and completed services.
 *
 * A confirmed request IS the booking record. Nothing here creates a trip
 * implicitly; the traveler can keep a booking standalone, attach it to an
 * existing trip, or start a trip around it.
 */

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { showAppAlert } from '@/src/components/AlertModal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import BottomSheet from '@/src/components/ui/BottomSheet';
import PersistentTabBar from '@/src/components/PersistentTabBar';
import { SafeText } from '@/src/components/responsive/SafeText';
import {
  TRAVEL_REQUEST_STATUS_META,
  type TravelRequestDoc,
} from '@/src/firebase/travelRequestTypes';
import {
  attachTravelRequestToTrip,
  cancelTravelRequest,
  completeTravelRequest,
  confirmTravelRequest,
  listenToTravelerTravelRequests,
} from '@/src/services/TravelRequestService';
import { notifyOperatorBookingConfirmed } from '@/src/services/NotificationService';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useTripStore } from '@/src/store/tripStore';
import EcosystemChatModal from '@/src/components/EcosystemChatModal';
import VerifiedReviewModal from '@/src/components/VerifiedReviewModal';
import { useUserDocStore } from '@/src/store/userDocStore';
import {
  createEscrowPayment,
  openFlutterwaveCheckout,
  verifyFlutterwavePayment,
  type PaymentRailId,
} from '@/src/services/EcosystemService';
import { formatDateOnly } from '@/src/utils/tripDescriptionValidation';

type RequestItem = TravelRequestDoc & { id: string };
type FilterKey = 'all' | 'pending' | 'accepted' | 'confirmed' | 'completed' | 'closed';
type BusyAction = 'confirm' | 'cancel' | 'complete' | 'attach';

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'accepted', label: 'Proposals' },
  { key: 'confirmed', label: 'Bookings' },
  { key: 'completed', label: 'Completed' },
  { key: 'closed', label: 'Closed' },
];

function matchesFilter(item: RequestItem, filter: FilterKey): boolean {
  if (filter === 'all') return true;
  if (filter === 'closed') return item.status === 'declined' || item.status === 'cancelled';
  return item.status === filter;
}

function statusMeta(status: string) {
  return (
    TRAVEL_REQUEST_STATUS_META[status as keyof typeof TRAVEL_REQUEST_STATUS_META] ?? {
      label: status,
      color: '#64748b',
      step: 0,
    }
  );
}

function formatProposalPrice(item: RequestItem): string | null {
  const price = item.operatorResponse?.proposedPrice;
  if (price == null) return null;
  const currency = item.operatorResponse?.currency || item.currency || '';
  return `${currency ? `${currency} ` : ''}${price}`;
}

export default function TravelRequestTrackingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const uid = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const trips = useTripStore((s) => s.trips);

  const [requests, setRequests] = useState<RequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [busyAction, setBusyAction] = useState<Record<string, BusyAction>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [manageTarget, setManageTarget] = useState<RequestItem | null>(null);
  const [chatTarget, setChatTarget] = useState<RequestItem | null>(null);
  const [reviewTarget, setReviewTarget] = useState<RequestItem | null>(null);
  const [payingId, setPayingId] = useState<string | null>(null);

  const userDoc = useUserDocStore((s) => s.doc);
  const preferredRail = ((userDoc as any)?.preferredPaymentRail as PaymentRailId | undefined) || 'flutterwave';

  const handleEscrowPay = async (item: RequestItem) => {
    const quotedPrice = Number(item.operatorResponse?.proposedPrice);
    if (!Number.isFinite(quotedPrice) || quotedPrice <= 0) {
      showAppAlert(
        'Quote Required',
        'Wait for the operator to provide an official quoted price before initiating escrow payment.',
      );
      return;
    }
    setPayingId(item.id);
    try {
      const checkout = await createEscrowPayment({
        travelRequestId: item.id,
        method: preferredRail,
      });
      if (!checkout.checkoutUrl) {
        throw new Error('Flutterwave checkout link was not returned.');
      }
      const browserRes = await openFlutterwaveCheckout(checkout.checkoutUrl);
      const verified = await verifyFlutterwavePayment({
        paymentId: checkout.paymentId,
        txRef: browserRes.txRef || checkout.txRef,
        transactionId: browserRes.transactionId,
      });
      if (verified.status === 'escrow_held') {
        showAppAlert(
          'Escrow Funded & Verified',
          `Receipt ${verified.receiptNumber || checkout.receiptNumber}\nTotal: ${checkout.currency} ${(checkout.totalCharged ?? checkout.amount).toFixed(2)}${checkout.feeWaived ? ' (0% Service Fee Waived!)' : ''}`,
        );
      } else if (browserRes.cancelled || verified.status === 'failed') {
        showAppAlert('Payment Cancelled', 'Escrow checkout was not completed. You can retry anytime.');
      } else {
        showAppAlert(
          'Pending Verification',
          'Your Flutterwave payment is processing. Check Payments & Escrow Wallet to verify status.',
        );
      }
    } catch (e: any) {
      showAppAlert('Escrow Payment', e?.message || 'Could not process escrow payment.');
    } finally {
      setPayingId(null);
    }
  };

  useEffect(() => {
    if (!uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const unsub = listenToTravelerTravelRequests(
      uid,
      (items) => {
        setRequests(items);
        setLoading(false);
      },
      (err) => {
        setError(err.message || 'Failed to load requests.');
        setLoading(false);
      },
    );
    return () => unsub();
  }, [uid, retryTick]);

  const counts = useMemo(() => {
    const base: Record<FilterKey, number> = {
      all: requests.length,
      pending: 0,
      accepted: 0,
      confirmed: 0,
      completed: 0,
      closed: 0,
    };
    for (const item of requests) {
      if (item.status === 'pending') base.pending++;
      else if (item.status === 'accepted') base.accepted++;
      else if (item.status === 'confirmed') base.confirmed++;
      else if (item.status === 'completed') base.completed++;
      else if (item.status === 'declined' || item.status === 'cancelled') base.closed++;
    }
    return base;
  }, [requests]);

  const visibleRequests = useMemo(
    () => requests.filter((item) => matchesFilter(item, filter)),
    [requests, filter],
  );

  const tripFor = useCallback(
    (tripId?: string | null) => (tripId ? trips.find((t) => t.id === tripId) ?? null : null),
    [trips],
  );

  const runAction = useCallback(
    async (item: RequestItem, action: BusyAction, extra?: { tripId?: string }) => {
      setActionError(null);
      setBusyAction((prev) => ({ ...prev, [item.id]: action }));
      try {
        if (action === 'confirm') {
          await confirmTravelRequest(item.id);
          await notifyOperatorBookingConfirmed(
            item.operatorId,
            user?.name || user?.email || 'A traveler',
            item.destination,
            item.id,
          ).catch(() => { });
        } else if (action === 'cancel') {
          await cancelTravelRequest(item.id);
        } else if (action === 'complete') {
          await completeTravelRequest(item.id);
        } else if (action === 'attach' && extra?.tripId) {
          await attachTravelRequestToTrip(item.id, extra.tripId);
        }
        setManageTarget(null);
      } catch (e: any) {
        setActionError(
          e?.code === 'permission-denied'
            ? 'This request changed while you were viewing it. Pull to refresh and try again.'
            : e?.message || 'Action failed. Please try again.',
        );
      } finally {
        setBusyAction((prev) => {
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
      }
    },
    [user?.email, user?.name],
  );

  const confirmBooking = useCallback(
    (item: RequestItem) => {
      showAppAlert(
        'Confirm this booking?',
        `You are accepting the proposal from ${item.operatorName || 'the operator'} for ${item.destination}. A confirmed booking is created — you can keep it standalone or link it to a trip afterwards.`,
        [
          { text: 'Not yet', style: 'cancel' },
          { text: 'Confirm booking', onPress: () => runAction(item, 'confirm') },
        ],
      );
    },
    [runAction],
  );

  const cancelRequest = useCallback(
    (item: RequestItem) => {
      showAppAlert(
        item.status === 'confirmed' ? 'Cancel this booking?' : 'Cancel this request?',
        item.status === 'confirmed'
          ? 'The operator will be notified that the booking is cancelled.'
          : 'You can send a new request to this or another operator at any time.',
        [
          { text: 'Keep it', style: 'cancel' },
          { text: 'Cancel', style: 'destructive', onPress: () => runAction(item, 'cancel') },
        ],
      );
    },
    [runAction],
  );

  const createTripAroundBooking = useCallback(
    (item: RequestItem) => {
      setManageTarget(null);
      router.push({
        pathname: '/trip-input',
        params: {
          bookingRequestId: item.id,
          destinationName: item.destination,
          destinationCountry: item.destinationCountry || '',
          destinationCity: item.destination,
        },
      } as any);
    },
    [router],
  );

  const renderItem = ({ item }: { item: RequestItem }) => {
    const meta = statusMeta(item.status);
    const busy = busyAction[item.id];
    const trip = tripFor(item.tripId);
    const proposalPrice = formatProposalPrice(item);
    const isOpen = item.status === 'pending' || item.status === 'accepted';
    const isBusy = !!busy;

    return (
      <View
        className='bg-tics-amber/25 border border-tics-amber/10 mt-3'
        style={{ borderRadius: 18, padding: 16 }}
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC', fontSize: 15 }}>
              {item.operatorName || 'Operator'}
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, marginTop: 3 }}>
              {item.destination}
              {item.destinationCountry ? `, ${item.destinationCountry}` : ''}
            </SafeText>
          </View>
          <View
            style={{
              backgroundColor: `${meta.color}18`,
              borderWidth: 1,
              borderColor: `${meta.color}45`,
              borderRadius: 999,
              paddingHorizontal: 10,
              paddingVertical: 4,
            }}
          >
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: meta.color, fontSize: 10 }}>
              {meta.label}
            </SafeText>
          </View>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
          <InfoChip icon="calendar" label={`${formatDateOnly(item.departureDate)}${item.returnDate ? ` → ${formatDateOnly(item.returnDate)}` : ''}`} />
          <InfoChip icon="people" label={`${item.travelers} traveler${item.travelers === 1 ? '' : 's'}`} />
          <InfoChip
            icon={item.tripId ? 'briefcase' : 'layers'}
            label={item.tripId ? `Trip: ${trip?.title || 'linked trip'}` : 'Standalone service'}
            tone={item.tripId ? 'blue' : 'purple'}
          />
        </View>

        {item.status === 'accepted' && item.operatorResponse && (
          <View style={{ marginTop: 12, backgroundColor: 'rgba(59,130,246,0.08)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.25)', borderRadius: 12, padding: 12 }}>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#60A5FA', fontSize: 10, letterSpacing: 0.6, marginBottom: 6 }}>
              OPERATOR PROPOSAL
            </SafeText>
            {proposalPrice && (
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC', fontSize: 16, marginBottom: 4 }}>
                {proposalPrice}
              </SafeText>
            )}
            {item.operatorResponse.timeline ? (
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, marginBottom: 4 }}>
                Timeline: {item.operatorResponse.timeline}
              </SafeText>
            ) : null}
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: 'rgba(226,232,240,0.82)', fontSize: 12, lineHeight: 18 }}>
              {item.operatorResponse.message || 'No additional details provided.'}
            </SafeText>
          </View>
        )}

        {item.status === 'confirmed' && (
          <View style={{ marginTop: 12, backgroundColor: 'rgba(34,197,94,0.20)', borderWidth: 1, borderColor: 'rgba(34,197,94,0.05)', borderRadius: 12, padding: 12 }}>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#22C55E', fontSize: 12 }}>
              Booking confirmed{proposalPrice ? ` • ${proposalPrice}` : ''}
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, marginTop: 4 }}>
              {item.tripId
                ? 'This service is part of your trip. Manage it from the trip workspace.'
                : 'This booking is standalone. Link it to a trip whenever you are ready.'}
            </SafeText>
          </View>
        )}

        {item.status === 'completed' && (
          <View style={{ marginTop: 12, gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="checkmark-circle" size={18} color="#8B5CF6" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 12 }}>
                Service completed — thanks for travelling with TICS.
              </SafeText>
            </View>
            <ActionButton
              label="Rate Operator (+50 XP)"
              icon="star-outline"
              tone="primary"
              onPress={() => setReviewTarget(item)}
            />
          </View>
        )}

        {(isOpen || item.status === 'confirmed' || item.status === 'declined' || item.status === 'cancelled') && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
            {(item.status === 'pending' || item.status === 'accepted' || item.status === 'confirmed') && (
              <ActionButton
                label="Chat"
                icon="chatbubble-ellipses-outline"
                tone="primary"
                onPress={() => setChatTarget(item)}
              />
            )}
            {item.status === 'confirmed' &&
              Number(item.operatorResponse?.proposedPrice) > 0 &&
              (!(item as any).paymentStatus ||
                (item as any).paymentStatus === 'failed' ||
                (item as any).paymentStatus === 'pending_payment') && (
              <ActionButton
                label={
                  payingId === item.id
                    ? 'Opening Checkout…'
                    : (item as any).paymentStatus === 'pending_payment'
                      ? 'Resume Escrow Payment'
                      : 'Pay in Escrow'
                }
                icon="shield-checkmark-outline"
                tone="success"
                loading={payingId === item.id}
                disabled={payingId === item.id}
                onPress={() => handleEscrowPay(item)}
              />
            )}
            {item.status === 'accepted' && (
              <ActionButton
                label="Confirm booking"
                icon="checkmark"
                tone="success"
                loading={busy === 'confirm'}
                disabled={isBusy}
                onPress={() => confirmBooking(item)}
              />
            )}
            {item.status === 'confirmed' && (
              <ActionButton
                label="Manage booking"
                icon="settings-outline"
                tone="primary"
                disabled={isBusy}
                onPress={() => setManageTarget(item)}
              />
            )}
            {(item.status === 'pending' || item.status === 'accepted') && (
              <ActionButton
                label={item.status === 'accepted' ? 'Decline proposal' : 'Cancel request'}
                icon="close"
                tone="danger"
                loading={busy === 'cancel'}
                disabled={isBusy}
                onPress={() => cancelRequest(item)}
              />
            )}
            {(item.status === 'declined' || item.status === 'cancelled') && (
              <ActionButton
                label="Try another operator"
                icon="search"
                tone="secondary"
                onPress={() => router.push('/operator/describe-trip' as any)}
              />
            )}
            {item.status === 'confirmed' && (
              <ActionButton
                label="Cancel booking"
                icon="close"
                tone="danger"
                disabled={isBusy}
                onPress={() => cancelRequest(item)}
              />
            )}
          </View>
        )}
      </View>
    );
  };

  const manageBusy = manageTarget ? busyAction[manageTarget.id] : undefined;
  const manageTrip = manageTarget ? tripFor(manageTarget.tripId) : null;

  return (
    <View 
    className='p-1'
    style={{ flex: 1, backgroundColor: 'transparent' }}>
      <View className='p-2 mb-3 flex-row items-center gap-3 bg-tics-amber/25 border border-tics-amber/10 rounded-full'>
        <Pressable
          onPress={() => router.back()}
          className="bg-tics-amber/35 border border-tics-amber/20 rounded-full"
          style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name="chevron-back" size={20} color="rgba(248,250,252,0.9)" />
        </Pressable>
        <View style={{ flex: 1 }}>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 17 }}>
            My Requests & Bookings
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11 }}>
            {counts.pending + counts.accepted > 0
              ? `${counts.pending + counts.accepted} awaiting action`
              : 'Your operator conversations in one place'}
          </SafeText>
        </View>
        <Pressable
          onPress={() => router.push('/operator/describe-trip' as any)}
          className="rounded-full px-6 py-2 flex-row items-center gap-1 bg-tics-green/20 border border-tics-green/10"
          style={{ height: 42 }}
        >
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#22C55E', fontSize: 11 }}>New</SafeText>
        </Pressable>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ paddingHorizontal: 8, gap: 8, paddingBottom: 10 }}
      >
        {FILTERS.map((f) => {
          const active = filter === f.key;
          const count = counts[f.key];
          return (
            <Pressable
              key={f.key}
              onPress={() => setFilter(f.key)}
              className="rounded-full px-3.5 h-10 items-center justify-center"
              style={{
                backgroundColor: active ? 'rgba(59,130,246,0.30)' : 'rgba(255,255,255,0.05)',
                borderWidth: 1,
                borderColor: active ? 'rgba(59,130,246,0.65)' : 'rgba(59,130,246,0.32)',
                maxHeight: 44
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: active ? '#fff' : '#cbd5e1', fontSize: 11 }}>
                {f.label}{count > 0 ? ` ${count}` : ''}
              </SafeText>
            </Pressable>
          );
        })}
      </ScrollView>

      {actionError && (
        <View style={{ marginHorizontal: 8, marginBottom: 8, padding: 10, backgroundColor: 'rgba(239,68,68,0.12)', borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)', borderRadius: 10 }}>
          <SafeText style={{ color: '#EF4444', fontSize: 12 }}>{actionError}</SafeText>
        </View>
      )}

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size={32} color="#3B82F6" />
        </View>
      ) : error ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="alert-circle" size={48} color="#EF4444" style={{ marginBottom: 16 }} />
          <SafeText style={{ color: '#F8FAFC', fontSize: 16, textAlign: 'center', marginBottom: 16 }}>{error}</SafeText>
          <Pressable onPress={() => setRetryTick((t) => t + 1)} className="rounded-full p-4 flex-row items-center gap-2" style={{ backgroundColor: 'rgba(59,130,246,0.15)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.2)' }}>
            <Ionicons name="refresh" size={18} color="#3B82F6" />
            <SafeText style={{ color: '#3B82F6', fontSize: 14 }}>Try again</SafeText>
          </Pressable>
        </View>
      ) : visibleRequests.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="document-text-outline" size={48} color="#64748b" style={{ marginBottom: 16 }} />
          <SafeText style={{ color: '#F8FAFC', fontSize: 16, textAlign: 'center', marginBottom: 8 }}>
            {requests.length === 0 ? 'No requests or bookings yet' : 'Nothing in this filter'}
          </SafeText>
          <SafeText style={{ color: 'rgba(226,232,240,0.72)', fontSize: 13, textAlign: 'center', marginBottom: 24 }}>
            {requests.length === 0
              ? 'Find an operator for a single service, or plan a journey and request a full package.'
              : 'Choose another filter to see your other requests.'}
          </SafeText>
          {requests.length === 0 && (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable onPress={() => router.push('/operator/describe-trip' as any)} className="rounded-full px-4 py-3 flex-row items-center gap-2" style={{ backgroundColor: '#22C55E' }}>
                <Ionicons name="search" size={15} color="#05210f" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#05210f', fontSize: 12 }}>Find an operator</SafeText>
              </Pressable>
              <Pressable onPress={() => router.push('/trip/add' as any)} className="rounded-full px-4 py-3 flex-row items-center gap-2" style={{ backgroundColor: 'rgba(59,130,246,0.18)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.35)' }}>
                <Ionicons name="map" size={15} color="#60A5FA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#60A5FA', fontSize: 12 }}>Plan a journey</SafeText>
              </Pressable>
            </View>
          )}
        </View>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          data={visibleRequests}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingBottom: 20 }}
          renderItem={renderItem}
        />
      )}

      <BottomSheet
        visible={!!manageTarget}
        onClose={() => setManageTarget(null)}
        title="Manage booking"
        description={
          manageTarget
            ? `${manageTarget.operatorName || 'Operator'} • ${manageTarget.destination}`
            : undefined
        }
      >
        {manageTarget && (
          <View style={{ gap: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons
                name={manageTrip ? 'briefcase' : 'layers'}
                size={16}
                color={manageTrip ? '#60A5FA' : '#A78BFA'}
              />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#E2E8F0', fontSize: 12, flex: 1 }}>
                {manageTrip ? `Linked to ${manageTrip.title || 'your trip'}` : 'This booking is standalone'}
              </SafeText>
            </View>

            {!manageTarget.tripId && trips.length > 0 && (
              <View>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, marginBottom: 8 }}>
                  Add to an existing trip
                </SafeText>
                <View style={{ gap: 8 }}>
                  {trips.slice(0, 4).map((trip) => (
                    <Pressable
                      key={trip.id}
                      onPress={() => runAction(manageTarget, 'attach', { tripId: trip.id })}
                      disabled={manageBusy === 'attach'}
                      className="rounded-full bg-tics-amber/25 border border-tics-amber/15 px-3 py-3 flex-row items-center gap-2"
                    >
                      <Ionicons name="briefcase-outline" size={15} color="#60A5FA" />
                      <View style={{ flex: 1 }}>
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC', fontSize: 12 }}>
                          {trip.title || `${trip.from} → ${trip.to}`}
                        </SafeText>
                        <SafeText className='mt-1' style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 10 }}>
                          {trip.from} → {trip.to}
                        </SafeText>
                      </View>
                      {manageBusy === 'attach' ? (
                        <ActivityIndicator size="small" color="#60A5FA" />
                      ) : (
                        <Ionicons name="add-circle-outline" size={17} color="#60A5FA" />
                      )}
                    </Pressable>
                  ))}
                </View>
              </View>
            )}

            <Pressable
              onPress={() => createTripAroundBooking(manageTarget)}
              className="rounded-full py-5 flex-row items-center justify-center gap-2"
              style={{ backgroundColor: '#3B82F6' }}
            >
              <Ionicons name="map-outline" size={15} color="#fff" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fff', fontSize: 12 }}>
                Create a trip around this booking
              </SafeText>
            </Pressable>

            {manageTarget.status === 'confirmed' && (
              <Pressable
                onPress={() => runAction(manageTarget, 'complete')}
                disabled={manageBusy === 'complete'}
                className="rounded-full py-5 flex-row items-center justify-center gap-2"
                style={{ backgroundColor: 'rgba(139,92,246,0.35)', borderWidth: 1, borderColor: 'rgba(139,92,246,0.15)' }}
              >
                {manageBusy === 'complete' ? (
                  <ActivityIndicator size="small" color="#A78BFA" />
                ) : (
                  <Ionicons name="checkmark-done" size={15} color="#A78BFA" />
                )}
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 12 }}>
                  Mark service as completed
                </SafeText>
              </Pressable>
            )}

            <Pressable
              onPress={() => setManageTarget(null)}
              className="rounded-full py-5 items-center"
              style={{ backgroundColor: 'rgba(255,255,255,0.04)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.30)' }}
            >
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12 }}>
                Keep booking as it is
              </SafeText>
            </Pressable>
          </View>
        )}
      </BottomSheet>

      {chatTarget && uid && (
        <EcosystemChatModal
          visible
          onClose={() => setChatTarget(null)}
          title={chatTarget.operatorName || 'Operator Chat'}
          subtitle={`Booking #${chatTarget.id.slice(0, 8)}`}
          entityType="travelRequest"
          entityId={chatTarget.id}
          tripId={chatTarget.tripId || null}
          travelerId={uid}
          operatorId={chatTarget.operatorId || null}
          currentUserId={uid}
        />
      )}

      {reviewTarget && (
        <VerifiedReviewModal
          visible
          onClose={() => setReviewTarget(null)}
          entityType="travelRequest"
          entityId={reviewTarget.id}
          operatorId={reviewTarget.operatorId}
          operatorName={reviewTarget.operatorName}
        />
      )}

      <PersistentTabBar />
    </View>
  );
}

function InfoChip({
  icon,
  label,
  tone = 'default',
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  tone?: 'default' | 'blue' | 'purple';
}) {
  const color = tone === 'blue' ? '#60A5FA' : tone === 'purple' ? '#A78BFA' : '#94a3b8';
  return (
    <View
      className="rounded-full px-2.5 py-2 flex-row items-center gap-1"
      style={{ borderWidth: 1, borderColor: 'rgba(59,130,246,0.28)' }}
    >
      <Ionicons name={icon} size={11} color={color} />
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color, fontSize: 10 }} numberOfLines={1}>
        {label}
      </SafeText>
    </View>
  );
}

function ActionButton({
  label,
  icon,
  tone,
  onPress,
  loading,
  disabled,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: 'success' | 'danger' | 'primary' | 'secondary';
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
}) {
  const palette = {
    success: { bg: 'rgba(34,197,94,0.3)', border: 'rgba(34,197,94,0.5)', fg: '#22C55E' },
    danger: { bg: 'rgba(239,68,68,0.24)', border: 'rgba(239,68,68,0.45)', fg: '#EF4444' },
    primary: { bg: 'rgba(59,130,246,0.22)', border: 'rgba(59,130,246,0.45)', fg: '#60A5FA' },
    secondary: { bg: 'rgba(255,255,255,0.05)', border: 'rgba(255,255,255,0.12)', fg: '#cbd5e1' },
  }[tone];

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      className="rounded-full p-1.5 pr-3 flex-row items-center justify-center self-start gap-1.5"
      style={{
        backgroundColor: palette.bg,
        borderWidth: 1,
        borderColor: palette.border,
        opacity: disabled ? 0.55 : 1,
      }}
    >
      <View
        className='w-8 h-8 items-center justify-center rounded-full'
        style={{ backgroundColor: palette.bg }}
      >
        {loading ? (
          <ActivityIndicator size="small" color={palette.fg} />
        ) : (
          <Ionicons name={icon} size={13} color={palette.fg} />
        )}
      </View>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: palette.fg, fontSize: 11 }}>
        {label}
      </SafeText>
    </Pressable>
  );
}
