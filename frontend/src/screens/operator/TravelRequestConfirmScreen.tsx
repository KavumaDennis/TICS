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
import { InteractiveActionButton } from '@/src/components/ui/InteractiveActionButton';
import { StateView } from '@/src/components/ui/TicsPrimitives';
import { TRIP_SERVICES, TRIP_TYPES } from '@/src/firebase/travelRequestTypes';
import { fetchOperatorById } from '@/src/services/OperatorService';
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
  const [loadingOperator, setLoadingOperator] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ requestId: string } | null>(null);

  useEffect(() => {
    if (!selectedOperatorId) {
      setOperator(null);
      setLoadingOperator(false);
      return;
    }
    let mounted = true;
    (async () => {
      try {
        setLoadingOperator(true);
        const op = await fetchOperatorById(selectedOperatorId);
        if (!mounted) return;
        if (op) {
          setOperator({ id: op.id, name: op.lodgeName || op.name || 'Operator' });
        } else {
          setOperator(null);
        }
      } catch {
        if (mounted) setOperator(null);
      } finally {
        if (mounted) setLoadingOperator(false);
      }
    })();
    return () => {
      mounted = false;
    };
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

      setSubmitting(false);
      setSubmitted(true);
      await new Promise((r) => setTimeout(r, 750));
      setSent({ requestId });
      resetDraft();
    } catch (e: any) {
      setSubmitting(false);
      if (e.name === 'DuplicateTravelRequestError') {
        setError(`You already have an open request for this trip and operator (${e.existingRequestId}).`);
      } else if (e.name === 'TravelRequestValidationError') {
        setError(e.message);
      } else {
        setError(e.message || 'Failed to submit request. Please try again.');
      }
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
      <View className='p-1' style={{ flex: 1, backgroundColor: 'transparent' }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.request)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="checkmark-circle" size={64} color="#22C55E" style={{ marginBottom: 20 }} />
          <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 18, textAlign: 'center', marginBottom: 8 }}>
            Request Sent
          </SafeText>
          <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.72)', fontSize: 13, textAlign: 'center', marginBottom: 24 }}>
            Your trip request has been submitted to {operator?.name || 'the operator'}.
          </SafeText>
          <InteractiveActionButton
            label="Track Request"
            onPress={handleViewRequest}
            effect="pulse"
            icon={<Ionicons name="arrow-forward" size={18} color="#fff" />}
            className="rounded-full p-5"
            style={{ backgroundColor: '#3B82F6' }}
            textClassName="font-sharetech"
            textStyle={{ color: '#FFF', fontSize: 14 }}
          />
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  if (loadingOperator) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: 'transparent' }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.request)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size={32} color="#3B82F6" />
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  if (!operator) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: 'transparent' }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.request)} />
        <StateView
          variant="empty"
          icon="business-outline"
          title="No operator selected"
          message="Choose an operator from your matches or directory before submitting your travel request."
          actionLabel="Browse Operators"
          onAction={() => router.replace('/operator/discover' as any)}
          secondaryLabel="Go Back"
          onSecondaryAction={() => router.back()}
        />
        <PersistentTabBar />
      </View>
    );
  }

  const tripTypeLabel =
    TRIP_TYPES.find((t) => t.key === draft.tripType)?.label || draft.tripType;
  const serviceLabels = draft.services
    .filter((s) => s !== 'other')
    .map((s) => TRIP_SERVICES.find((item) => item.key === s)?.label || s);

  return (
    <View className='p-1' style={{ flex: 1, backgroundColor: 'transparent' }}>
      <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.request)} />
      <ScrollView style={{ flex: 1 }} className='mt-3' contentContainerStyle={{ paddingBottom: 24 }}>
        <View style={{ marginBottom: 16 }}>
          <SafeText className='text-tics-text text-sm uppercase px-2' style={{ letterSpacing: 0.8, marginBottom: 8, fontFamily: 'ShareTech_400Regular' }}>
            Operator
          </SafeText>
          <View className='bg-tics-amber/30 border border-tics-amber/20 rounded-full' style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14, paddingHorizontal: 16 }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(59,130,246,0.2)', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="business" size={20} color="#3B82F6" />
            </View>
            <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 15 }}>{operator.name}</SafeText>
          </View>
        </View>

        <View style={{ marginBottom: 16 }}>
          <SafeText className='text-tics-text text-sm uppercase px-2' style={{ letterSpacing: 0.8, marginBottom: 8, fontFamily: 'ShareTech_400Regular' }}>
            Trip Summary
          </SafeText>
          <View className="bg-tics-amber/30 border border-tics-amber/20 rounded-3xl" style={{ paddingVertical: 14, paddingHorizontal: 16 }}>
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
              <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>{tripTypeLabel}</SafeText>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8, gap: 12 }}>
              <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12 }}>Services</SafeText>
              <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13, flex: 1, textAlign: 'right' }}>
                {[...serviceLabels, draft.otherServiceDetails?.trim()].filter(Boolean).join(', ') || 'None specified'}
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

        <InteractiveActionButton
          label="Send Travel Request"
          confirmedLabel="Request Sent!"
          loading={submitting}
          confirmed={submitted}
          disabled={submitting || submitted}
          onPress={handleSubmit}
          effect="celebrate"
          dotColor="#FFFFFF"
          containerStyle={{ marginBottom: 24 }}
          style={{
            backgroundColor: submitting ? 'rgba(59,130,246,0.3)' : 'rgba(30,86,205,0.3)',
          }}
          className="p-6 rounded-full bg-tics-amber/20"
          textClassName="font-sharetech"
          textStyle={{ color: '#FFF', fontSize: 15 }}
        />
      </ScrollView>
      <PersistentTabBar />
    </View>
  );
}