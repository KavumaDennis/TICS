/**
 * TravelRequestTrackingScreen.tsx
 * Step 5 of the traveler workflow: "Track Response".
 * Listens to the traveler's travel requests in real time and displays them
 * with status badges (pending, accepted, confirmed, declined, cancelled).
 * Accepted requests can be confirmed or cancelled from the expanded card.
 */

import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import PersistentTabBar from '@/src/components/PersistentTabBar';
import ProgressTracker from '@/src/components/ProgressTracker';
import { SafeText } from '@/src/components/responsive/SafeText';
import {
  cancelTravelRequest,
  confirmTravelRequest,
  listenToTravelerTravelRequests,
} from '@/src/services/TravelRequestService';
import { useAuthStore } from '@/src/store/useAuthStore';
import { FLOW_STEP_STATES, buildFlowSteps } from './flowSteps';
import { formatDateOnly } from '@/src/utils/tripDescriptionValidation';
import type { TravelRequestDoc } from '@/src/firebase/travelRequestTypes';

type RequestItem = TravelRequestDoc & { id: string };

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  pending: { label: 'Awaiting Response', color: '#F59E0B' },
  accepted: { label: 'Proposal Received', color: '#3B82F6' },
  confirmed: { label: 'Confirmed', color: '#22C55E' },
  declined: { label: 'Declined', color: '#EF4444' },
  cancelled: { label: 'Cancelled', color: '#64748b' },
};

export default function TravelRequestTrackingScreen() {
  const insets = useSafeAreaInsets();
  const uid = useAuthStore((s) => s.token);

  const [requests, setRequests] = useState<RequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<Record<string, 'confirm' | 'cancel'>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!uid) return;
    setLoading(true);
    setError(null);
    const unsub = listenToTravelerTravelRequests(uid, (items) => {
      setRequests(items);
      setLoading(false);
    }, (err) => {
      setError(err.message || 'Failed to load requests.');
      setLoading(false);
    });
    return () => unsub();
  }, [uid, retryTick]);

  const handleRetry = useCallback(() => {
    setRetryTick((t) => t + 1);
  }, []);

  const runAction = useCallback(async (item: RequestItem, action: 'confirm' | 'cancel') => {
    setActionError(null);
    setBusyAction((prev) => ({ ...prev, [item.id]: action }));
    try {
      if (action === 'confirm') {
        await confirmTravelRequest(item.id);
      } else {
        await cancelTravelRequest(item.id);
      }
      setExpandedId(null);
    } catch (e: any) {
      setActionError(e?.code === 'permission-denied'
        ? 'This request is no longer available for that action. Pull to refresh.'
        : e?.message || 'Action failed. Please try again.');
    } finally {
      setBusyAction((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  }, []);

  const renderItem = ({ item }: { item: RequestItem }) => {
    const statusInfo = STATUS_LABELS[item.status] ?? { label: item.status, color: '#64748b' };
    const expanded = expandedId === item.id;
    const busy = busyAction[item.id];
    const canConfirm = item.status === 'accepted';
    const canCancel = item.status === 'pending' || item.status === 'accepted';
    const isInteractive = canConfirm || canCancel || !!item.operatorResponse;

    return (
      <Pressable
        onPress={() => (isInteractive ? setExpandedId(expanded ? null : item.id) : undefined)}
        style={{
          borderRadius: 16,
          marginBottom: 14,
          overflow: 'hidden',
        }}
        className='bg-tics-amber/20 border border-tics-amber/10 mt-3'
      >
        <View style={{ padding: 16 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
            <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 15, fontWeight: '600', fontFamily: 'ShareTech_400Regular' }}>
              {item.operatorName || 'Operator'}
            </SafeText>
            <View style={{
              backgroundColor: `${statusInfo.color}15`,
              borderWidth: 1,
              borderColor: `${statusInfo.color}40`,
              borderRadius: 8,
              paddingHorizontal: 8,
              paddingVertical: 2,
            }}>
              <SafeText className='font-sharetech' style={{ color: statusInfo.color, fontSize: 10, }}>
                {statusInfo.label}
              </SafeText>
            </View>
          </View>
          <View style={{ marginBottom: 8 }}>
            <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.72)', fontSize: 11, marginBottom: 2 }}>
              {item.destination}
            </SafeText>
            <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>
              {formatDateOnly(item.departureDate)}{item.returnDate ? ` → ${formatDateOnly(item.returnDate)}` : ''}
            </SafeText>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11, textTransform: 'capitalize' }}>
              {item.travelers} traveler{item.travelers === 1 ? '' : 's'} • {item.tripType}
            </SafeText>
            {isInteractive ? (
              <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color="#64748b" />
            ) : (
              <Ionicons name="chevron-forward" size={16} color="#64748b" />
            )}
          </View>

          {expanded && (
            <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)', paddingTop: 12 }}>
              {item.operatorResponse && (
                <View style={{ marginBottom: 12, backgroundColor: 'rgba(59,130,246,0.08)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.25)', borderRadius: 10, padding: 10 }}>
                  <SafeText className='font-sharetech' style={{ color: '#60A5FA', fontSize: 10, letterSpacing: 0.6, marginBottom: 4 }}>
                    {item.operatorResponse.decision === 'accepted' ? 'OPERATOR PROPOSAL' : 'OPERATOR RESPONSE'}
                  </SafeText>
                  {item.operatorResponse.message ? (
                    <SafeText allowUnlimited style={{ color: '#F8FAFC', fontSize: 12 }}>
                      {item.operatorResponse.message}
                    </SafeText>
                  ) : (
                    <SafeText style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12, fontStyle: 'italic' }}>
                      {item.operatorResponse.decision === 'accepted' ? 'No additional details provided.' : 'No reason provided.'}
                    </SafeText>
                  )}
                </View>
              )}

              {(canConfirm || canCancel) && (
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {canConfirm && (
                    <Pressable
                      onPress={() => runAction(item, 'confirm')}
                      disabled={!!busy}
                      style={{
                        flex: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        backgroundColor: busy === 'confirm' ? 'rgba(34,197,94,0.2)' : 'rgba(34,197,94,0.35)',
                        borderWidth: 1,
                        borderColor: 'rgba(34,197,94,0.5)',
                        borderRadius: 999,
                        paddingVertical: 12,
                        opacity: busy && busy !== 'confirm' ? 0.5 : 1,
                      }}
                    >
                      {busy === 'confirm' ? (
                        <ActivityIndicator size={14} color="#22C55E" />
                      ) : (
                        <Ionicons name="checkmark" size={14} color="#22C55E" />
                      )}
                      <SafeText className='font-sharetech' style={{ color: '#22C55E', fontSize: 12 }}>Confirm Booking</SafeText>
                    </Pressable>
                  )}
                  {canCancel && (
                    <Pressable
                      onPress={() => runAction(item, 'cancel')}
                      disabled={!!busy}
                      style={{
                        flex: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 6,
                        backgroundColor: busy === 'cancel' ? 'rgba(239,68,68,0.2)' : 'rgba(239,68,68,0.3)',
                        borderWidth: 1,
                        borderColor: 'rgba(239,68,68,0.5)',
                        borderRadius: 999,
                        paddingVertical: 12,
                        opacity: busy && busy !== 'cancel' ? 0.5 : 1,
                      }}
                    >
                      {busy === 'cancel' ? (
                        <ActivityIndicator size={14} color="#EF4444" />
                      ) : (
                        <Ionicons name="close" size={14} color="#EF4444" />
                      )}
                      <SafeText className='font-sharetech' style={{ color: '#EF4444', fontSize: 12 }}>Cancel Request</SafeText>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          )}
        </View>
      </Pressable>
    );
  };

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: '#0a0b1e', paddingTop: insets.top }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.track)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size={32} color="#3B82F6" />
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  if (error) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e'}}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.track)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="alert-circle" size={48} color="#EF4444" style={{ marginBottom: 16 }} />
          <SafeText style={{ color: '#F8FAFC', fontSize: 16, textAlign: 'center', marginBottom: 16 }}>
            {error}
          </SafeText>
          <Pressable onPress={handleRetry} className="rounded-full p-4" style={{ backgroundColor: 'rgba(59,130,246,0.15)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.2)' }}>
            <Ionicons name="refresh" size={20} color="#3B82F6" style={{ marginRight: 8 }} />
            <SafeText style={{ color: '#3B82F6', fontSize: 14 }}>Try Again</SafeText>
          </Pressable>
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  if (requests.length === 0) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.track)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="time" size={48} color="#64748b" style={{ marginBottom: 16 }} />
          <SafeText style={{ color: '#F8FAFC', fontSize: 16, textAlign: 'center', marginBottom: 8 }}>
            No travel requests yet
          </SafeText>
          <SafeText style={{ color: 'rgba(226,232,240,0.72)', fontSize: 13, textAlign: 'center', marginBottom: 24 }}>
            Submit a trip request to start tracking its status here.
          </SafeText>
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  return (
    <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e', }}>
      <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.track)} />
      {actionError && (
        <View style={{ marginHorizontal: 8, marginBottom: 8, padding: 10, backgroundColor: 'rgba(239,68,68,0.12)', borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)', borderRadius: 10 }}>
          <SafeText style={{ color: '#EF4444', fontSize: 12 }}>{actionError}</SafeText>
        </View>
      )}
      <FlatList
        data={requests}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingHorizontal: 4, paddingBottom: 110 }}
        renderItem={renderItem}
      />
      <PersistentTabBar />
    </View>
  );
}
