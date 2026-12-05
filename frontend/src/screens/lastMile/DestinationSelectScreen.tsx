/**
 * DestinationSelectScreen.tsx
 * Choose destination via 3-tier cascading place search
 * (Google Places → Geoapify → Photon / Nominatim / Device Geocoder) or manual entry.
 * Searches globally (with optional proximity bias toward the trip arrival airport).
 */
import { useState, useRef } from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { showAppAlert } from '@/src/components/AlertModal';
import { KeyboardSafeView } from '@/src/components/ui/KeyboardSafeView';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ScreenBackground from '@/src/components/ScreenBackground';
import { saveDestinationAndStartRide } from '@/src/services/RideStatusService';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useTripStore } from '@/src/store/tripStore';
import { createRideRequest } from '@/src/services/RideRequestService';
import { SafeText } from '@/src/components/responsive/SafeText';
import { SearchField } from '@/src/components/SearchField';
import {
  searchPlaceSuggestions,
  resolvePlaceSuggestion,
  geocodeAddress,
  type PlaceSuggestion,
  type BiasCoordinates,
} from '@/src/services/PlaceAutocompleteService';

export default function DestinationSelectScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { assignmentId, tripId, operatorId, operatorName } = useLocalSearchParams<{ 
    assignmentId: string; 
    tripId?: string;
    operatorId?: string;
    operatorName?: string;
  }>();
  const uid = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const trip = useTripStore((s) => (tripId ? s.trips.find((t) => t.id === tripId) ?? null : null));
  const tripPickupLabel = trip?.destinationAirport?.airportName
    ? `${trip.destinationAirport.airportCode} — ${trip.destinationAirport.airportName}`
    : trip?.to
      ? `${trip.to} Airport Arrival`
      : 'Airport arrival';
  const savedHotelName: string | null =
    (trip as any)?.hotels?.[0]?.name || (trip as any)?.hotelName || null;
  const biasCoords: BiasCoordinates | undefined =
    typeof trip?.destinationAirport?.latitude === 'number' &&
    typeof trip?.destinationAirport?.longitude === 'number'
      ? {
          latitude: trip.destinationAirport.latitude,
          longitude: trip.destinationAirport.longitude,
        }
      : undefined;

  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [manualAddr, setManualAddr] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchSeqRef = useRef(0);

  const fetchSuggestions = async (input: string) => {
    const trimmed = input.trim();
    if (!trimmed || trimmed.length < 2) {
      setSuggestions([]);
      setSearching(false);
      return;
    }

    const seq = ++searchSeqRef.current;
    setSearching(true);
    setError(null);
    try {
      const result = await searchPlaceSuggestions(trimmed, biasCoords);
      if (seq !== searchSeqRef.current) return;
      setSuggestions(result.suggestions);
      setError(result.error);
    } catch {
      if (seq !== searchSeqRef.current) return;
      setSuggestions([]);
      setError('Network error. Check your connection and try again.');
    } finally {
      if (seq === searchSeqRef.current) {
        setSearching(false);
      }
    }
  };

  const handleQueryChange = (text: string) => {
    setQuery(text);
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (text.length < 2) {
      searchSeqRef.current++;
      setSuggestions([]);
      setError(null);
      setSearching(false);
      return;
    }
    debounceRef.current = setTimeout(() => fetchSuggestions(text), 400);
  };

  const commitDestination = async (name: string, latitude: number, longitude: number) => {
    if (assignmentId) {
      await saveDestinationAndStartRide(assignmentId, {
        name,
        latitude,
        longitude,
      });
      router.replace({
        pathname: '/last-mile/tracking' as any,
        params: { assignmentId, tripId: tripId || '', step: 'tracking' },
      } as any);
    } else if (uid && operatorId && tripId) {
      setError(null);
      await createRideRequest(
        uid,
        operatorId,
        tripId,
        tripPickupLabel,
        trip?.destinationAirport?.latitude,
        trip?.destinationAirport?.longitude,
        name,
        latitude,
        longitude,
        '',
        user?.name || user?.email || undefined,
      );
      router.replace({
        pathname: `/last-mile/${tripId}` as any,
      } as any);
    } else {
      router.back();
    }
  };

  const resolvePlace = async (suggestion: PlaceSuggestion) => {
    setLoading(true);
    setError(null);
    try {
      const resolved = await resolvePlaceSuggestion(suggestion, biasCoords);
      if (!resolved) {
        throw new Error('Could not find location coordinates');
      }
      await commitDestination(resolved.name, resolved.latitude, resolved.longitude);
    } catch (e: any) {
      showAppAlert('Error', e?.message || 'Failed to save destination. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleManualSubmit = async () => {
    if (!manualAddr.trim()) return;
    if (!assignmentId && !(uid && operatorId && tripId)) return;
    setLoading(true);
    setError(null);
    try {
      const resolved = await geocodeAddress(manualAddr, biasCoords);
      if (!resolved) {
        throw new Error('Could not find that address. Please be more specific.');
      }
      await commitDestination(resolved.name, resolved.latitude, resolved.longitude);
    } catch (e: any) {
      showAppAlert('Geocoding Error', e?.message || 'Could not find that address.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenBackground variant="slate">
      <KeyboardSafeView
        className='flex-1 p-1'
      >
        {/* Header */}
        <View className='bg-tics-amber/35 border border-tics-amber/20 p-2 rounded-full' style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 }}>
          <Pressable
            onPress={() => router.back()}
            style={{ width: 46, height: 46 }}
            className="items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/20"
          >
            <Ionicons name="chevron-back" size={20} color="rgba(248,250,252,0.9)" />
          </Pressable>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 18 }}>
            Choose Destination
          </SafeText>
        </View>

        <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
          {savedHotelName && (
            <Pressable
              onPress={() => {
                setQuery(savedHotelName);
                setManualAddr(savedHotelName);
                fetchSuggestions(savedHotelName);
              }}
              className="mb-3 flex-row items-center gap-3 rounded-full border border-tics-amber/30 bg-tics-amber/25 px-4 py-3.5 active:opacity-80"
            >
              <View className="h-9 w-9 items-center justify-center rounded-full bg-tics-amber/35">
                <Ionicons name="bed-outline" size={18} color="#F8FAFC" />
              </View>
              <View className="flex-1">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-blue-200">
                  LINKED TRIP ACCOMMODATION · TAP TO USE
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-tics-text">
                  {savedHotelName}
                </SafeText>
              </View>
              <Ionicons name="chevron-forward" size={16} color="#F8FAFC" />
            </Pressable>
          )}
          {/* Search input */}
          <SearchField
            value={query}
            onChangeText={handleQueryChange}
            onSubmit={() => {
              if (query.trim().length >= 2) fetchSuggestions(query.trim());
            }}
            loading={searching}
            placeholder="Search for a place or address..."
            autoFocus
          />

          {/* Error message */}
          {error && suggestions.length === 0 && !searching && (
            <View
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 12,
                backgroundColor: 'rgba(245,158,11,0.1)',
                borderWidth: 1,
                borderColor: 'rgba(245,158,11,0.2)',
              }}
            >
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F59E0B', fontSize: 12, textAlign: 'center' }}>
                {error}
              </SafeText>
            </View>
          )}

          {/* Suggestions list */}
          {suggestions.length > 0 && (
            <View
              style={{
                marginTop: 8,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: 'rgba(255,255,255,0.08)',
                backgroundColor: 'rgba(255,255,255,0.04)',
                overflow: 'hidden',
              }}
            >
              {suggestions.map((s) => (
                <Pressable
                  key={s.place_id}
                  onPress={() => resolvePlace(s)}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 14,
                    borderBottomWidth: 1,
                    borderBottomColor: 'rgba(255,255,255,0.05)',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <Ionicons name="location-outline" size={18} color="#8B5CF6" />
                  <View style={{ flex: 1 }}>
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 14 }}>
                      {s.structured_formatting.main_text}
                    </SafeText>
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, marginTop: 2 }}>
                      {s.structured_formatting.secondary_text}
                    </SafeText>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.2)" />
                </Pressable>
              ))}
            </View>
          )}

          {/* Manual entry toggle */}
          <Pressable
            onPress={() => setShowManual(!showManual)}
            style={{ marginTop: 16, alignItems: 'center', padding: 12 }}
          >
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#8B5CF6', fontSize: 13 }}>
              {showManual ? 'Hide manual entry' : 'Enter address manually'}
            </SafeText>
          </Pressable>

          {/* Manual address input */}
          {showManual && (
            <View style={{ marginTop: 12 }}>
              <TextInput
                value={manualAddr}
                onChangeText={setManualAddr}
                placeholder="Type full address..."
                placeholderTextColor="#64748b"
                multiline
                style={{
                  fontFamily: 'ShareTech_400Regular',
                  color: '#f8fafc',
                  fontSize: 14,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.1)',
                  backgroundColor: 'rgba(255,255,255,0.06)',
                  padding: 14,
                  minHeight: 80,
                  textAlignVertical: 'top',
                }}
              />
              <Pressable
                onPress={handleManualSubmit}
                disabled={loading || !manualAddr.trim()}
                style={{
                  marginTop: 12,
                  backgroundColor: manualAddr.trim() ? '#8B5CF6' : 'rgba(139,92,246,0.3)',
                  alignItems: 'center',
                  opacity: loading ? 0.6 : 1,
                }}
                className='p-6 rounded-full'
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fff', fontSize: 14 }}>
                    Set Destination
                  </SafeText>
                )}
              </Pressable>
            </View>
          )}

          {/* Loading overlay when resolving place */}
          {loading && (
            <View
              style={{
                marginTop: 20,
                alignItems: 'center',
                gap: 8,
              }}
            >
              <ActivityIndicator size="small" color="#8B5CF6" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12 }}>
                Saving destination...
              </SafeText>
            </View>
          )}
        </ScrollView>
      </KeyboardSafeView>
    </ScreenBackground>
  );
}
