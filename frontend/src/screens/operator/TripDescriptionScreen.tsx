/**
 * TripDescriptionScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Step 1 of the traveler workflow: "Tell us about your trip".
 *
 * Collects destination, travel dates, traveler count, trip type, required
 * services, optional budget + currency, and optional extra notes, then hands
 * off to the operator matching screen.
 *
 * The draft lives in useTripRequestStore, so values survive back/forward
 * navigation between flow steps. Destination search uses the existing
 * Firestore destinations dataset (SearchService.searchFirestoreDestinations)
 * — no external API is required, and free-text entry is always available.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { AntDesign, Ionicons } from '@expo/vector-icons';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import PersistentTabBar from '@/src/components/PersistentTabBar';
import ProgressTracker from '@/src/components/ProgressTracker';
import { SafeText } from '@/src/components/responsive/SafeText';
import { KeyboardSafeView } from '@/src/components/ui/KeyboardSafeView';
import { InteractiveActionButton } from '@/src/components/ui/InteractiveActionButton';
import { SearchService } from '@/src/modules/explore/services/SearchService';
import type { SearchResult } from '@/src/modules/explore/types';
import { getDestinationByName } from '@/src/services/DestinationsService';
import { useTripRequestStore } from '@/src/store/tripRequestStore';
import { useTripStore } from '@/src/store/tripStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import { inferCountryFromText, normalizeCountryName } from '@/src/services/OperatorMatchingService';
import * as Location from 'expo-location';
import {
  CURRENCIES,
  MAX_TRAVELERS,
  NOTES_MAX_LENGTH,
  TRIP_SERVICES,
  TRIP_TYPES,
  type TripDescriptionErrors,
  type TripServiceKey,
} from '@/src/firebase/travelRequestTypes';
import {
  formatDateOnly,
  parseDateOnly,
  todayOnly,
  toDateOnly,
  validateTripDescription,
} from '@/src/utils/tripDescriptionValidation';
import { FLOW_STEP_STATES, buildFlowSteps } from './flowSteps';

/* ── Small local building blocks (match existing dark-theme conventions) ─── */

function SectionLabel({ text, required }: { text: string; required?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8 }}>
      <Text
        className='text-tics-amber font-sharetech'
        style={{
          letterSpacing: 0.8,
        }}
      >
        {text}
      </Text>
      {required ? (
        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#EF4444', fontSize: 11 }}>*</SafeText>
      ) : (
        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 9 }}>
          (optional)
        </SafeText>
      )}
    </View>
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 }}>
      <Ionicons name="alert-circle" size={12} color="#EF4444" />
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#EF4444', fontSize: 11 }}>
        {message}
      </SafeText>
    </View>
  );
}

function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        borderRadius: 999,
        borderWidth: 1,
        backgroundColor: active ? 'rgba(30,86,205,0.45)' : 'rgba(255,255,255,0.05)',
        borderColor: active ? 'rgba(59,130,246,0.65)' : 'rgba(59,130,246,0.32)',
      }}
      className='flex-row p-1 gap-2 items-center justify-center'
    >
      <View className='w-10 h-10 items-center justify-center rounded-full border border-tics-amber/30'>
        <AntDesign name="info-circle" size={14} color="#cbd5e1" />
      </View>
      <SafeText
        className='mr-2'
        style={{
          fontFamily: 'ShareTech_400Regular',
          color: active ? '#fff' : '#cbd5e1',
          fontSize: 12,
        }}
      >
        {label}
      </SafeText>
    </Pressable>
  );
}

function Card({ children, style }: { children: React.ReactNode; style?: any }) {
  return (
    <View
      className="rounded-3xl bg-tics-amber/25"
      style={{ padding: 12, ...style }}
    >
      {children}
    </View>
  );
}

const INPUT_STYLE = {
  backgroundColor: 'rgba(255,255,255,0.05)',
  borderWidth: 1,
  borderColor: 'rgba(59,130,246,0.38)',
  borderRadius: 999,
  paddingHorizontal: 18,
  paddingVertical: 14,
  color: '#f8fafc',
  fontSize: 14,
  fontFamily: 'ShareTech_400Regular' as const,
};

/* ── Screen ───────────────────────────────────────────────────────────────── */

export default function TripDescriptionScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { tripId: tripIdParam, operatorId: operatorIdParam, service: serviceParam } = useLocalSearchParams<{
    tripId?: string;
    operatorId?: string;
    service?: string;
  }>();

  const draft = useTripRequestStore((s) => s.draft);
  const currencyTouched = useTripRequestStore((s) => s.currencyTouched);
  const patchDraft = useTripRequestStore((s) => s.patchDraft);
  const setDestination = useTripRequestStore((s) => s.setDestination);
  const toggleService = useTripRequestStore((s) => s.toggleService);
  const setTripType = useTripRequestStore((s) => s.setTripType);
  const setStoreTripId = useTripRequestStore((s) => s.setTripId);
  const setSelectedOperator = useTripRequestStore((s) => s.setSelectedOperator);
  const touchCurrency = useTripRequestStore((s) => s.touchCurrency);

  const trip = useTripStore((s) =>
    tripIdParam ? s.trips.find((t) => t.id === tripIdParam) ?? null : null,
  );
  const userDoc = useUserDocStore((s) => s.doc);

  const [countryInput, setCountryInput] = useState(draft.destination.country || '');
  const [errors, setErrors] = useState<TripDescriptionErrors>({});
  const [submitted, setSubmitted] = useState(false);

  /* Destination search (Firestore-only, debounced) */
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* iOS inline date pickers (Android uses the native imperative dialog) */
  const [showDepPicker, setShowDepPicker] = useState(false);
  const [showRetPicker, setShowRetPicker] = useState(false);

  /* Budget text state (numbers live in the store) */
  const [budgetMinText, setBudgetMinText] = useState(
    draft.budgetMin !== null ? String(draft.budgetMin) : '',
  );
  const [budgetMaxText, setBudgetMaxText] = useState(
    draft.budgetMax !== null ? String(draft.budgetMax) : '',
  );

  /* Link the flow to an existing trip when opened from the dashboard */
  useEffect(() => {
    // Always resync: opening the flow without a trip must not inherit the
    // previous flow's tripId (it would mis-fill the match screen's operator).
    setStoreTripId(tripIdParam ?? null);
  }, [tripIdParam, setStoreTripId]);

  /* Marketplace entry: an operator chosen from the directory skips matching;
   * a fresh entry without operatorIdParam clears any stale previous selection. */
  useEffect(() => {
    setSelectedOperator(operatorIdParam ?? null);
  }, [operatorIdParam, setSelectedOperator]);

  /* Entry from "Last Mile" or a service category preselects that service. */
  useEffect(() => {
    if (!serviceParam) return;
    if (!TRIP_SERVICES.some((s) => s.key === serviceParam)) return;
    if (draft.services.includes(serviceParam as TripServiceKey)) return;
    toggleService(serviceParam as TripServiceKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceParam]);

  /* Keep country input synced with destination draft */
  useEffect(() => {
    if (draft.destination.country && draft.destination.country !== countryInput) {
      setCountryInput(draft.destination.country);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.destination.country]);

  /* Auto-detect traveler country (GPS if already granted, else profile) when empty */
  useEffect(() => {
    if (draft.destination.country || trip) return;
    let cancelled = false;
    (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status === 'granted') {
          const pos = await Location.getLastKnownPositionAsync();
          if (pos && !cancelled) {
            const geo = await Location.reverseGeocodeAsync({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            });
            const detected = geo[0]?.country?.trim();
            if (detected && !cancelled) {
              setCountryInput((prev) => prev || detected);
              if (draft.destination.name && !draft.destination.country) {
                setDestination({ ...draft.destination, country: detected });
              }
              return;
            }
          }
        }
      } catch {
        /* non-fatal */
      }
      const profileCountry = String((userDoc as any)?.country ?? '').trim();
      if (profileCountry && !cancelled) {
        setCountryInput((prev) => prev || profileCountry);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.id, (userDoc as any)?.country]);

  /* Prefill from an existing trip — only while the draft is still untouched */
  useEffect(() => {
    if (!trip) return;
    if (draft.destination.name || draft.departureDate) return;

    const patch: Parameters<typeof patchDraft>[0] = {};
    const inferredCountry =
      normalizeCountryName(trip.destinationAirport?.countryCode) ||
      inferCountryFromText(trip.to);
    const formattedCountry = inferredCountry
      ? inferredCountry.replace(/\b\w/g, (c) => c.toUpperCase())
      : undefined;

    if (trip.to) {
      patch.destination = {
        name: trip.to,
        ...(formattedCountry ? { country: formattedCountry } : {}),
        ...(trip.destinationAirport?.countryCode ? { countryCode: trip.destinationAirport.countryCode } : {}),
      };
      if (formattedCountry) setCountryInput(formattedCountry);
    }
    const dep = trip.departureTime ? new Date(trip.departureTime) : null;
    if (dep && dep.getTime() >= todayOnly().getTime()) {
      patch.departureDate = toDateOnly(dep);
      if (trip.arrivalTime) patch.returnDate = toDateOnly(new Date(trip.arrivalTime));
    }
    if (Object.keys(patch).length) patchDraft(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.id]);

  /* Revalidate after the first submit attempt so errors clear as user fixes */
  useEffect(() => {
    if (submitted) setErrors(validateTripDescription(draft));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  /* Debounced destination search (Firestore destinations only) */
  const runSearch = useCallback((text: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (text.trim().length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimer.current = setTimeout(async () => {
      try {
        const results = await SearchService.searchFirestoreDestinations(text.trim());
        setSearchResults(results.slice(0, 6));
      } catch {
        // Graceful: free-text entry keeps the workflow fully functional.
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);
  }, []);

  useEffect(() => {
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, []);

  const pickDestination = async (result: SearchResult) => {
    const base = {
      name: result.name,
      country: result.country || countryInput.trim() || undefined,
      destinationId: result.destinationId || undefined,
    };
    setDestination(base);
    if (base.country) setCountryInput(base.country);
    setSearchText('');
    setSearchResults([]);
    // Enrich with countryCode + suggested currency (best effort, Firestore only).
    try {
      const meta = await getDestinationByName(result.name);
      if (meta) {
        setDestination({
          ...base,
          country: meta.country || base.country,
          countryCode: meta.countryCode || undefined,
        });
        if (meta.currency && !currencyTouched) patchDraft({ currency: meta.currency });
      }
    } catch {
      /* keep the basic selection */
    }
  };

  const useFreeTextDestination = () => {
    const name = searchText.trim();
    if (!name) return;
    const inferred = inferCountryFromText(name);
    const resolvedCountry =
      countryInput.trim() ||
      (inferred ? inferred.replace(/\b\w/g, (c) => c.toUpperCase()) : undefined);
    setDestination({ name, ...(resolvedCountry ? { country: resolvedCountry } : {}) });
    if (resolvedCountry && !countryInput.trim()) setCountryInput(resolvedCountry);
    setSearchText('');
    setSearchResults([]);
  };

  const applyOperatingCountry = (countryValue: string) => {
    setCountryInput(countryValue);
    const trimmed = countryValue.trim();
    if (draft.destination.name) {
      setDestination({ ...draft.destination, country: trimmed || undefined });
    } else if (trimmed) {
      setDestination({ name: trimmed, country: trimmed });
    }
  };

  /* Date pickers — Android imperative dialog (same pattern as TripInputScreen) */
  const openDeparturePicker = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: parseDateOnly(draft.departureDate) ?? new Date(),
        mode: 'date',
        minimumDate: todayOnly(),
        is24Hour: true,
        onChange: (_: any, date?: Date) => {
          if (date) patchDraft({ departureDate: toDateOnly(date) });
        },
      });
    } else {
      setShowDepPicker((v) => !v);
      setShowRetPicker(false);
    }
  };

  const openReturnPicker = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value:
          parseDateOnly(draft.returnDate) ??
          parseDateOnly(draft.departureDate) ??
          new Date(),
        mode: 'date',
        minimumDate: parseDateOnly(draft.departureDate) ?? todayOnly(),
        is24Hour: true,
        onChange: (_: any, date?: Date) => {
          if (date) patchDraft({ returnDate: toDateOnly(date) });
        },
      });
    } else {
      setShowRetPicker((v) => !v);
      setShowDepPicker(false);
    }
  };

  /* Budget parsing (numeric keyboard, digits only) */
  const onBudgetChange = (text: string, which: 'min' | 'max') => {
    const cleaned = text.replace(/[^\d.]/g, '');
    if (which === 'min') {
      setBudgetMinText(cleaned);
      patchDraft({ budgetMin: cleaned === '' ? null : Number(cleaned) });
    } else {
      setBudgetMaxText(cleaned);
      patchDraft({ budgetMax: cleaned === '' ? null : Number(cleaned) });
    }
  };

  /* Submit → confirm (directory entry) or operator matching */
  const handleSubmit = () => {
    setSubmitted(true);
    let effectiveDraft = draft;
    const trimmedCountry = countryInput.trim();
    if (trimmedCountry && !draft.destination.country) {
      const nextDestination = { ...draft.destination, country: trimmedCountry };
      setDestination(nextDestination);
      effectiveDraft = { ...draft, destination: nextDestination };
    }
    const found = validateTripDescription(effectiveDraft);
    setErrors(found);
    if (Object.keys(found).length) return;
    if (operatorIdParam) {
      router.push({ pathname: '/operator/request-confirm' } as any);
      return;
    }
    router.push({ pathname: '/operator/matching' } as any);
  };

  const travelerCountLabel = draft.travelers === 1 ? '1 traveler' : draft.travelers + ' travelers';

  return (
    <View className="flex-1 p-1" style={{ backgroundColor: 'transparent' }}>
      <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.describe)} />
      <KeyboardSafeView
        style={{ flex: 1 }}
        iosVerticalOffset={insets.bottom}
      >
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
        >

          <View className='px-1' style={{ marginBottom: 20 }}>
            <SafeText className='mt-2' style={{ color: '#F8FAFC', fontSize: 20, fontFamily: 'ShareTech_400Regular', marginBottom: 6 }}>
              Tell us about your trip
            </SafeText>
            <Text className='font-sharetech' style={{ color: 'rgba(226,232,240,0.72)', fontSize: 13 }}>
              Tell us your destination country and required services — we&apos;ll bring back operators operating there who offer those services.
            </Text>
          </View>

          {/* Destination & Operating Country */}
          <Card>
            <SectionLabel text="Destination & Country" required={true} />
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
              <TextInput
                style={[INPUT_STYLE, { flex: 1 }]}
                value={searchText}
                onChangeText={(t) => { setSearchText(t); runSearch(t); }}
                placeholder="City, park or destination (e.g. Kampala, Bwindi)"
                placeholderTextColor="#64748b"
                returnKeyType="search"
                onSubmitEditing={useFreeTextDestination}
              />
              <Pressable
                onPress={useFreeTextDestination}
                disabled={!searchText.trim()}
                style={{ backgroundColor: searching ? 'rgba(59,130,246,0.3)' : '#3B82F6', alignItems: 'center', justifyContent: 'center', opacity: searching || searchText.trim() ? 1 : 0.5 }}
                className='rounded-full p-5 px-7'
              >
                <SafeText className='font-sharetech' style={{ color: '#FFF', fontSize: 12, fontWeight: '600' }}>Set</SafeText>
              </Pressable>
            </View>
            {searching && <ActivityIndicator size={20} color="#3B82F6" style={{ marginTop: 8 }} />}
            {searchResults.length > 0 && (
              <View style={{ marginTop: 8 }}>
                <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11, marginBottom: 6 }}>Select a destination:</SafeText>
                {searchResults.map((r) => (
                  <Pressable
                    key={r.name}
                    onPress={() => pickDestination(r)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }}
                  >
                    <Ionicons name="location" size={16} color="#64748b" />
                    <SafeText className='font-sharetech' style={{ color: '#F8FAFC', fontSize: 13 }}>{r.name}{r.country ? ', ' + r.country : ''}</SafeText>
                  </Pressable>
                ))}
              </View>
            )}

            {/* Country selector (used to filter operators operating in this country) */}
            <View style={{ marginTop: 10 }}>
              <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.72)', fontSize: 11, marginBottom: 6 }}>
                Country (filters operators operating here):
              </SafeText>
              <TextInput
                style={INPUT_STYLE}
                value={countryInput}
                onChangeText={(t) => applyOperatingCountry(t)}
                placeholder="e.g. Uganda, Kenya, Tanzania, Rwanda"
                placeholderTextColor="#64748b"
              />
              <View className='flex-row' style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {['Uganda', 'Kenya', 'Tanzania', 'Rwanda', 'South Africa'].map((c) => {
                  const active = countryInput.trim().toLowerCase() === c.toLowerCase();
                  return (
                    <Pressable
                      key={c}
                      onPress={() => applyOperatingCountry(c)}
                      className='rounded-full p-1 flex-row items-center gap-1'
                      style={{
                        backgroundColor: active ? 'rgba(30,86,205,0.45)' : 'rgba(255,255,255,0.05)',
                        borderWidth: 1,
                        borderColor: active ? 'rgba(59,130,246,0.65)' : 'rgba(59,130,246,0.32)',
                      }}
                    >
                      <View className='w-9 h-9 border border-tics-amber/20 rounded-full items-center justify-center'>
                        <Ionicons name="location" size={18} color="white" />
                      </View>
                      <SafeText className='font-sharetech mr-1' style={{ color: active ? '#fff' : '#cbd5e1', fontSize: 11 }}>
                        {c}
                      </SafeText>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {draft.destination.name && (
              <View className='rounded-full p-1 self-start border border-tics-green/30' style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, backgroundColor: 'rgba(34,197,94,0.5)' }}>
                <View className='w-10 h-10 rounded-full justify-center items-center border border-white/30'>
                  <Ionicons name="location" size={16} color="#fff" />
                </View>
                <SafeText className='font-sharetech mr-1.5 text-white/90' style={{ fontSize: 12 }}>
                  {draft.destination.name}
                  {draft.destination.country && draft.destination.country.toLowerCase() !== draft.destination.name.toLowerCase()
                    ? `, ${draft.destination.country}`
                    : ''}
                </SafeText>
              </View>
            )}
            {errors.destination && <FieldError message={errors.destination} />}
          </Card>

          {/* Travel Dates */}
          <Card style={{ marginTop: 12 }}>
            <SectionLabel text="Travel Dates" required={true} />
            <View style={{ flexDirection: 'row', gap: 10, }}>
              <Pressable
                onPress={openDeparturePicker}
                style={{ flex: 1, ...INPUT_STYLE, minHeight: 52, justifyContent: 'center' }}
              >
                <SafeText className='font-sharetech ' style={{ color: '#F8FAFC', fontSize: 14 }}>{formatDateOnly(draft.departureDate) || 'Departure date'}</SafeText>
              </Pressable>
              <Pressable
                onPress={openReturnPicker}
                style={{ flex: 1, ...INPUT_STYLE, minHeight: 52, justifyContent: 'center' }}
              >
                <SafeText className='font-sharetech ' style={{ color: '#F8FAFC', fontSize: 14 }}>{formatDateOnly(draft.returnDate) || 'Return date (optional)'}</SafeText>
              </Pressable>
            </View>
            {Platform.OS !== 'android' && showDepPicker && (
              <DateTimePicker
                value={parseDateOnly(draft.departureDate) ?? new Date()}
                mode="date"
                minimumDate={todayOnly()}
                display="default"
                onChange={(_: any, date?: Date) => {
                  if (date) patchDraft({ departureDate: toDateOnly(date) });
                  setShowDepPicker(false);
                }}
              />
            )}
            {Platform.OS !== 'android' && showRetPicker && (
              <DateTimePicker
                value={parseDateOnly(draft.returnDate) ?? parseDateOnly(draft.departureDate) ?? new Date()}
                mode="date"
                minimumDate={parseDateOnly(draft.departureDate) ?? todayOnly()}
                display="default"
                onChange={(_: any, date?: Date) => {
                  if (date) patchDraft({ returnDate: toDateOnly(date) });
                  setShowRetPicker(false);
                }}
              />
            )}
            {errors.departureDate && <FieldError message={errors.departureDate} />}
            {errors.returnDate && <FieldError message={errors.returnDate} />}
          </Card>

          {/* Number of Travelers */}
          <Card style={{ marginTop: 12 }}>
            <SectionLabel text="Number of Travelers" required={true} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, }}>
              <Pressable
                onPress={() => patchDraft({ travelers: Math.max(1, draft.travelers - 1) })}
                disabled={draft.travelers <= 1}
                style={{ width: 60, height: 40, borderRadius: 20, backgroundColor: draft.travelers <= 1 ? 'rgba(255,255,255,0.05)' : 'rgba(59,130,246,0.3)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(59,130,246,0.38)' }}
              >
                <Ionicons name="remove" size={20} color="#fff" />
              </Pressable>
              <SafeText style={{ color: '#F8FAFC', fontSize: 16, fontWeight: '600' }}>{draft.travelers}</SafeText>
              <Pressable
                onPress={() => patchDraft({ travelers: Math.min(MAX_TRAVELERS, draft.travelers + 1) })}
                disabled={draft.travelers >= MAX_TRAVELERS}
                style={{ width: 60, height: 40, borderRadius: 20, backgroundColor: draft.travelers >= MAX_TRAVELERS ? 'rgba(255,255,255,0.05)' : 'rgba(59,130,246,0.5)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(59,130,246,0.38)' }}
              >
                <Ionicons name="add" size={20} color="#fff" />
              </Pressable>
              <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12, marginLeft: 8 }}>{travelerCountLabel}</SafeText>
            </View>
            {errors.travelers && <FieldError message={errors.travelers} />}
          </Card>

          {/* Trip Type */}
          <Card style={{ marginTop: 12 }}>
            <SectionLabel text="Trip Type" required={true} />
            <View className='flex-row' style={{ flexWrap: 'wrap', gap: 8 }}>
              {TRIP_TYPES.map((t) => (
                <Chip
                  key={t.key}
                  label={t.label}
                  active={draft.tripType === t.key}
                  onPress={() => setTripType(t.key)}
                />
              ))}
            </View>
            {errors.tripType && <FieldError message={errors.tripType} />}
          </Card>

          {/* Required Services */}
          <Card style={{ marginTop: 12 }}>
            <SectionLabel text="Required Services" required={true} />
            <View className='flex-row' style={{ flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              {TRIP_SERVICES.map((s) => (
                <Chip
                  key={s.key}
                  label={s.label}
                  active={draft.services.includes(s.key)}
                  onPress={() => toggleService(s.key)}
                />
              ))}
            </View>
            {draft.services.includes('other') && (
              <View style={{ marginTop: 8 }}>
                <SafeText style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11, marginBottom: 4 }}>Other service details:</SafeText>
                <TextInput
                  style={[INPUT_STYLE, { minHeight: 80, textAlignVertical: 'top' }]}
                  value={draft.otherServiceDetails}
                  onChangeText={(t) => patchDraft({ otherServiceDetails: t })}
                  placeholder="Describe other services needed"
                  placeholderTextColor="#64748b"
                  multiline
                />
              </View>
            )}
            {errors.services && <FieldError message={errors.services} />}
          </Card>

          {/* Budget */}
          <Card style={{ marginTop: 12 }}>
            <SectionLabel text="Budget" required={false} />
            <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11, marginBottom: 8 }}>Optional — leave blank to not filter by budget</SafeText>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 8 }}>
              <TextInput
                style={[INPUT_STYLE, { flex: 1 }]}
                value={budgetMinText}
                onChangeText={(t) => onBudgetChange(t, 'min')}
                keyboardType="numeric"
                placeholder="Min"
                placeholderTextColor="#64748b"
              />
              <TextInput
                style={[INPUT_STYLE, { flex: 1 }]}
                value={budgetMaxText}
                onChangeText={(t) => onBudgetChange(t, 'max')}
                keyboardType="numeric"
                placeholder="Max"
                placeholderTextColor="#64748b"
              />
            </View>
            <View className='flex-wrap' style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 6 }}>
              <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11 }}>Currency:</SafeText>
              {CURRENCIES.map((curr) => (
                <Chip
                  key={curr}
                  label={curr}
                  active={draft.currency === curr && currencyTouched}
                  onPress={() => { patchDraft({ currency: curr }); touchCurrency(); }}
                />
              ))}
            </View>
            {errors.budget && <FieldError message={errors.budget} />}
          </Card>

          {/* Additional Information */}
          <Card style={{ marginTop: 12 }}>
            <SectionLabel text="Additional Information" required={false} />
            <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11, marginBottom: 8 }}>Any preferences or special requirements?</SafeText>
            <TextInput
              style={{
                minHeight: 100, textAlignVertical: 'top', backgroundColor: 'rgba(255,255,255,0.05)',
                borderWidth: 1,
                borderColor: 'rgba(59,130,246,0.38)',
                borderRadius: 16,
                paddingHorizontal: 18,
                paddingVertical: 14,
                color: '#f8fafc',
                fontSize: 14,
                fontFamily: 'ShareTech_400Regular' as const,
              }}
              className='mb-2'
              value={draft.notes}
              onChangeText={(t) => patchDraft({ notes: t })}
              placeholder="e.g. need child seat, prefer morning pickup"
              placeholderTextColor="#64748b"
              multiline
            />
            <SafeText className='font-sharetech' style={{ color: 'rgba(226,232,240,0.5)', fontSize: 10, marginTop: 4 }}>
              {draft.notes.length}/{NOTES_MAX_LENGTH} characters
            </SafeText>
            {errors.notes && <FieldError message={errors.notes} />}
          </Card>

          {/* Submit */}
          <InteractiveActionButton
            label="Find Matching Operators"
            onPress={handleSubmit}
            effect="pulse"
            containerStyle={{ marginTop: 20 }}
            className="bg-tics-amber/30 border border-tics-amber/30 rounded-full p-6"
            textClassName="font-sharetech"
            textStyle={{ color: '#FFF', fontSize: 16 }}
          />
        </ScrollView>
      </KeyboardSafeView>
      <PersistentTabBar />
    </View>
  );
};