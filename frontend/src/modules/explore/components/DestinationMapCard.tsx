/**
 * DestinationMapCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Interactive midnight-navy mini-map preview for DestinationDetailScreen:
 *  - Renders TICS InteractiveMapView centered on destination coordinates
 *  - Shows distance from user's current GPS fix (when available)
 *  - One-tap "Directions" button opening Apple Maps (iOS) or Google Maps
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useMemo } from 'react';
import { Linking, Platform, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { InteractiveMapView, type MapMarkerItem } from '@/src/components/InteractiveMapView';
import { haptics } from '@/src/motion/haptics';

interface DestinationMapCardProps {
  name: string;
  locationLabel?: string;
  coordinates?: { lat: number; lng: number } | null;
  userLocation?: { lat: number; lng: number } | null;
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function formatDistance(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)} m away`;
  if (km < 100) return `${km.toFixed(1)} km away`;
  return `${Math.round(km).toLocaleString()} km away`;
}

export function DestinationMapCard({
  name,
  locationLabel,
  coordinates,
  userLocation,
}: DestinationMapCardProps) {
  const hasValidCoords = Boolean(
    coordinates &&
      Number.isFinite(coordinates.lat) &&
      Number.isFinite(coordinates.lng) &&
      (Math.abs(coordinates.lat) > 0.001 || Math.abs(coordinates.lng) > 0.001)
  );

  const distanceText = useMemo(() => {
    if (!hasValidCoords || !coordinates || !userLocation) return null;
    if (!Number.isFinite(userLocation.lat) || !Number.isFinite(userLocation.lng)) return null;
    return formatDistance(haversineKm(userLocation, coordinates));
  }, [hasValidCoords, coordinates, userLocation]);

  const markers = useMemo<MapMarkerItem[]>(() => {
    if (!hasValidCoords || !coordinates) return [];
    return [
      {
        id: 'destination-pin',
        latitude: coordinates.lat,
        longitude: coordinates.lng,
        title: name,
        description: locationLabel,
        variant: 'destination',
        color: '#F59E0B',
      },
    ];
  }, [hasValidCoords, coordinates, name, locationLabel]);

  if (!hasValidCoords || !coordinates) return null;

  const handleOpenDirections = () => {
    haptics.light();
    const encodedLabel = encodeURIComponent(name);
    const { lat, lng } = coordinates;
    const url =
      Platform.OS === 'ios'
        ? `https://maps.apple.com/?daddr=${lat},${lng}&q=${encodedLabel}`
        : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&destination_place_id=&query=${encodedLabel}`;
    Linking.openURL(url).catch(() => undefined);
  };

  return (
    <View className="px-1 mt-5">
      <View className="flex-row items-center justify-between mb-2.5">
        <Text className="text-base font-sharetech text-tics-text">Location & Map</Text>
        {distanceText ? (
          <View className="flex-row items-center gap-1 bg-tics-blue/15 border border-tics-blue/30 rounded-full px-2.5 py-0.5">
            <Ionicons name="navigate-outline" size={11} color="#60A5FA" />
            <Text className="text-[11px] font-sharetech text-blue-300">{distanceText}</Text>
          </View>
        ) : null}
      </View>

      <View className="rounded-3xl overflow-hidden border border-white/12 bg-[#0b0e24]">
        <View style={{ height: 185, width: '100%' }}>
          <InteractiveMapView
            markers={markers}
            initialCenter={{ latitude: coordinates.lat, longitude: coordinates.lng }}
            initialZoom={11}
            interactive={false}
            hideZoomControls
            style={{ flex: 1 }}
          />
        </View>

        <View className="p-3.5 flex-row items-center justify-between gap-3 bg-[#0a0b1e]/95 border-t border-white/10">
          <View className="flex-1">
            <Text className="text-sm font-sharetech text-tics-text" numberOfLines={1}>
              {locationLabel || name}
            </Text>
            <Text className="text-[11px] font-sharetech text-slate-400 mt-0.5">
              {coordinates.lat.toFixed(4)}°, {coordinates.lng.toFixed(4)}°
            </Text>
          </View>

          <TouchableOpacity
            onPress={handleOpenDirections}
            activeOpacity={0.85}
            className="flex-row items-center gap-1.5 bg-tics-amber/35 border border-tics-amber/40 rounded-full px-4 py-2.5"
          >
            <Ionicons name="map-outline" size={15} color="#F8FAFC" />
            <Text className="text-xs font-sharetech text-tics-text">Directions</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}
