import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Linking, View } from 'react-native';

import { InteractiveMapView, type MapMarkerItem } from '@/src/components/InteractiveMapView';
import { HeaderIconButton, ScreenHeader, StateView } from '@/src/components/ui/TicsPrimitives';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useMobilityStore } from '@/src/store/mobilityStore';
import { useTripStore } from '@/src/store/tripStore';
import {
  parseSafeLatLng,
  resolveLocationCoords,
  safeDecodePolyline,
  safeGenerateArc,
} from '@/src/utils/mapGeometry';

/* ─── Screen ──────────────────────────────────────────── */

export default function MapScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const resolvedTripId = Array.isArray(id) ? id[0] : id;

  // Ground transport polyline from mobility store
  const mobility = useMobilityStore((s) =>
    resolvedTripId ? s.byTripId[String(resolvedTripId)] ?? null : null,
  );
  const polyline = mobility?.bestRoute?.polyline ?? null;
  const mobilityPoints = useMemo(() => safeDecodePolyline(polyline), [polyline]);
  const mobilityOrigin = useMemo(
    () => parseSafeLatLng(mobility?.origin?.lat, mobility?.origin?.lng),
    [mobility?.origin?.lat, mobility?.origin?.lng],
  );
  const mobilityDest = useMemo(
    () => parseSafeLatLng(mobility?.destination?.lat, mobility?.destination?.lng),
    [mobility?.destination?.lat, mobility?.destination?.lng],
  );

  // Fallback: trip departure/destination coordinates (structured airports first)
  const trip = useTripStore((s) => {
    if (!resolvedTripId) return s.trips[0] ?? null;
    return s.trips.find((t) => String(t.id) === String(resolvedTripId)) ?? null;
  });

  const fromCoords = useMemo(
    () => resolveLocationCoords(trip?.from, trip?.departureAirport),
    [trip?.from, trip?.departureAirport],
  );
  const toCoords = useMemo(
    () => resolveLocationCoords(trip?.to, trip?.destinationAirport),
    [trip?.to, trip?.destinationAirport],
  );

  // Great-circle arc for flight path (NaN-safe for identical or antipodal points)
  const flightArc = useMemo(() => {
    if (!fromCoords || !toCoords) return [];
    return safeGenerateArc(fromCoords, toCoords);
  }, [fromCoords, toCoords]);

  const hasGroundRoute = mobilityPoints.length > 1 || (!!mobilityOrigin && !!mobilityDest);
  const hasFlightRoute = flightArc.length > 0 || !!fromCoords || !!toCoords;
  const hasAnyRoute = hasGroundRoute || hasFlightRoute;

  const allPoints = useMemo(() => {
    if (mobilityPoints.length > 1) return mobilityPoints;
    if (mobilityOrigin && mobilityDest) return [mobilityOrigin, mobilityDest];
    return flightArc.length > 1 ? flightArc : [];
  }, [flightArc, mobilityDest, mobilityOrigin, mobilityPoints]);

  const markers = useMemo<MapMarkerItem[]>(() => {
    const list: MapMarkerItem[] = [];
    if (hasGroundRoute) {
      if (mobilityOrigin) {
        list.push({
          id: 'ground-origin',
          latitude: mobilityOrigin.latitude,
          longitude: mobilityOrigin.longitude,
          title: mobility?.origin?.label || 'Pickup',
          description: 'Ground route origin',
          color: '#3B82F6',
        });
      }
      if (mobilityDest) {
        list.push({
          id: 'ground-dest',
          latitude: mobilityDest.latitude,
          longitude: mobilityDest.longitude,
          title: mobility?.destination?.label || trip?.to || 'Destination',
          description: 'Ground route destination',
          color: '#22C55E',
        });
      }
      return list;
    }

    if (fromCoords) {
      list.push({
        id: 'flight-from',
        latitude: fromCoords.latitude,
        longitude: fromCoords.longitude,
        title: trip?.from || 'Departure',
        description: trip?.departureAirport?.airportName || 'Departure',
        color: '#3B82F6',
      });
    }
    if (toCoords) {
      list.push({
        id: 'flight-to',
        latitude: toCoords.latitude,
        longitude: toCoords.longitude,
        title: trip?.to || 'Destination',
        description: trip?.destinationAirport?.airportName || 'Arrival',
        color: '#22C55E',
      });
    }
    return list;
  }, [
    fromCoords,
    hasGroundRoute,
    mobility?.destination?.label,
    mobility?.origin?.label,
    mobilityDest,
    mobilityOrigin,
    toCoords,
    trip?.departureAirport?.airportName,
    trip?.destinationAirport?.airportName,
    trip?.from,
    trip?.to,
  ]);

  const initialCenter = useMemo(() => {
    if (markers[0]) return { latitude: markers[0].latitude, longitude: markers[0].longitude };
    if (allPoints[0]) return allPoints[0];
    return { latitude: 0.3476, longitude: 32.5825 };
  }, [allPoints, markers]);

  const handleOpenExternalMaps = () => {
    const start = markers[0] ?? allPoints[0];
    const end = markers[markers.length - 1] ?? allPoints[allPoints.length - 1];
    if (!start && !end) return;
    const url =
      start && end && (start.latitude !== end.latitude || start.longitude !== end.longitude)
        ? `https://www.google.com/maps/dir/?api=1&origin=${start.latitude},${start.longitude}&destination=${end.latitude},${end.longitude}`
        : `https://www.google.com/maps/search/?api=1&query=${(end ?? start)!.latitude},${(end ?? start)!.longitude}`;
    Linking.openURL(url).catch(() => {});
  };

  return (
    <View className="flex-1 bg-[#0a0b1e]">
      <ScreenHeader
        title="Route Map"
        subtitle={trip ? `${trip.from || 'Origin'} → ${trip.to || 'Destination'}` : 'Trip route'}
        onBack={() => router.back()}
        rightActions={
          hasAnyRoute ? (
            <HeaderIconButton
              icon="open-outline"
              onPress={handleOpenExternalMaps}
              accessibilityLabel="Open route in Google Maps"
            />
          ) : undefined
        }
      />

      {hasAnyRoute ? (
        <View className="mx-3 mt-1 flex-1 overflow-hidden rounded-3xl border border-white/10">
          <InteractiveMapView
            markers={markers}
            polyline={allPoints}
            polylineColor={hasGroundRoute ? '#60A5FA' : '#3B82F6'}
            polylineDashed={!hasGroundRoute}
            initialCenter={initialCenter}
            initialZoom={hasGroundRoute ? 12 : 5}
          />
        </View>
      ) : (
        <View className="flex-1 justify-center">
          <StateView
            icon="navigate-outline"
            title="No route coordinates yet"
            message={
              trip
                ? `Route from ${trip.from || 'origin'} to ${trip.to || 'destination'} will appear here once airport or destination coordinates are available.`
                : 'This view shows the flight path or ground transport route for your trip.'
            }
            actionLabel="Go Back"
            onAction={() => router.back()}
          />
        </View>
      )}

      {/* Route info bar */}
      {hasAnyRoute && trip && (
        <View className="mx-3 mt-3 mb-4 flex-row items-center gap-3 bg-tics-amber/30 border border-tics-amber/20 rounded-full px-4 py-3.5">
          <Ionicons name={hasGroundRoute ? 'car-outline' : 'airplane-outline'} size={18} color="#60A5FA" />
          <View className="flex-1">
            <SafeText className="text-tics-text text-[12px] font-sharetech" numberOfLines={1}>
              {trip.from || 'Origin'} → {trip.to || 'Destination'}
            </SafeText>
            <SafeText className="text-tics-muted text-[10px] font-sharetech" numberOfLines={1}>
              {hasGroundRoute ? 'Ground transport route' : 'Flight path (great circle)'}
              {trip.flightNumber ? ` · ${trip.flightNumber}` : ''}
            </SafeText>
          </View>
        </View>
      )}
    </View>
  );
}
