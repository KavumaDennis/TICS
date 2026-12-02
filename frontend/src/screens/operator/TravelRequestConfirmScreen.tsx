/**
 * TravelRequestConfirmScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Step 4 of the traveler workflow: "Submit Request".
 * Pre-populates the request from the trip description draft and selected
 * operator. Submits via TravelRequestService.createTravelRequest with duplicate
 * prevention, loading state, and success/error handling.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import PersistentTabBar from '@/src/components/PersistentTabBar';
import ProgressTracker from '@/src/components/ProgressTracker';
import { SafeText } from '@/src/components/responsive/SafeText';
import { createTravelRequest } from '@/src/services/TravelRequestService';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useTripRequestStore } from '@/src/store/tripRequestStore';
import { FLOW_STEP_STATES, buildFlowSteps } from './flowSteps';
import { formatDateOnly } from '@/src/utils/tripDescriptionValidation';

export default function TravelRequestConfirmScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const uid = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);

  const draft = useTripRequestStore((s) => s.draft);
  const selectedOperatorId = useTripRequestStore((s) => s.selectedOperatorId);
  const tripId = useTripRequestStore((s) => s.tripId);
  const resetDraft = useTripRequestStore((s) => s.resetDraft);

  const [operator, setOperator] = useState<{ name: string; id: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ requestId: string } | null>(null);

  useEffect(() => {
    if (!selectedOperatorId) return;
    (async () => {
      try {
        const firebaseApp = await import('@/src/firebase/firebaseApp');
        const firestore = await import('firebase/firestore');
        const db = firebaseApp.getFirebaseFirestore();
        let opName = '';
        try {
          const snap = await firestore.getDoc(firestore.doc(db, 'users', selectedOperatorId));
          if (snap.exists()) opName = snap.data().name || snap.data().lodgeName || 'Operator';
        } catch {
          try {
            const snap = await firestore.getDoc(firestore.doc(db, 'operators', selectedOperatorId));
            if (snap.exists()) opName = snap.data().name || snap.data().lodgeName || 'Operator';
          } catch {}
        }
        setOperator({ id: selectedOperatorId, name: opName || 'Operator' });
      } catch {}
    })();
  }, [selectedOperatorId]);

  const handleSubmit = useCallback(async () => {
    if (!uid || !selectedOperatorId || !draft.departureDate || !draft.destination.name) {
      setError('Missing required information.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const requestId = await createTravelRequest({
        travelerId: uid,
        travelerName: user?.name || user?.email || null,
        operatorId: selectedOperatorId,
        operatorName: operator?.name || '',
        tripId: tripId || null,
        description: draft,
      });

      setSent({ requestId });
      resetDraft();
    } catch (e: any) {
      if (e.name === 'DuplicateTravelRequestError') {
        setError(`You already have an open request for this trip and operator (${e.existingRequestId}).`);
      } else if (e.name === 'TravelRequestValidationError') {
        setError(e.message);
      } else {
        setError(e.message || 'Failed to submit request. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }, [uid, selectedOperatorId, draft, tripId, operator?.name, user, resetDraft]);

  const handleRetry = useCallback(() => {
    setError(null);
    handleSubmit();
  }, [handleSubmit]);

  const handleViewRequest = useCallback(() => {
    if (!sent?.requestId) return;
    router.push({ pathname: '/operator/trip-requests' } as any);
  }, [router, sent]);

  if (sent) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.request)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="checkmark-circle" size={64} color="#22C55E" style={{ marginBottom: 20 }} />
          <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 18, textAlign: 'center', marginBottom: 8 }}>
            Request Sent
          </SafeText>
          <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.72)', fontSize: 13, textAlign: 'center', marginBottom: 24 }}>
            Your trip request has been submitted to {operator?.name || 'the operator'}.
          </SafeText>
          <Pressable onPress={handleViewRequest} className="rounded-full p-5" style={{ backgroundColor: '#3B82F6', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 }}>
            <Ionicons name="arrow-forward" size={18} color="#fff" />
            <SafeText className='font-sharetech' style={{ color: '#FFF', fontSize: 14 }}>Track Request</SafeText>
          </Pressable>
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  if (!operator) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.request)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size={32} color="#3B82F6" />
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  return (
    <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
      <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.request)} />
      <ScrollView style={{ flex: 1 }} className='mt-3' contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ marginBottom: 16 }}>
          <SafeText className='text-tics-amber text-sm uppercase px-2' style={{ letterSpacing: 0.8, marginBottom: 8, fontFamily: 'ShareTech_400Regular' }}>
            Operator
          </SafeText>
          <View className='bg-tics-amber/20 border border-tics-amber/30 rounded-full' style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: 16 }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(59,130,246,0.2)', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="business" size={20} color="#3B82F6" />
            </View>
            <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 15 }}>{operator.name}</SafeText>
          </View>
        </View>

        <View style={{ marginBottom: 16 }}>
          <SafeText className='text-tics-amber text-sm uppercase px-2' style={{ letterSpacing: 0.8, marginBottom: 8, fontFamily: 'ShareTech_400Regular' }}>
            Trip Summary
          </SafeText>
          <View className="bg-tics-amber/20 border border-tics-amber/30 rounded-2xl" style={{ paddingVertical: 14, paddingHorizontal: 16 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
              <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12 }}>Destination</SafeText>
              <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>{draft.destination.name}</SafeText>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
              <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12 }}>Departure</SafeText>
              <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>{formatDateOnly(draft.departureDate)}</SafeText>
            </View>
            {draft.returnDate && (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
                <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12 }}>Return</SafeText>
                <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>{formatDateOnly(draft.returnDate)}</SafeText>
              </View>
            )}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
              <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12 }}>Travelers</SafeText>
              <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>
                {draft.travelers} {draft.travelers === 1 ? 'traveler' : 'travelers'}
              </SafeText>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
              <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12 }}>Trip Type</SafeText>
              <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>{draft.tripType}</SafeText>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
              <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12 }}>Services</SafeText>
              <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>
                {draft.services.join(', ')} {draft.otherServiceDetails ? `+ ${draft.otherServiceDetails}` : ''}
              </SafeText>
            </View>
            {(draft.budgetMin != null || draft.budgetMax != null) && (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
                <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12 }}>Budget</SafeText>
                <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>
                  {draft.budgetMin != null ? draft.budgetMin : '-'} - {draft.budgetMax != null ? draft.budgetMax : '-'} {draft.currency || ''}
                </SafeText>
              </View>
            )}
            {draft.notes && (
              <View style={{ marginTop: 8 }}>
                <SafeText style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12, marginBottom: 4 }}>Additional Notes</SafeText>
                <SafeText style={{ color: '#F8FAFC', fontSize: 13 }}>{draft.notes}</SafeText>
              </View>
            )}
          </View>
        </View>

        {error && (
          <View style={{ marginBottom: 16, padding: 14, backgroundColor: 'rgba(239,68,68,0.15)', borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)', borderRadius: 12 }}>
            <SafeText style={{ color: '#EF4444', fontSize: 13, marginBottom: 8 }}>{error}</SafeText>
            <Pressable onPress={handleRetry} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="refresh" size={14} color="#EF4444" />
              <SafeText style={{ color: '#EF4444', fontSize: 12, fontWeight: '600' }}>Try Again</SafeText>
            </Pressable>
          </View>
        )}

        <Pressable
          onPress={handleSubmit}
          disabled={submitting}
          style={{
            backgroundColor: submitting ? 'rgba(59,130,246,0.3)' : 'rgba(30,86,205,0.3)',
            alignItems: 'center',
            marginBottom: 24,
            opacity: submitting ? 0.7 : 1,
          }}
          className='p-6 rounded-full bg-tics-amber/20'
        >
          {submitting ? (
            <View className='flex-row gap-2'>
              <ActivityIndicator size={20} color="#fff" style={{ marginRight: 8 }} />
              <SafeText className='font-sharetech' style={{ color: '#FFF', fontSize: 15, }}>Sending Request…</SafeText>
            </View>
          ) : (
            <SafeText className='font-sharetech' style={{ color: '#FFF', fontSize: 15 }}>Send Travel Request</SafeText>
          )}
        </Pressable>
      </ScrollView>
      <PersistentTabBar />
    </View>
  );
}