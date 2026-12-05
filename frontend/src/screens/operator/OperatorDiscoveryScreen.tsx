/**
 * OperatorDiscoveryScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Standalone operator marketplace. Travelers can browse, search and filter
 * operators without creating a trip first, then describe the service they need.
 *
 * This is the trip-optional entry point: selecting an operator carries the id
 * into the Describe → Request flow, where tripId is null unless the traveler
 * explicitly links a trip.
 */

import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import PersistentTabBar from '@/src/components/PersistentTabBar';
import { SearchField } from '@/src/components/SearchField';
import { SafeText } from '@/src/components/responsive/SafeText';
import {
  TRIP_SERVICES,
  type TripServiceKey,
} from '@/src/firebase/travelRequestTypes';
import type { OperatorDoc } from '@/src/firebase/lastMileTypes';
import { fetchOperators } from '@/src/services/OperatorService';
import {
  filterOperatorsByCriteria,
  getOperatorOperatingCountries,
} from '@/src/services/OperatorMatchingService';
import { useTripRequestStore } from '@/src/store/tripRequestStore';
import { useTripStore } from '@/src/store/tripStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import {
  detectTravelerCountry,
  formatCountryDisplay,
  QUICK_OPERATING_COUNTRIES,
} from '@/src/utils/travelerCountry';
import {
  getOperatorCoverUrl,
  getOperatorGalleryImages,
} from '@/src/utils/operatorGallery';

type OperatorItem = OperatorDoc & { id: string };

const CATEGORY_FILTERS = [{ key: 'all' as const, label: 'All' }, ...TRIP_SERVICES];

export default function OperatorDiscoveryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { service: serviceParam, country: countryParam } = useLocalSearchParams<{
    service?: string;
    country?: string;
  }>();
  const setSelectedOperator = useTripRequestStore((s) => s.setSelectedOperator);
  const activeTrip = useTripStore((s) => {
    const activeStatuses = new Set(['active', 'airborne', 'boarding', 'arriving', 'upcoming', 'delayed']);
    return (
      s.trips.find((t) => activeStatuses.has(String(t.status || '').toLowerCase())) ??
      undefined
    );
  });
  const user = useAuthStore((s) => s.user);

  const initialService: TripServiceKey | 'all' =
    serviceParam && TRIP_SERVICES.some((s) => s.key === serviceParam)
      ? (serviceParam as TripServiceKey)
      : 'all';

  const [operators, setOperators] = useState<OperatorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [search, setSearch] = useState('');
  const [service, setService] = useState<TripServiceKey | 'all'>(initialService);
  const [selectedCountry, setSelectedCountry] = useState<string>(
    formatCountryDisplay(countryParam) || 'all',
  );
  const [detectedCountry, setDetectedCountry] = useState<string>('');

  useEffect(() => {
    let mounted = true;
    (async () => {
      const detected = await detectTravelerCountry({
        trip: activeTrip,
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
  }, [activeTrip, user, countryParam]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        setLoading(true);
        setError(null);
        const ops = await fetchOperators();
        if (mounted) setOperators(ops);
      } catch (e: any) {
        if (mounted) setError(e?.message || 'Failed to load operators.');
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [retryTick]);

  const countryFilters = useMemo(() => {
    const list: string[] = ['all'];
    if (detectedCountry && !QUICK_OPERATING_COUNTRIES.includes(detectedCountry as any)) {
      list.push(detectedCountry);
    }
    QUICK_OPERATING_COUNTRIES.forEach((c) => {
      if (!list.includes(c)) list.push(c);
    });
    return list;
  }, [detectedCountry]);

  const visibleOperators = useMemo(() => {
    const filtered = filterOperatorsByCriteria(operators, {
      country: selectedCountry !== 'all' ? selectedCountry : undefined,
      services: service !== 'all' ? [service] : [],
      serviceMatchMode: 'all',
    });

    const needle = search.trim().toLowerCase();
    if (!needle) return filtered;

    return filtered.filter((op) => {
      const haystack = [
        op.lodgeName,
        op.name,
        op.country,
        ...(op.operatingCountries ?? []),
        op.location,
        op.description,
        ...(op.services ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [operators, search, service, selectedCountry]);

  const openOperator = (op: OperatorItem) => {
    setSelectedOperator(op.id);
    router.push({
      pathname: '/operator/describe-trip',
      params: {
        operatorId: op.id,
        ...(service !== 'all' ? { service } : {}),
      },
    } as any);
  };

  const retry = () => setRetryTick((t) => t + 1);

  return (
    <View className='p-1' style={{ flex: 1, backgroundColor: 'transparent' }}>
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
            Find an Operator
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11 }}>
            {selectedCountry !== 'all'
              ? `Operators operating in ${selectedCountry}`
              : 'Filter by country and required services'}
          </SafeText>
        </View>
      </View>

      <Pressable
        onPress={() =>
          router.push({
            pathname: '/operator/describe-trip',
            params: {
              ...(service !== 'all' ? { service } : {}),
            },
          } as any)
        }
        className="mb-3 rounded-3xl px-4 py-3 flex-row items-center justify-between bg-tics-amber/20 border border-tics-amber/25"
      >
        <View style={{ flex: 1, marginRight: 10 }}>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 13 }}>
            Tell us about your trip first
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11, marginTop: 2 }}>
            Choose your destination and required services to match exact operators.
          </SafeText>
        </View>
        <Ionicons name="arrow-forward-circle" size={24} color="#60A5FA" />
      </Pressable>

      <SearchField
        value={search}
        onChangeText={setSearch}
        placeholder="Search by name, country or service"
        containerClassName="mb-3"
        testID="operator-search"
      />

      <FlatList
        horizontal
        data={countryFilters}
        keyExtractor={(item) => `country-${item}`}
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 8, paddingBottom: 10 }}
        renderItem={({ item }) => {
          const active = selectedCountry === item;
          const label = item === 'all' ? 'All countries' : item;
          return (
            <Pressable
              onPress={() => setSelectedCountry(item)}
              className="rounded-full px-4 h-9 items-center justify-center flex-row gap-1.5"
              style={{
                backgroundColor: active ? 'rgba(34,197,94,0.22)' : 'rgba(255,255,255,0.05)',
                borderWidth: 1,
                borderColor: active ? 'rgba(34,197,94,0.5)' : 'rgba(59,130,246,0.32)',
                maxHeight: 38,
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Ionicons
                name="location"
                size={11}
                color={active ? '#4ADE80' : '#94a3b8'}
              />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: active ? '#fff' : '#cbd5e1', fontSize: 11 }}>
                {label}
              </SafeText>
            </Pressable>
          );
        }}
      />

      <FlatList
        horizontal
        data={CATEGORY_FILTERS}
        keyExtractor={(item) => item.key}
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
        renderItem={({ item }) => {
          const active = service === item.key;
          return (
            <Pressable
              onPress={() => setService(item.key as TripServiceKey | 'all')}
              className="rounded-full px-5 h-10 items-center justify-center"
              style={{
                backgroundColor: active ? 'rgba(59,130,246,0.28)' : 'rgba(255,255,255,0.05)',
                borderWidth: 1,
                borderColor: active ? 'rgba(59,130,246,0.65)' : 'rgba(59,130,246,0.32)',
                maxHeight: 42
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: active ? '#fff' : '#cbd5e1', fontSize: 11 }}>
                {item.label}
              </SafeText>
            </Pressable>
          );
        }}
      />

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="large" color="#60A5FA" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 13, marginTop: 12 }}>
            Loading operators…
          </SafeText>
        </View>
      ) : error ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Ionicons name="alert-circle" size={48} color="#EF4444" style={{ marginBottom: 16 }} />
          <SafeText style={{ color: '#F8FAFC', fontSize: 16, textAlign: 'center', marginBottom: 16 }}>{error}</SafeText>
          <Pressable onPress={retry} className="rounded-full p-4" style={{ backgroundColor: 'rgba(59,130,246,0.15)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.2)', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="refresh" size={18} color="#3B82F6" />
            <SafeText style={{ color: '#3B82F6', fontSize: 14 }}>Try again</SafeText>
          </Pressable>
        </View>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          data={visibleOperators}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingBottom: 24, gap: 12 }}
          ListEmptyComponent={
            <View className='rounded-4xl p-8 items-center' style={{ borderWidth: 1, borderColor: 'rgba(59,130,246,0.30)', backgroundColor: 'rgba(255,255,255,0.04)' }}>
              <Ionicons name="business-outline" size={40} color="rgba(248,250,252,0.15)" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 14, marginTop: 12 }}>
                No operators match
              </SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 12, marginTop: 6, textAlign: 'center' }}>
                {selectedCountry !== 'all'
                  ? `No operators found operating in ${selectedCountry} for the selected service.`
                  : 'Try another service category or clear your search.'}
              </SafeText>
              {(search.length > 0 || service !== 'all' || selectedCountry !== 'all') && (
                <Pressable
                  onPress={() => { setSearch(''); setService('all'); setSelectedCountry('all'); }}
                  className="rounded-full px-4 py-2 mt-4"
                  style={{ backgroundColor: 'rgba(59,130,246,0.18)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.35)' }}
                >
                  <SafeText style={{ color: '#60A5FA', fontSize: 12 }}>Clear filters</SafeText>
                </Pressable>
              )}
            </View>
          }
          renderItem={({ item }) => <OperatorCard op={item} onRequest={() => openOperator(item)} onViewProfile={() => router.push(`/operator/details/${item.id}` as any)} />}
        />
      )}

      <PersistentTabBar />
    </View>
  );
}

function OperatorCard({
  op,
  onRequest,
  onViewProfile,
}: {
  op: OperatorItem;
  onRequest: () => void;
  onViewProfile: () => void;
}) {
  const name = op.lodgeName || op.name || 'Operator';
  const rating = op.averageRating ?? op.rating;
  const verified = (op as OperatorDoc & { verified?: boolean }).verified === true;
  const avatar = op.profileImage || op.logoUrl;
  const cover = getOperatorCoverUrl(op);
  const galleryCount = getOperatorGalleryImages(op).length;
  const services = (op.services ?? []).slice(0, 3);

  return (
    <View
      className="rounded-3xl bg-tics-amber/20 border border-tics-amber/30 p-4">
      {galleryCount > 0 && cover && (
        <Pressable
          onPress={onViewProfile}
          accessibilityRole="imagebutton"
          accessibilityLabel={`View ${name} profile and ${galleryCount} photos`}
          style={{ height: 104, borderRadius: 16, overflow: 'hidden', marginBottom: 12, backgroundColor: 'rgba(15,23,42,0.9)' }}
        >
          <Image source={{ uri: cover }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={200} />
          <LinearGradient
            colors={['rgba(4,7,20,0)', 'rgba(4,7,20,0.72)']}
            style={StyleSheet.absoluteFill}
          />
          <View style={{ position: 'absolute', right: 10, bottom: 8, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 99, paddingHorizontal: 9, paddingVertical: 4, backgroundColor: 'rgba(4,7,20,0.65)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' }}>
            <Ionicons name="images" size={11} color="#F8FAFC" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC', fontSize: 10 }}>
              {galleryCount} {galleryCount === 1 ? 'photo' : 'photos'}
            </SafeText>
          </View>
        </Pressable>
      )}
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View className='rounded-full' style={{ width: 48, height: 48, overflow: 'hidden', backgroundColor: 'rgba(59,130,246,0.15)', alignItems: 'center', justifyContent: 'center' }}>
          {avatar ? (
            <Image source={{ uri: avatar }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
          ) : (
            <Ionicons name="business" size={24} color="#60A5FA" />
          )}
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC', fontSize: 15, flexShrink: 1 }}>
              {name}
            </SafeText>
            {verified && <Ionicons name="shield-checkmark" size={13} color="#22C55E" />}
          </View>
          <View className='' style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 3 }}>
            <View className=' text-yellow-200 p-1 border border-yellow-400/30 flex-row items-center gap-1 rounded-full px-2.5'>
              <Ionicons name="star" size={12} color="#fef08a" />
              <SafeText className='text-yellow-200' style={{ fontFamily: 'ShareTech_400Regular', fontSize: 11 }}>
                {rating != null ? rating.toFixed(1) : 'New'}{op.totalRatings ? ` (${op.totalRatings})` : ''}
              </SafeText>
            </View>

            {getOperatorOperatingCountries(op).length > 0 && (
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 10 }}>
                • {getOperatorOperatingCountries(op).slice(0, 3).join(', ')}
              </SafeText>
            )}
          </View>
        </View>
      </View>

      {!!op.description && (
        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, lineHeight: 18, marginTop: 10 }} numberOfLines={2}>
          {op.description}
        </SafeText>
      )}

      {services.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
          {services.map((svc) => (
            <View key={svc} className="rounded-full px-2.5 py-1" style={{ backgroundColor: 'rgba(139,92,246,0.14)' }}>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 9, textTransform: 'capitalize' }}>
                {svc.replace(/_/g, ' ')}
              </SafeText>
            </View>
          ))}
        </View>
      )}

      <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
        <Pressable
          onPress={onViewProfile}
          className="rounded-full flex-1 py-6 items-center"
          style={{ backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(59,130,246,0.35)' }}
        >
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12 }}>View profile</SafeText>
        </Pressable>
        <Pressable
          onPress={onRequest}
          className="rounded-full flex-1 py-6 items-center flex-row justify-center gap-1.5 bg-tics-amber/30"
        >
          <Ionicons name="send" size={13} color="#fff" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fff', fontSize: 12 }}>Request service</SafeText>
        </Pressable>
      </View>
    </View>
  );
}
