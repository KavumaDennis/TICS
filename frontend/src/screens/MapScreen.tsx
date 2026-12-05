import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  InteractiveMapView,
  type MapCameraFocus,
  type MapMarkerItem,
  type MapRouteItem,
} from '@/src/components/InteractiveMapView';
import { SafeText } from '@/src/components/responsive/SafeText';
import { haptics } from '@/src/motion/haptics';
import {
  fetchMultiStopDirections,
  formatDeltaBadge,
  formatDistance,
  formatDuration,
  haversineDistance,
  type RouteOption,
} from '@/src/services/DirectionsService';
import {
  resolvePlaceSuggestion,
  searchPlaceSuggestions,
  type PlaceSuggestion,
} from '@/src/services/PlaceAutocompleteService';
import { useMobilityStore } from '@/src/store/mobilityStore';
import { useTripStore } from '@/src/store/tripStore';
import {
  parseSafeLatLng,
  resolveLocationCoords,
  safeDecodePolyline,
  safeGenerateArc,
  type LatLng,
} from '@/src/utils/mapGeometry';

/* ─── Types ─────────────────────────────────────────────────────────────────── */

interface MapWaypoint {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
}

interface RouteBannerState {
  title: string;
  subtitle: string;
  visible: boolean;
}

const DEFAULT_ORIGIN: MapWaypoint = {
  id: 'origin',
  label: 'Current Area',
  latitude: 0.3476,
  longitude: 32.5825,
};

/* ─── Screen ────────────────────────────────────────────────────────────────── */

export default function MapScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const resolvedTripId = Array.isArray(id) ? id[0] : id;

  // Seed from existing trip / mobility store if available
  const mobility = useMobilityStore((s) =>
    resolvedTripId ? s.byTripId[String(resolvedTripId)] ?? null : null,
  );
  const trip = useTripStore((s) => {
    if (!resolvedTripId) return s.trips[0] ?? null;
    return s.trips.find((t) => String(t.id) === String(resolvedTripId)) ?? null;
  });

  const mobilityOrigin = useMemo(
    () => parseSafeLatLng(mobility?.origin?.lat, mobility?.origin?.lng),
    [mobility?.origin?.lat, mobility?.origin?.lng],
  );
  const mobilityDest = useMemo(
    () => parseSafeLatLng(mobility?.destination?.lat, mobility?.destination?.lng),
    [mobility?.destination?.lat, mobility?.destination?.lng],
  );
  const mobilityPoints = useMemo(
    () => safeDecodePolyline(mobility?.bestRoute?.polyline ?? null),
    [mobility?.bestRoute?.polyline],
  );
  const fromCoords = useMemo(
    () => resolveLocationCoords(trip?.from, trip?.departureAirport),
    [trip?.from, trip?.departureAirport],
  );
  const toCoords = useMemo(
    () => resolveLocationCoords(trip?.to, trip?.destinationAirport),
    [trip?.to, trip?.destinationAirport],
  );

  // Determine whether initial trip is a long-haul flight (> 500 km) or ground route
  const isInitialFlight = useMemo(() => {
    if (mobilityOrigin && mobilityDest) return false;
    if (!fromCoords || !toCoords) return false;
    return haversineDistance(fromCoords.latitude, fromCoords.longitude, toCoords.latitude, toCoords.longitude) > 500_000;
  }, [fromCoords, mobilityDest, mobilityOrigin, toCoords]);

  const initialWaypoints = useMemo<MapWaypoint[]>(() => {
    if (mobilityOrigin && mobilityDest) {
      return [
        {
          id: 'origin',
          label: mobility?.origin?.label || 'Origin',
          latitude: mobilityOrigin.latitude,
          longitude: mobilityOrigin.longitude,
        },
        {
          id: 'stop-1',
          label: mobility?.destination?.label || trip?.to || 'Destination',
          latitude: mobilityDest.latitude,
          longitude: mobilityDest.longitude,
        },
      ];
    }
    if (fromCoords && toCoords) {
      return [
        {
          id: 'origin',
          label: trip?.from || 'Origin',
          latitude: fromCoords.latitude,
          longitude: fromCoords.longitude,
        },
        {
          id: 'stop-1',
          label: trip?.to || 'Destination',
          latitude: toCoords.latitude,
          longitude: toCoords.longitude,
        },
      ];
    }
    if (fromCoords) {
      return [{ id: 'origin', label: trip?.from || 'Origin', ...fromCoords }];
    }
    if (toCoords) {
      return [{ id: 'origin', label: trip?.to || 'Start', ...toCoords }];
    }
    return [DEFAULT_ORIGIN];
  }, [fromCoords, mobility?.destination?.label, mobility?.origin?.label, mobilityDest, mobilityOrigin, toCoords, trip?.from, trip?.to]);

  /* ── Interactive State ─────────────────────────────────────────────────── */

  const [waypoints, setWaypoints] = useState<MapWaypoint[]>(initialWaypoints);
  const [userEdited, setUserEdited] = useState(false);
  const [routeOptions, setRouteOptions] = useState<RouteOption[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [avoidHighways, setAvoidHighways] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const [cameraFocus, setCameraFocus] = useState<MapCameraFocus | null>(null);
  const [userGps, setUserGps] = useState<{ latitude: number; longitude: number; heading?: number } | null>(null);

  // Floating "Route updated" banner (Image 1 inspired)
  const [banner, setBanner] = useState<RouteBannerState>({
    title: 'Route updated',
    subtitle: 'Tap anywhere on the map to add a stop',
    visible: false,
  });
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Place search overlay state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceSuggestion[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);

  const stopCounterRef = useRef(2);
  const requestSeqRef = useRef(0);

  const showRouteBanner = useCallback((title: string, subtitle: string) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    setBanner({ title, subtitle, visible: true });
    bannerTimerRef.current = setTimeout(() => {
      setBanner((prev) => ({ ...prev, visible: false }));
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    };
  }, []);

  // Optionally acquire live GPS position without blocking the map
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted') return;
        const pos = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 });
        if (active && pos?.coords) {
          setUserGps({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            heading: pos.coords.heading ?? 0,
          });
        }
      } catch {
        // Non-fatal
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  /* ── Route & Distance Recalculation ────────────────────────────────────── */

  useEffect(() => {
    // If initial trip is a long-haul flight and user hasn't modified stops yet, render great-circle arc
    if (isInitialFlight && !userEdited && waypoints.length === 2) {
      const arc = safeGenerateArc(waypoints[0], waypoints[1]);
      const dist = haversineDistance(
        waypoints[0].latitude,
        waypoints[0].longitude,
        waypoints[1].latitude,
        waypoints[1].longitude,
      );
      const flightRoute: RouteOption = {
        id: 'flight-arc',
        summary: trip?.flightNumber ? `Flight ${trip.flightNumber}` : 'Great-circle corridor',
        polylinePoints: arc,
        distanceMeters: dist,
        durationSeconds: Math.round(dist / 230), // ~830 km/h cruise
        deltaSeconds: 0,
        legs: [{ distanceMeters: dist, durationSeconds: Math.round(dist / 230), startAddress: '', endAddress: '' }],
        nextManeuver: {
          instruction: 'Tap anywhere on the map to plan a custom multi-stop route',
          distanceMeters: dist,
        },
        source: 'direct',
      };
      setRouteOptions([flightRoute]);
      setSelectedRouteId(flightRoute.id);
      return;
    }

    if (waypoints.length < 2) {
      setRouteOptions([]);
      setSelectedRouteId(null);
      return;
    }

    // If mobility store already gave us a polyline and user hasn't edited yet, seed immediately while live alternatives load
    if (!userEdited && mobilityPoints.length > 1 && routeOptions.length === 0) {
      const approxDist = haversineDistance(
        waypoints[0].latitude,
        waypoints[0].longitude,
        waypoints[1].latitude,
        waypoints[1].longitude,
      );
      const seeded: RouteOption = {
        id: 'seeded-mobility',
        summary: 'Active ground route',
        polylinePoints: mobilityPoints,
        distanceMeters: approxDist,
        durationSeconds: Math.round(approxDist / 11.1),
        deltaSeconds: 0,
        legs: [{ distanceMeters: approxDist, durationSeconds: Math.round(approxDist / 11.1), startAddress: '', endAddress: '' }],
        nextManeuver: null,
        source: 'direct',
      };
      setRouteOptions([seeded]);
      setSelectedRouteId(seeded.id);
    }

    const seq = ++requestSeqRef.current;
    setCalculating(true);

    fetchMultiStopDirections(
      waypoints.map((w) => ({ latitude: w.latitude, longitude: w.longitude })),
      { alternatives: true, avoidHighways },
    )
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        setRouteOptions(res.routes);
        const primary = res.routes[0];
        setSelectedRouteId(primary?.id ?? null);
        if (userEdited && primary) {
          const maneuverText =
            primary.nextManeuver?.instruction ||
            `${formatDistance(primary.distanceMeters)} · ${formatDuration(primary.durationSeconds)}`;
          showRouteBanner('Route updated', maneuverText);
        }
      })
      .finally(() => {
        if (seq === requestSeqRef.current) setCalculating(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waypoints, avoidHighways, isInitialFlight, userEdited]);

  /* ── Debounced Place Search ────────────────────────────────────────────── */

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      const bias = waypoints[waypoints.length - 1] ?? userGps ?? DEFAULT_ORIGIN;
      const res = await searchPlaceSuggestions(trimmed, {
        latitude: bias.latitude,
        longitude: bias.longitude,
      });
      if (!cancelled) {
        setSearchResults(res.suggestions);
        setSearching(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, userGps, waypoints]);

  /* ── User Map Interactions ─────────────────────────────────────────────── */

  const handleMapPress = useCallback(
    (coord: LatLng) => {
      haptics.selection();
      setUserEdited(true);
      const nextNum = stopCounterRef.current++;
      const newStop: MapWaypoint = {
        id: `stop-${Date.now()}-${nextNum}`,
        label: `Stop ${waypoints.length}`,
        latitude: coord.latitude,
        longitude: coord.longitude,
      };
      setWaypoints((prev) => {
        // If we were on a long-haul flight and user taps the map, start a fresh interactive route from their last/first point or GPS
        if (isInitialFlight && !userEdited && userGps) {
          return [
            { id: 'origin', label: 'My Location', latitude: userGps.latitude, longitude: userGps.longitude },
            { ...newStop, label: 'Stop 1' },
          ];
        }
        return [...prev, { ...newStop, label: `Stop ${prev.length}` }];
      });
      Keyboard.dismiss();
      setSearchFocused(false);
    },
    [isInitialFlight, userEdited, userGps, waypoints.length],
  );

  const handleMarkerDragEnd = useCallback((markerId: string, coord: LatLng) => {
    haptics.selection();
    setUserEdited(true);
    setWaypoints((prev) =>
      prev.map((wp) =>
        wp.id === markerId
          ? { ...wp, latitude: coord.latitude, longitude: coord.longitude }
          : wp,
      ),
    );
  }, []);

  const handleRoutePress = useCallback(
    (routeId: string) => {
      const target = routeOptions.find((r) => r.id === routeId);
      if (!target) return;
      haptics.selection();
      setSelectedRouteId(routeId);
      const detail =
        target.nextManeuver?.instruction ||
        `${formatDistance(target.distanceMeters)} · ${formatDuration(target.durationSeconds)}`;
      showRouteBanner('Route updated', detail);
    },
    [routeOptions, showRouteBanner],
  );

  const handleSelectSuggestion = useCallback(
    async (suggestion: PlaceSuggestion) => {
      Keyboard.dismiss();
      setSearchFocused(false);
      setSearchQuery('');
      setSearchResults([]);

      const bias = waypoints[waypoints.length - 1] ?? userGps ?? DEFAULT_ORIGIN;
      const resolved = await resolvePlaceSuggestion(suggestion, {
        latitude: bias.latitude,
        longitude: bias.longitude,
      });
      if (!resolved) return;

      haptics.selection();
      setUserEdited(true);
      const shortName = suggestion.structured_formatting.main_text || resolved.name.split(',')[0] || 'Stop';
      const newWp: MapWaypoint = {
        id: `stop-${Date.now()}`,
        label: shortName,
        latitude: resolved.latitude,
        longitude: resolved.longitude,
      };
      setWaypoints((prev) => [...prev, newWp]);
      setCameraFocus({
        latitude: resolved.latitude,
        longitude: resolved.longitude,
        zoom: 13,
        nonce: Date.now(),
      });
    },
    [userGps, waypoints],
  );

  const handleRemoveStop = useCallback(
    (stopId: string) => {
      haptics.selection();
      setUserEdited(true);
      setWaypoints((prev) => {
        if (prev.length <= 1) return prev;
        return prev.filter((w) => w.id !== stopId);
      });
    },
    [],
  );

  const handleClearStops = useCallback(() => {
    haptics.selection();
    setUserEdited(true);
    setWaypoints((prev) => (prev.length > 0 ? [prev[0]] : [DEFAULT_ORIGIN]));
    setRouteOptions([]);
    setSelectedRouteId(null);
    showRouteBanner('Stops cleared', 'Tap anywhere on the map to set a new destination');
  }, [showRouteBanner]);

  const handleToggleRoadChange = useCallback(() => {
    haptics.selection();
    // If an alternate route is already loaded, cycle to it immediately!
    if (routeOptions.length > 1) {
      const idx = routeOptions.findIndex((r) => r.id === selectedRouteId);
      const next = routeOptions[(idx + 1) % routeOptions.length];
      if (next) {
        setSelectedRouteId(next.id);
        const detail =
          next.nextManeuver?.instruction ||
          `Switched via ${next.summary} (${formatDistance(next.distanceMeters)})`;
        showRouteBanner('Route updated', detail);
        return;
      }
    }
    // Otherwise toggle highway avoidance to force a fresh road path
    setUserEdited(true);
    setAvoidHighways((prev) => {
      const nextVal = !prev;
      showRouteBanner(
        'Route updated',
        nextVal ? 'Avoiding highways · recalculating distance' : 'Fastest roads restored · recalculating',
      );
      return nextVal;
    });
  }, [routeOptions, selectedRouteId, showRouteBanner]);

  const handleLocateMe = useCallback(async () => {
    haptics.selection();
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return;
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const coord = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        heading: pos.coords.heading ?? 0,
      };
      setUserGps(coord);
      setUserEdited(true);
      setWaypoints((prev) => {
        const originWp: MapWaypoint = {
          id: 'origin',
          label: 'My Location',
          latitude: coord.latitude,
          longitude: coord.longitude,
        };
        if (prev.length <= 1) return [originWp];
        return [originWp, ...prev.slice(1)];
      });
      setCameraFocus({
        latitude: coord.latitude,
        longitude: coord.longitude,
        zoom: 14,
        nonce: Date.now(),
      });
    } catch {
      // Non-fatal
    }
  }, []);

  const handleFitRoute = useCallback(() => {
    haptics.selection();
    setCameraFocus({ fitAll: true, nonce: Date.now() });
  }, []);

  /* ── Derived Map Overlays ──────────────────────────────────────────────── */

  const activeRoute = useMemo(
    () => routeOptions.find((r) => r.id === selectedRouteId) ?? routeOptions[0] ?? null,
    [routeOptions, selectedRouteId],
  );

  const mapRoutes = useMemo<MapRouteItem[]>(() => {
    const dashedFlight = isInitialFlight && !userEdited;
    return routeOptions.map((rt) => {
      const isPrimary = rt.id === (activeRoute?.id ?? routeOptions[0]?.id);
      let label: string | undefined;
      if (!isPrimary) {
        const diffFromActive = activeRoute ? rt.durationSeconds - activeRoute.durationSeconds : rt.deltaSeconds;
        if (diffFromActive >= 45) {
          label = formatDeltaBadge(diffFromActive);
        } else if (diffFromActive <= -45) {
          label = `${Math.max(1, Math.round(Math.abs(diffFromActive) / 60))} MIN FASTER`;
        } else {
          label = formatDistance(rt.distanceMeters).toUpperCase();
        }
      }
      return {
        id: rt.id,
        points: rt.polylinePoints,
        isPrimary,
        color: isPrimary ? '#38BDF8' : '#F97316',
        dashed: dashedFlight,
        label,
      };
    });
  }, [activeRoute, isInitialFlight, routeOptions, userEdited]);

  const mapMarkers = useMemo<MapMarkerItem[]>(() => {
    return waypoints.map((wp, idx) => {
      const isOrigin = idx === 0;
      const isLast = idx === waypoints.length - 1 && waypoints.length > 1;
      const legDist = idx > 0 ? activeRoute?.legs[idx - 1]?.distanceMeters : undefined;
      return {
        id: wp.id,
        latitude: wp.latitude,
        longitude: wp.longitude,
        title: wp.label,
        description: isOrigin
          ? 'Start point (drag to move)'
          : legDist
            ? `Leg ${idx}: ${formatDistance(legDist)} (drag to move)`
            : `Stop ${idx} (drag to move)`,
        variant: isOrigin ? 'navigation' : 'stop',
        badge: isOrigin ? undefined : String(idx),
        heading: isOrigin ? userGps?.heading ?? 0 : 0,
        color: isOrigin ? '#3B82F6' : isLast ? '#22C55E' : '#0EA5E9',
        draggable: true,
      };
    });
  }, [activeRoute?.legs, userGps?.heading, waypoints]);

  const handleOpenExternalMaps = useCallback(() => {
    if (!waypoints.length) return;
    const origin = waypoints[0];
    const dest = waypoints[waypoints.length - 1];
    const mid = waypoints.slice(1, -1);
    const wpParam = mid.length
      ? `&waypoints=${encodeURIComponent(mid.map((w) => `${w.latitude},${w.longitude}`).join('|'))}`
      : '';
    const url =
      waypoints.length > 1
        ? `https://www.google.com/maps/dir/?api=1&origin=${origin.latitude},${origin.longitude}&destination=${dest.latitude},${dest.longitude}${wpParam}`
        : `https://www.google.com/maps/search/?api=1&query=${origin.latitude},${origin.longitude}`;
    Linking.openURL(url).catch(() => {});
  }, [waypoints]);

  const initialCenter = useMemo<LatLng>(() => {
    if (waypoints[0]) return { latitude: waypoints[0].latitude, longitude: waypoints[0].longitude };
    return { latitude: DEFAULT_ORIGIN.latitude, longitude: DEFAULT_ORIGIN.longitude };
  }, [waypoints]);

  const totalDistanceText = activeRoute ? formatDistance(activeRoute.distanceMeters) : '0 m';
  const totalDurationText = activeRoute ? formatDuration(activeRoute.durationSeconds) : '—';
  const stopCount = Math.max(0, waypoints.length - 1);

  return (
    <View style={styles.root}>
      {/* Full-Bleed Glowing Interactive Map */}
      <InteractiveMapView
        markers={mapMarkers}
        routes={mapRoutes}
        initialCenter={initialCenter}
        initialZoom={isInitialFlight && !userEdited ? 5 : 13}
        interactive
        draggableMarkers
        hideZoomControls
        cameraFocus={cameraFocus}
        onMapPress={handleMapPress}
        onMarkerDragEnd={handleMarkerDragEnd}
        onRoutePress={handleRoutePress}
        style={StyleSheet.absoluteFill}
      />

      {/* Top Floating Glass Bar: Back + Multi-Stop Search */}
      <View style={[styles.topOverlay, { paddingTop: Math.max(insets.top + 8, 16) }]}>
        <View style={styles.searchRow}>
          <Pressable
            onPress={() => router.back()}
            style={styles.glassIconBtn}
            accessibilityLabel="Go back"
          >
            <Ionicons name="chevron-back" size={20} color="#E0F2FE" />
          </Pressable>

          <View style={styles.searchInputWrap}>
            <Ionicons name="search" size={16} color="#60A5FA" />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              onFocus={() => setSearchFocused(true)}
              placeholder="Add stop or destination..."
              placeholderTextColor="rgba(147, 197, 253, 0.55)"
              style={styles.searchInput}
              returnKeyType="search"
            />
            {searching ? (
              <ActivityIndicator size="small" color="#38BDF8" />
            ) : searchQuery.length > 0 ? (
              <Pressable onPress={() => { setSearchQuery(''); setSearchResults([]); }}>
                <Ionicons name="close-circle" size={17} color="#7FA8D6" />
              </Pressable>
            ) : null}
          </View>

          <Pressable
            onPress={handleOpenExternalMaps}
            style={styles.glassIconBtn}
            accessibilityLabel="Open in Google Maps"
          >
            <Ionicons name="open-outline" size={18} color="#93C5FD" />
          </Pressable>
        </View>

        {/* Search Suggestions Dropdown */}
        {searchFocused && searchResults.length > 0 && (
          <View style={styles.suggestionsBox}>
            {searchResults.slice(0, 5).map((item) => (
              <Pressable
                key={item.place_id}
                onPress={() => handleSelectSuggestion(item)}
                style={styles.suggestionRow}
              >
                <View style={styles.suggestionIcon}>
                  <Ionicons name="add" size={15} color="#38BDF8" />
                </View>
                <View style={{ flex: 1 }}>
                  <SafeText className="text-sky-50 text-[13px] font-sharetech" numberOfLines={1}>
                    {item.structured_formatting.main_text}
                  </SafeText>
                  {!!item.structured_formatting.secondary_text && (
                    <SafeText className="text-sky-300/65 text-[11px] font-sharetech" numberOfLines={1}>
                      {item.structured_formatting.secondary_text}
                    </SafeText>
                  )}
                </View>
              </Pressable>
            ))}
          </View>
        )}

        {/* Interactive Hint Pill */}
        {!searchFocused && (
          <View style={styles.hintRow}>
            <View style={styles.hintPill}>
              <View style={styles.liveDot} />
              <SafeText className="text-sky-100/90 text-[11px] font-sharetech">
                Tap map to add stop · Drag pins to recalculate
              </SafeText>
            </View>
          </View>
        )}
      </View>

      {/* Floating "Route Updated" Glass Banner (Image 1 Signature Card) */}
      {banner.visible && (
        <View pointerEvents="none" style={[styles.routeBannerWrap, { top: Math.max(insets.top + 114, 126) }]}>
          <View style={styles.routeBannerCard}>
            <View style={styles.routeBannerIcon}>
              <Ionicons name="git-compare-outline" size={19} color="#38BDF8" />
            </View>
            <View style={{ flex: 1 }}>
              <SafeText className="text-white text-[13px] font-sharetech" numberOfLines={1}>
                {banner.title}
              </SafeText>
              <SafeText className="text-sky-200/75 text-[11px] font-sharetech mt-0.5" numberOfLines={2}>
                {banner.subtitle}
              </SafeText>
            </View>
          </View>
        </View>
      )}

      {/* Right-Side Floating Action Rail */}
      <View style={[styles.actionRail, { bottom: Math.max(insets.bottom + 188, 200) }]}>
        <Pressable
          onPress={handleToggleRoadChange}
          style={[styles.railBtn, avoidHighways && styles.railBtnActive]}
          accessibilityLabel="Switch road or reroute"
        >
          <Ionicons
            name="git-branch-outline"
            size={19}
            color={avoidHighways ? '#38BDF8' : '#BAE6FD'}
          />
        </Pressable>

        <Pressable
          onPress={handleFitRoute}
          style={styles.railBtn}
          accessibilityLabel="Fit all stops on screen"
        >
          <Ionicons name="scan-outline" size={19} color="#BAE6FD" />
        </Pressable>

        <Pressable
          onPress={handleLocateMe}
          style={styles.railBtn}
          accessibilityLabel="Use my live location"
        >
          <Ionicons name="locate" size={19} color="#38BDF8" />
        </Pressable>
      </View>

      {/* Bottom Floating Glass Telemetry & Multi-Stop HUD */}
      <View style={[styles.bottomHudWrap, { paddingBottom: Math.max(insets.bottom + 10, 18) }]}>
        <View style={styles.bottomHudCard}>
          {/* Live Distance / ETA / Stops Header */}
          <View style={styles.metricsRow}>
            <View style={styles.metricBlock}>
              <SafeText className="text-sky-300/70 text-[10px] uppercase tracking-wider font-sharetech">
                Distance
              </SafeText>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <SafeText className="text-sky-50 text-[20px] font-sharetech">
                  {totalDistanceText}
                </SafeText>
                {calculating && <ActivityIndicator size="small" color="#38BDF8" />}
              </View>
            </View>

            <View style={styles.metricDivider} />

            <View style={styles.metricBlock}>
              <SafeText className="text-sky-300/70 text-[10px] uppercase tracking-wider font-sharetech">
                Est. Time
              </SafeText>
              <SafeText className="text-sky-300 text-[18px] font-sharetech">
                {totalDurationText}
              </SafeText>
            </View>

            <View style={styles.metricDivider} />

            <View style={styles.metricBlock}>
              <SafeText className="text-sky-300/70 text-[10px] uppercase tracking-wider font-sharetech">
                Stops
              </SafeText>
              <SafeText className="text-white text-[18px] font-sharetech">
                {stopCount}
              </SafeText>
            </View>

            {waypoints.length > 1 && (
              <Pressable onPress={handleClearStops} style={styles.clearBtn}>
                <Ionicons name="trash-outline" size={14} color="#FCA5A5" />
              </Pressable>
            )}
          </View>

          {/* Alternative Road Switcher Chips (when > 1 routes available) */}
          {routeOptions.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.routeChipsRow}
            >
              {routeOptions.map((rt, idx) => {
                const isSelected = rt.id === activeRoute?.id;
                const badgeText =
                  idx === 0
                    ? 'FASTEST'
                    : rt.deltaSeconds >= 45
                      ? formatDeltaBadge(rt.deltaSeconds)
                      : 'ALT ROAD';
                return (
                  <Pressable
                    key={rt.id}
                    onPress={() => handleRoutePress(rt.id)}
                    style={[
                      styles.routeChip,
                      isSelected ? styles.routeChipPrimary : styles.routeChipAlt,
                    ]}
                  >
                    <View
                      style={[
                        styles.routeChipDot,
                        { backgroundColor: isSelected ? '#38BDF8' : '#F97316' },
                      ]}
                    />
                    <SafeText
                      className={isSelected ? 'text-sky-50 text-[11px] font-sharetech' : 'text-amber-200/90 text-[11px] font-sharetech'}
                      numberOfLines={1}
                    >
                      {badgeText} · {formatDistance(rt.distanceMeters)} ({formatDuration(rt.durationSeconds)})
                    </SafeText>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          {/* Multi-Stop Journey Pills */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.stopsScroll}
          >
            {waypoints.map((wp, idx) => {
              const isOrigin = idx === 0;
              const legDist = idx > 0 ? activeRoute?.legs[idx - 1]?.distanceMeters : undefined;
              return (
                <View key={wp.id} style={styles.stopPillWrap}>
                  <Pressable
                    onPress={() =>
                      setCameraFocus({
                        latitude: wp.latitude,
                        longitude: wp.longitude,
                        zoom: 14,
                        nonce: Date.now(),
                      })
                    }
                    style={[styles.stopPill, isOrigin && styles.originPill]}
                  >
                    <View
                      style={[
                        styles.stopBadge,
                        { backgroundColor: isOrigin ? '#3B82F6' : idx === waypoints.length - 1 ? '#22C55E' : '#0EA5E9' },
                      ]}
                    >
                      <SafeText className="text-white text-[10px] font-sharetech">
                        {isOrigin ? 'S' : String(idx)}
                      </SafeText>
                    </View>
                    <View style={{ maxWidth: 120 }}>
                      <SafeText className="text-sky-50 text-[11px] font-sharetech" numberOfLines={1}>
                        {wp.label}
                      </SafeText>
                      {legDist !== undefined && (
                        <SafeText className="text-sky-300/75 text-[9px] font-sharetech">
                          +{formatDistance(legDist)}
                        </SafeText>
                      )}
                    </View>
                    {!isOrigin && (
                      <Pressable
                        onPress={() => handleRemoveStop(wp.id)}
                        hitSlop={8}
                        style={styles.removeStopBtn}
                      >
                        <Ionicons name="close" size={12} color="#94A3B8" />
                      </Pressable>
                    )}
                  </Pressable>
                  {idx < waypoints.length - 1 && (
                    <Ionicons
                      name="chevron-forward"
                      size={12}
                      color="rgba(96, 165, 250, 0.55)"
                      style={{ marginHorizontal: 2 }}
                    />
                  )}
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </View>
  );
}

/* ─── Styles ────────────────────────────────────────────────────────────────── */

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#030A18',
  },
  topOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 14,
    zIndex: 30,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  glassIconBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(8, 17, 36, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(96, 165, 250, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  searchInputWrap: {
    flex: 1,
    height: 42,
    borderRadius: 21,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(8, 17, 36, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(96, 165, 250, 0.30)',
    shadowColor: '#2563EB',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  searchInput: {
    flex: 1,
    color: '#F0F9FF',
    fontSize: 13,
    paddingVertical: 0,
  },
  suggestionsBox: {
    marginTop: 8,
    borderRadius: 16,
    backgroundColor: 'rgba(8, 17, 36, 0.96)',
    borderWidth: 1,
    borderColor: 'rgba(96, 165, 250, 0.28)',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.6,
    shadowRadius: 16,
    elevation: 10,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(96, 165, 250, 0.14)',
  },
  suggestionIcon: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintRow: {
    marginTop: 8,
    alignItems: 'center',
  },
  hintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(7, 16, 34, 0.80)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.24)',
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#38BDF8',
  },
  routeBannerWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 25,
    alignItems: 'center',
  },
  routeBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: 'rgba(13, 22, 42, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.36)',
    shadowColor: '#2563EB',
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
    maxWidth: 340,
    width: '100%',
  },
  routeBannerIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionRail: {
    position: 'absolute',
    right: 14,
    gap: 10,
    zIndex: 20,
  },
  railBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(8, 17, 36, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(96, 165, 250, 0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  railBtnActive: {
    backgroundColor: 'rgba(29, 78, 216, 0.38)',
    borderColor: 'rgba(56, 189, 248, 0.65)',
  },
  bottomHudWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 0,
    zIndex: 25,
  },
  bottomHudCard: {
    borderRadius: 24,
    backgroundColor: 'rgba(7, 15, 33, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.28)',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    shadowColor: '#1D4ED8',
    shadowOpacity: 0.32,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: -4 },
    elevation: 12,
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metricBlock: {
    flex: 1,
  },
  metricDivider: {
    width: 1,
    height: 28,
    backgroundColor: 'rgba(96, 165, 250, 0.18)',
    marginHorizontal: 10,
  },
  clearBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  routeChipsRow: {
    marginTop: 10,
    gap: 8,
    paddingRight: 8,
  },
  routeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  routeChipPrimary: {
    backgroundColor: 'rgba(37, 99, 235, 0.25)',
    borderColor: 'rgba(56, 189, 248, 0.52)',
  },
  routeChipAlt: {
    backgroundColor: 'rgba(249, 115, 22, 0.14)',
    borderColor: 'rgba(249, 115, 22, 0.40)',
  },
  routeChipDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  stopsScroll: {
    marginTop: 12,
    alignItems: 'center',
    paddingRight: 8,
  },
  stopPillWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stopPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingLeft: 6,
    paddingRight: 9,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(15, 31, 61, 0.88)',
    borderWidth: 1,
    borderColor: 'rgba(96, 165, 250, 0.24)',
  },
  originPill: {
    borderColor: 'rgba(59, 130, 246, 0.48)',
    backgroundColor: 'rgba(30, 58, 138, 0.35)',
  },
  stopBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeStopBtn: {
    marginLeft: 2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(148, 163, 184, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
