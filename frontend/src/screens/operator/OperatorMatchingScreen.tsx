/**
 * OperatorMatchingScreen.tsx
 * Step 2 of the traveler workflow: "Matching Operators".
 */

import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  View,
} from 'react-native';
import { Image } from 'expo-image';

import PersistentTabBar from '@/src/components/PersistentTabBar';
import ProgressTracker from '@/src/components/ProgressTracker';
import { SafeText } from '@/src/components/responsive/SafeText';
import { getActiveOperator } from '@/src/services/OperatorService';
import { findMatchingOperators } from '@/src/services/TravelRequestService';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useTripRequestStore } from '@/src/store/tripRequestStore';
import { FLOW_STEP_STATES, buildFlowSteps } from './flowSteps';
import { TRIP_SERVICES, type MatchedOperator } from '@/src/firebase/travelRequestTypes';
import type { OperatorDoc } from '@/src/firebase/lastMileTypes';
import {
  getOperatorOperatingCountries,
  inferCountryFromText,
} from '@/src/services/OperatorMatchingService';
import {
  getOperatorCoverUrl,
  getOperatorGalleryImages,
} from '@/src/utils/operatorGallery';

export default function OperatorMatchingScreen() {
  const router = useRouter();

  const draft = useTripRequestStore((s) => s.draft);
  const selectedOperatorId = useTripRequestStore((s) => s.selectedOperatorId);
  const tripId = useTripRequestStore((s) => s.tripId);
  const setSelectedOperator = useTripRequestStore((s) => s.setSelectedOperator);
  const uid = useAuthStore((s) => s.token);

  const [results, setResults] = useState<MatchedOperator[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // If the traveler already assigned an operator earlier in the flow, reflect
  // that choice here instead of presenting every operator as an open option.
  useEffect(() => {
    if (!uid || !tripId || selectedOperatorId) return;
    let cancelled = false;
    getActiveOperator(uid, tripId)
      .then((active) => {
        if (!cancelled && active?.operatorId) setSelectedOperator(active.operatorId);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [uid, tripId, selectedOperatorId, setSelectedOperator]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        setLoading(true);
        setError(null);
        const ranked = await findMatchingOperators(draft);
        if (mounted) setResults(ranked);
      } catch (e: any) {
        if (mounted) setError(e.message || 'Failed to load operators. Please try again.');
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [draft]);

  const handleRetry = useCallback(() => {
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const ranked = await findMatchingOperators(draft);
        setResults(ranked);
      } catch (e: any) {
        setError(e.message || 'Failed to load operators. Please try again.');
      } finally {
        setLoading(false);
      }
    })();
  }, [draft]);

  const handleSelectOperator = (operator: OperatorDoc & { id: string }) => {
    setSelectedOperator(operator.id);
    router.push({ pathname: '/operator/request-confirm' } as any);
  };

  const handleViewDetails = (operatorId: string) => {
    router.push({ pathname: `/operator/details/${operatorId}` } as any);
  };

  // The operator already picked stays at the top so the choice is obvious and
  // the remaining results read as alternatives rather than open options.
  const orderedResults = useMemo(() => {
    if (!selectedOperatorId) return results;
    const chosen = results.filter((r) => r.operator.id === selectedOperatorId);
    if (!chosen.length) return results;
    return [...chosen, ...results.filter((r) => r.operator.id !== selectedOperatorId)];
  }, [results, selectedOperatorId]);

  if (loading) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.match)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size={32} color="#3B82F6" />
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  if (error) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.match)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="alert-circle" size={48} color="#EF4444" style={{ marginBottom: 16 }} />
          <SafeText style={{ color: '#F8FAFC', fontSize: 16, textAlign: 'center', marginBottom: 16 }}>
            {error}
          </SafeText>
          <Pressable onPress={handleRetry} className="rounded-full p-4" style={{ backgroundColor: 'rgba(59,130,246,0.15)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.35)' }}>
            <Ionicons name="refresh" size={20} color="#3B82F6" style={{ marginRight: 8 }} />
            <SafeText style={{ color: '#3B82F6', fontSize: 14 }}>Try Again</SafeText>
          </Pressable>
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  const activeCountryLabel =
    draft.destination.country ||
    (inferCountryFromText(draft.destination.name)
      ? inferCountryFromText(draft.destination.name).replace(/\b\w/g, (c) => c.toUpperCase())
      : '');
  const activeServiceLabels = draft.services
    .filter((s) => s !== 'other')
    .map((s) => TRIP_SERVICES.find((item) => item.key === s)?.label || s);

  if (results.length === 0) {
    return (
      <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e', }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.match)} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="people" size={48} color="#64748b" style={{ marginBottom: 16 }} />
          <SafeText className="font-sharetech" style={{ color: '#F8FAFC', fontSize: 16, textAlign: 'center', marginBottom: 8 }}>
            No matching operators found
          </SafeText>
          <SafeText className="font-sharetech" style={{ color: 'rgba(226,232,240,0.72)', fontSize: 13, textAlign: 'center', marginBottom: 24, lineHeight: 20 }}>
            {activeCountryLabel
              ? `No registered operators currently operate in ${activeCountryLabel}${activeServiceLabels.length ? ` with ${activeServiceLabels.join(', ')}` : ''}.`
              : 'No operators match your selected services and destination.'}
            {' '}Try adjusting your country or required services.
          </SafeText>
          <Pressable
            onPress={() => router.back()}
            className="rounded-full px-6 py-4 flex-row items-center"
            style={{ backgroundColor: 'rgba(59,130,246,0.2)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.35)' }}
          >
            <Ionicons name="options-outline" size={18} color="#60A5FA" style={{ marginRight: 8 }} />
            <SafeText className="font-sharetech" style={{ color: '#F8FAFC', fontSize: 14 }}>Edit Trip & Services</SafeText>
          </Pressable>
        </View>
        <PersistentTabBar />
      </View>
    );
  }

  return (
    <View className='p-1' style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
      <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.match)} />
      {(activeCountryLabel || activeServiceLabels.length > 0) && (
        <View
          className="mx-1 mt-3 mb-2 rounded-2xl border border-tics-amber/30 bg-tics-amber/15 px-3.5 py-2.5 flex-row items-center gap-2"
        >
          <Ionicons name="funnel-outline" size={14} color="#60A5FA" />
          <SafeText className="font-sharetech flex-1" style={{ color: '#cbd5e1', fontSize: 11 }} numberOfLines={2}>
            {orderedResults.length} operator{orderedResults.length === 1 ? '' : 's'}
            {activeCountryLabel ? ` operating in ${activeCountryLabel}` : ''}
            {activeServiceLabels.length ? ` · ${activeServiceLabels.join(', ')}` : ''}
          </SafeText>
        </View>
      )}
      <FlatList
        style={{ flex: 1 }}
        data={orderedResults}
        keyExtractor={(item) => item.operator.id}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
        renderItem={({ item }) => (
          <OperatorCard
            item={item}
            selected={item.operator.id === selectedOperatorId}
            hasSelection={!!selectedOperatorId}
            onChoose={handleSelectOperator}
            onViewDetails={handleViewDetails}
            onContinue={() => router.push({ pathname: '/operator/request-confirm' } as any)}
          />
        )}
      />
      <PersistentTabBar />
    </View>
  );
}

/* ── Operator card ─────────────────────────────────────────────────────────── */

function OperatorCard({
  item,
  selected,
  hasSelection,
  onChoose,
  onViewDetails,
  onContinue,
}: {
  item: MatchedOperator;
  selected: boolean;
  hasSelection: boolean;
  onChoose: (op: OperatorDoc & { id: string }) => void;
  onViewDetails: (operatorId: string) => void;
  onContinue: () => void;
}) {
  const op = item.operator;
  const displayName = op.lodgeName || op.name || 'Operator';
  const avatar = getOperatorCoverUrl(op);
  const galleryCount = getOperatorGalleryImages(op).length;
  const countries = getOperatorOperatingCountries(op);
  const declaredServices = Array.isArray(op.services) ? op.services : [];

  return (
    <View style={{
      marginBottom: 14,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: selected ? 'rgba(34,197,94,0.5)' : 'rgba(59,130,246,0.32)',
      backgroundColor: selected ? 'rgba(34,197,94,0.08)' : undefined,
    }}
    className='rounded-3xl bg-tics-amber/20'
    >
      <View style={{ flexDirection: 'row', padding: 14, alignItems: 'center' }}>
        {avatar ? (
          <Image
            source={{ uri: avatar }}
            style={{ width: 48, height: 48, borderRadius: 24 }}
          />
        ) : (
          <View style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            backgroundColor: 'rgba(59,130,246,0.2)',
            alignItems: 'center',
            justifyContent: 'center',
          }}>
            <Ionicons name="business" size={24} color="#3B82F6" />
          </View>
        )}
        <View style={{ flex: 1, marginLeft: 12 }}>
          <SafeText style={{ color: '#F8FAFC', fontSize: 15, fontWeight: '600', fontFamily: 'ShareTech_400Regular' }}>
            {displayName}
          </SafeText>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
            {op.averageRating != null && (
              <>
                <Ionicons name="star" size={12} color="#F59E0B" />
                <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.72)', fontSize: 11 }}>
                  {op.averageRating.toFixed(1)}
                </SafeText>
              </>
            )}
            {galleryCount > 0 && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                <Ionicons name="images-outline" size={11} color="#A78BFA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 10 }}>
                  {galleryCount}
                </SafeText>
              </View>
            )}
            {typeof op.priceFrom === 'number' && op.priceFrom > 0 && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                <Ionicons name="pricetag-outline" size={11} color="#60A5FA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#93C5FD', fontSize: 10 }}>
                  From {op.priceCurrency || 'USD'} {op.priceFrom}/d
                </SafeText>
              </View>
            )}
            {typeof op.avgResponseMinutes === 'number' && op.avgResponseMinutes > 0 && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                <Ionicons name="time-outline" size={11} color="#34D399" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#34D399', fontSize: 10 }}>
                  ~{op.avgResponseMinutes < 60 ? `${op.avgResponseMinutes}m` : `${Math.round(op.avgResponseMinutes / 60)}h`} reply
                </SafeText>
              </View>
            )}
            {selected ? (
              <View style={{
                backgroundColor: 'rgba(34,197,94,0.2)',
                borderWidth: 1,
                borderColor: 'rgba(34,197,94,0.3)',
                borderRadius: 8,
                paddingHorizontal: 6,
                paddingVertical: 1,
                alignSelf: 'flex-start',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 3,
              }}>
                <Ionicons name="checkmark-circle" size={10} color="#22C55E" />
                <SafeText style={{ color: '#22C55E', fontSize: 9, fontWeight: '700' }}>
                  Selected
                </SafeText>
              </View>
            ) : item.tier === 'strong' && (
              <View style={{
                backgroundColor: 'rgba(34,197,94,0.2)',
                borderWidth: 1,
                borderColor: 'rgba(34,197,94,0.3)',
                borderRadius: 8,
                paddingHorizontal: 6,
                paddingVertical: 1,
                alignSelf: 'flex-start',
              }}>
                <SafeText style={{ color: '#22C55E', fontSize: 9, fontWeight: '700' }}>
                  Strong Match
                </SafeText>
              </View>
            )}
          </View>
        </View>
      </View>

      <View style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
        {countries.length > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <Ionicons name="globe-outline" size={12} color="#60A5FA" />
            <SafeText className="font-sharetech" style={{ color: '#94a3b8', fontSize: 11 }}>
              Operates in: {countries.join(', ')}
            </SafeText>
          </View>
        )}
        {declaredServices.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {declaredServices.slice(0, 4).map((svc) => {
              const label = TRIP_SERVICES.find((s) => s.key === svc)?.label || svc.replace(/_/g, ' ');
              return (
                <View key={svc} className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: 'rgba(59,130,246,0.16)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.28)' }}>
                  <SafeText className="font-sharetech" style={{ color: '#93C5FD', fontSize: 10 }}>
                    {label}
                  </SafeText>
                </View>
              );
            })}
          </View>
        )}
        {item.reasons.map((reason, i) => (
          <View
            key={i}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}
          >
            <Ionicons name="checkmark-circle" size={14} color="#22C55E" />
            <SafeText className='font-sharetech' style={{ color: '#E2E8F0', fontSize: 13 }}>{reason}</SafeText>
          </View>
        ))}
        {item.caveats.length > 0 && (
          <View style={{ marginTop: 8 }}>
            {item.caveats.map((caveat, i) => (
              <View
                key={i}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}
              >
                <Ionicons name="information-circle-outline" size={14} color="#64748b" />
                <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11 }}>
                  {caveat}
                </SafeText>
              </View>
            ))}
          </View>
        )}
      </View>

      {selected ? (
        <View style={{ padding: 14, flexDirection: 'row', gap: 8 }}>
          <Pressable
            onPress={() => onViewDetails(op.id)}
            style={{
              flex: 1,
              backgroundColor: 'rgba(255,255,255,0.05)',
              borderWidth: 1,
              borderColor: 'rgba(59,130,246,0.35)',
              alignItems: 'center',
            }}
            className='rounded-full p-4 font-sharetech'
          >
            <SafeText className='font-sharetech' style={{ color: '#60A5FA', fontSize: 12 }}>
              View Details
            </SafeText>
          </Pressable>
          <Pressable
            onPress={onContinue}
            style={{
              flex: 1,
              backgroundColor: '#22C55E',
              alignItems: 'center',
            }}
            className='rounded-full p-4 font-sharetech'
          >
            <SafeText className='font-sharetech' style={{ color: '#0a0b1e', fontSize: 12, fontWeight: '700' }}>
              Continue
            </SafeText>
          </Pressable>
        </View>
      ) : (
        <View style={{ padding: 14 }}>
          <Pressable
            onPress={() => onChoose(op)}
            style={{
              backgroundColor: '#3B82F6',
              alignItems: 'center',
            }}
            className='rounded-full p-4 font-sharetech'
          >
            <SafeText className='font-sharetech' style={{ color: '#FFF', fontSize: 12 }}>
              {hasSelection ? 'Change to this operator' : 'Select this operator'}
            </SafeText>
          </Pressable>
        </View>
      )}
    </View>
  );
}