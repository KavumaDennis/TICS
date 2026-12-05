/**
 * OperatorSelectScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Tour operator selection screen. Replaces the Hotels tab in Bookings.
 * Travelers browse and select a tour operator who will manage their rides.
 * Displays operators from the Firestore users collection where role == "operator".
 *
 * ACCORDION STYLE: Only basic info shown initially. Full details expand when
 * an operator is selected/tapped.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, View } from 'react-native';
import { showAppAlert } from '@/src/components/AlertModal';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import PersistentTabBar from '@/src/components/PersistentTabBar';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useTripRequestStore } from '@/src/store/tripRequestStore';
import { useTripStore } from '@/src/store/tripStore';
import { fetchOperators, selectOperator, getActiveOperator } from '@/src/services/OperatorService';
import {
  filterOperatorsByCriteria,
  getOperatorOperatingCountries,
} from '@/src/services/OperatorMatchingService';
import { notifyOperatorAccepted } from '@/src/services/NotificationService';
import type { OperatorDoc } from '@/src/firebase/lastMileTypes';
import { TRIP_SERVICES, type TripServiceKey } from '@/src/firebase/travelRequestTypes';
import { SafeText } from '@/src/components/responsive/SafeText';
import OperatorGallerySection from '@/src/components/operator/OperatorGallerySection';
import {
  detectTravelerCountry,
  formatCountryDisplay,
  QUICK_OPERATING_COUNTRIES,
} from '@/src/utils/travelerCountry';
import {
  getOperatorCoverUrl,
  getOperatorGalleryImages,
} from '@/src/utils/operatorGallery';

const STAR_COLORS = ['#EF4444', '#F97316', '#F59E0B', '#22C55E', '#22C55E'];

function StarRating({ rating }: { rating?: number }) {
  const r = rating ?? 0;
  return (
    <View style={{ flexDirection: 'row', gap: 2 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Ionicons
          key={i}
          name={i <= Math.round(r) ? 'star' : 'star-outline'}
          size={12}
          color={i <= Math.round(r) ? STAR_COLORS[Math.min(i - 1, 4)] : '#64748b'}
        />
      ))}
    </View>
  );
}

export default function OperatorSelectScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { tripId, country: countryParam, service: serviceParam } = useLocalSearchParams<{
    tripId?: string;
    country?: string;
    service?: string;
  }>();
  const uid = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const trip = useTripStore((s) => {
    if (tripId) return s.trips.find((t) => t.id === tripId);
    const activeStatuses = new Set(['active', 'airborne', 'boarding', 'arriving', 'upcoming', 'delayed']);
    return s.trips.find((t) => activeStatuses.has(String(t.status || '').toLowerCase()));
  });
  const setSelectedOperator = useTripRequestStore((s) => s.setSelectedOperator);

  const initialService: TripServiceKey | 'all' =
    serviceParam && TRIP_SERVICES.some((s) => s.key === serviceParam)
      ? (serviceParam as TripServiceKey)
      : 'all';

  const [allOperators, setAllOperators] = useState<(OperatorDoc & { id: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOp, setSelectedOp] = useState<(OperatorDoc & { id: string }) | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [currentOperator, setCurrentOperator] = useState<string | null>(null);
  const [selectedCountry, setSelectedCountry] = useState<string>(
    formatCountryDisplay(countryParam) || 'all',
  );
  const [detectedCountry, setDetectedCountry] = useState<string>('');
  const [selectedService, setSelectedService] = useState<TripServiceKey | 'all'>(initialService);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const detected = await detectTravelerCountry({
        trip,
        userCountry: (user as any)?.country,
      });
      if (!mounted || !detected) return;
      setDetectedCountry(detected);
      if (!countryParam) {
        setSelectedCountry((prev) => (prev === 'all' ? detected : prev));
      }
    })();
    return () => {
      mounted = false;
    };
  }, [trip, user, countryParam]);

  useEffect(() => {
    if (!uid) {
      setLoading(false);
      return;
    }
    (async () => {
      try {
        const [ops, active] = await Promise.all([
          fetchOperators(),
          tripId ? getActiveOperator(uid, tripId) : Promise.resolve(null),
        ]);
        setAllOperators(ops);
        if (active) {
          setCurrentOperator(active.operatorName || active.operatorId);
        }
      } catch (e: any) {
        console.error('Failed to load operators:', e);
      } finally {
        setLoading(false);
      }
    })();
  }, [uid, tripId]);

  const operators = filterOperatorsByCriteria(allOperators, {
    country: selectedCountry !== 'all' ? selectedCountry : undefined,
    services: selectedService !== 'all' ? [selectedService] : [],
    serviceMatchMode: 'all',
  });

  const countryFilters: string[] = ['all'];
  if (detectedCountry && !QUICK_OPERATING_COUNTRIES.includes(detectedCountry as any)) {
    countryFilters.push(detectedCountry);
  }
  QUICK_OPERATING_COUNTRIES.forEach((c) => {
    if (!countryFilters.includes(c)) countryFilters.push(c);
  });

  const handleSelect = async () => {
    if (!selectedOp || !uid) return;

    // Without a trip, selecting an operator starts a standalone service
    // request: describe the need, then send it to this operator.
    if (!tripId) {
      setSelectedOperator(selectedOp.id);
      router.push(`/operator/describe-trip?operatorId=${selectedOp.id}` as any);
      return;
    }

    const operatorDisplayName = selectedOp.lodgeName || selectedOp.name || 'Operator';
    const operatorPhone = selectedOp.phone || selectedOp.contactPhone || undefined;

    setConfirming(true);
    try {
      await selectOperator(
        uid,
        selectedOp.id,
        operatorDisplayName,
        operatorPhone,
        selectedOp.logoUrl,
        tripId,
        user?.name || user?.email || undefined,
      );
      await notifyOperatorAccepted(uid, operatorDisplayName, tripId);
      // Let the traveler either return to Last Mile pickup or describe a full trip request
      showAppAlert(
        'Operator Selected',
        `${operatorDisplayName} is now linked to your trip.`,
        [
          { text: 'Back to Last Mile', onPress: () => router.back() },
          {
            text: 'Send Trip Request',
            onPress: () =>
              router.replace(`/operator/describe-trip?tripId=${tripId}&operatorId=${selectedOp.id}` as any),
          },
        ],
      );
    } catch (e: any) {
      showAppAlert('Error', e?.message || 'Failed to select operator');
    } finally {
      setConfirming(false);
    }
  };

  return (
    <View className="flex-1 p-1" style={{ backgroundColor: 'transparent' }}>
      {/* Header */}
      <View className='p-2 mb-4 flex-row items-center gap-3 bg-tics-amber/25 border border-tics-amber/10 rounded-full'>
        <Pressable
          onPress={() => router.back()}
          className="bg-tics-amber/35 border border-tics-amber/20 rounded-full"
          style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}
        >
          <Ionicons name="chevron-back" size={20} color="rgba(248,250,252,0.9)" />
        </Pressable>
        <View style={{ flex: 1 }}>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 17 }}>Select Tour Operator</SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11 }}>
            {tripId ? 'Choose who manages your rides' : 'Choose an operator to request a service'}
          </SafeText>
        </View>
      </View>

      <Pressable
        onPress={() =>
          router.push({
            pathname: '/operator/describe-trip' as any,
            params: {
              ...(tripId ? { tripId } : {}),
              ...(selectedService !== 'all' ? { service: selectedService } : {}),
            },
          } as any)
        }
        className="mx-2 mb-3 p-4 rounded-3xl bg-tics-amber/20 border border-tics-amber/25 flex-row items-center justify-between"
      >
        <View style={{ flex: 1, marginRight: 10 }}>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 13 }}>
            Tell us about your trip first
          </SafeText>
          <Text style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, marginTop: 2 }}>
            Enter your destination and required services to match only qualifying operators.
          </Text>
        </View>
        <Ionicons name="arrow-forward-circle" size={24} color="#60A5FA" />
      </Pressable>

      <FlatList
        horizontal
        data={countryFilters}
        keyExtractor={(c) => `sel-country-${c}`}
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 8, paddingBottom: 8 }}
        renderItem={({ item }) => {
          const active = selectedCountry === item;
          return (
            <Pressable
              onPress={() => setSelectedCountry(item)}
              className="rounded-full px-3.5 h-9 items-center justify-center flex-row gap-1"
              style={{
                backgroundColor: active ? 'rgba(34,197,94,0.22)' : 'rgba(255,255,255,0.05)',
                borderWidth: 1,
                borderColor: active ? 'rgba(34,197,94,0.5)' : 'rgba(59,130,246,0.32)',
              }}
            >
              <Ionicons name="location" size={11} color={active ? '#4ADE80' : '#94a3b8'} />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: active ? '#fff' : '#cbd5e1', fontSize: 11 }}>
                {item === 'all' ? 'All countries' : item}
              </SafeText>
            </Pressable>
          );
        }}
      />

      <FlatList
        horizontal
        data={[{ key: 'all' as const, label: 'All services' }, ...TRIP_SERVICES]}
        keyExtractor={(s) => `sel-svc-${s.key}`}
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 8, paddingBottom: 12 }}
        renderItem={({ item }) => {
          const active = selectedService === item.key;
          return (
            <Pressable
              onPress={() => setSelectedService(item.key as TripServiceKey | 'all')}
              className="rounded-full px-3.5 h-9 items-center justify-center"
              style={{
                backgroundColor: active ? 'rgba(59,130,246,0.28)' : 'rgba(255,255,255,0.05)',
                borderWidth: 1,
                borderColor: active ? 'rgba(59,130,246,0.65)' : 'rgba(59,130,246,0.32)',
              }}
            >
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: active ? '#fff' : '#cbd5e1', fontSize: 11 }}>
                {item.label}
              </SafeText>
            </Pressable>
          );
        }}
      />

      {currentOperator && (
        <View className='mx-2 mb-4 p-4 rounded-4xl bg-tics-green/15 border border-tics-green/20'>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="checkmark-circle" size={20} color="#22C55E" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#22C55E', fontSize: 13 }}>
              Currently assigned to {currentOperator}
            </SafeText>
          </View>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, marginTop: 4 }}>
            You can switch to a different operator below.
          </SafeText>
        </View>
      )}

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="large" color="#60A5FA" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 13, marginTop: 12 }}>
            Loading operators...
          </SafeText>
        </View>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          data={operators}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ gap: 12, paddingHorizontal: 4, paddingBottom: 24 }}
          ListEmptyComponent={
            <View className='rounded-4xl p-8 items-center' style={{ borderWidth: 1, borderColor: 'rgba(59,130,246,0.30)', backgroundColor: 'rgba(255,255,255,0.04)' }}>
              <Ionicons name="business-outline" size={40} color="rgba(248,250,252,0.15)" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 14, marginTop: 12 }}>
                No operators available
              </SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 12, marginTop: 6, textAlign: 'center' }}>
                Please check back later when operators register on the platform.
              </SafeText>
            </View>
          }
          renderItem={({ item }) => {
            const isSelected = selectedOp?.id === item.id;
            const displayName = item.lodgeName || item.name;
            const displayRating = item.averageRating || item.rating;
            const displayTotalRatings = item.totalRatings;
            const cover = getOperatorCoverUrl(item);
            const galleryImages = getOperatorGalleryImages(item);

            return (
              <Pressable
                onPress={() => setSelectedOp(isSelected ? null : item)}
                style={{
                  borderWidth: 1,
                  borderColor: 'rgba(59,130,246,0.32)',
                  backgroundColor: 'rgba(59,130,246,0.2)',
                  padding: 16,
                }}
                className="rounded-3xl"
              >
                {/* ── Always visible: basic info ──────────────────────── */}
                <View style={{ flexDirection: 'row', gap: 14 }}>
                  {/* Logo */}
                  <View style={{
                    width: 46, height: 46, borderRadius: 16,
                    backgroundColor: 'rgba(59,130,246,0.15)',
                    alignItems: 'center', justifyContent: 'center',
                    overflow: 'hidden',
                  }}>
                    {cover ? (
                      <View style={{ width: 60, height: 60, overflow: 'hidden' }}>
                        <Image source={{ uri: cover }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={150} />
                      </View>
                    ) : (
                      <Ionicons name="business" size={28} color="#60A5FA" />
                    )}
                  </View>

                  {/* Basic info */}
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 15, flexShrink: 1 }}>
                        {displayName}
                      </SafeText>
                      {galleryImages.length > 0 && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 99, paddingHorizontal: 6, paddingVertical: 1, backgroundColor: 'rgba(139,92,246,0.16)' }}>
                          <Ionicons name="images" size={9} color="#A78BFA" />
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 9 }}>
                            {galleryImages.length}
                          </SafeText>
                        </View>
                      )}
                    </View>
                    {item.name !== displayName && (
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 10 }}>
                        {item.name}
                      </SafeText>
                    )}
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <StarRating rating={displayRating} />
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11 }}>
                        {displayRating?.toFixed(1) || 'N/A'}
                        {displayTotalRatings != null && displayTotalRatings > 0 ? ` (${displayTotalRatings})` : ''}
                      </SafeText>
                    </View>
                    {/* Operating countries & drivers - always visible */}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 2 }}>
                      {getOperatorOperatingCountries(item).length > 0 && (
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 10 }}>
                          <Ionicons name="location" size={10} color="#64748b" />{' '}
                          {getOperatorOperatingCountries(item).slice(0, 3).join(', ')}
                        </SafeText>
                      )}
                      {item.availableDrivers != null && (
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#22C55E', fontSize: 10 }}>
                          <Ionicons name="people" size={10} color="#22C55E" /> {item.availableDrivers} drivers
                        </SafeText>
                      )}
                    </View>
                    {Array.isArray(item.services) && item.services.length > 0 && (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                        {item.services.slice(0, 3).map((svc) => (
                          <View
                            key={svc}
                            style={{
                              borderRadius: 99,
                              backgroundColor: 'rgba(139,92,246,0.14)',
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                            }}
                          >
                            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 9, textTransform: 'capitalize' }}>
                              {svc.replace(/_/g, ' ')}
                            </SafeText>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>

                  {/* Expand/collapse indicator */}
                  <View style={{ justifyContent: 'center' }}>
                    <Ionicons
                      name={isSelected ? 'chevron-up' : 'chevron-down'}
                      size={18}
                      color={isSelected ? '#60A5FA' : '#64748b'}
                    />
                  </View>
                </View>

                {/* ── Accordion: expanded details when selected ────────── */}
                {isSelected && (
                  <View style={{ marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)' }}>
                    {galleryImages.length > 0 && (
                      <OperatorGallerySection
                        images={galleryImages}
                        operatorName={displayName}
                        style={{ marginBottom: 12 }}
                      />
                    )}

                    {/* Description */}
                    {item.description && (
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, lineHeight: 18, marginBottom: 10 }}>
                        {item.description}
                      </SafeText>
                    )}

                    {/* Languages */}
                    {item.languages && item.languages.length > 0 && (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
                        {item.languages.map((lang, i) => (
                          <View key={i} style={{ borderRadius: 99, backgroundColor: 'rgba(139,92,246,0.15)', paddingHorizontal: 10, paddingVertical: 3 }}>
                            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 10 }}>{lang}</SafeText>
                          </View>
                        ))}
                      </View>
                    )}

                    {/* Phone */}
                    {item.phone && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                        <Ionicons name="call" size={14} color="#60A5FA" />
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#e2e8f0', fontSize: 12 }}>{item.phone}</SafeText>
                      </View>
                    )}

                    {/* Website */}
                    {item.website && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                        <Ionicons name="globe" size={14} color="#60A5FA" />
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#60A5FA', fontSize: 12 }}>{item.website}</SafeText>
                      </View>
                    )}

                    {/* Select button */}
                    <Pressable
                      onPress={handleSelect}
                      disabled={confirming}
                      className="rounded-full mt-3"
                      style={{
                        backgroundColor: '#3B82F6',
                        paddingVertical: 14,
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexDirection: 'row',
                        gap: 8,
                      }}
                    >
                      {confirming ? (
                        <ActivityIndicator size={16} color="#fff" />
                      ) : (
                        <>
                          <Ionicons name="checkmark-circle" size={18} color="#fff" />
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fff', fontSize: 13 }}>
                            {tripId ? `Select ${displayName}` : `Request ${displayName}`}
                          </SafeText>
                        </>
                      )}
                    </Pressable>
                  </View>
                )}
              </Pressable>
            );
          }}
        />
      )}

      <PersistentTabBar />
    </View>
  );
}

export { OperatorSelectScreen };
