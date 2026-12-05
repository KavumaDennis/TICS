/**
 * RideTrackingScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Enhanced ride tracking with full driver info, vehicle details, operator info,
 * call/WhatsApp actions, distance, ETA, speed, progress bar, Google Map,
 * change destination, cancel ride, and emergency button.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { requestLocationPermission, startWatchingLocation, stopWatchingLocation } from '@/src/services/LocationService';
import { fetchDirections, haversineDistance, formatDistance, formatDuration } from '@/src/services/DirectionsService';
import {
  listenToAssignmentById,
  markDriverArrived,
  markNearDestination,
  completeRide,
  updateTravelerLocation,
  saveDestinationAndStartRide,
  type AssignmentDoc,
} from '@/src/services/RideStatusService';
import {
  startRideLocationBroadcast,
  stopRideLocationBroadcast,
} from '@/src/services/LiveLocationService';
import type { TravelerLocation } from '@/src/services/LocationService';
import type { DirectionResult } from '@/src/services/DirectionsService';
import { useAuthStore } from '@/src/store/useAuthStore';
import { showAppAlert } from '@/src/components/AlertModal';
import BottomSheet from '@/src/components/ui/BottomSheet';
import EcosystemChatModal from '@/src/components/EcosystemChatModal';
import { ensurePickupPin } from '@/src/services/EcosystemService';
import { useLocationSharingStore } from '@/src/store/locationSharingStore';
import { SafeText } from '@/src/components/responsive/SafeText';
import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { haptics } from '@/src/motion/haptics';
import { InteractiveMapView, type MapMarkerItem } from '@/src/components/InteractiveMapView';
import { parseSafeLatLng } from '@/src/utils/mapGeometry';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

const ARRIVAL_THRESHOLD_METERS = 30;
const LOCATION_UPDATE_INTERVAL = 4000;
const ROUTE_REFRESH_DISTANCE = 100;

/** Status colors matching the design system */
const STATUS_COLORS = {
  assigned: '#3B82F6',
  driver_arrived: '#22C55E',
  ride_started: '#8B5CF6',
  near_destination: '#F59E0B',
  completed: '#22C55E',
  cancelled: '#EF4444',
} as const;

export default function RideTrackingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { assignmentId, tripId, destName, destLat, destLng, pickupName, pickupLat, pickupLng, preview, driverArrived } = useLocalSearchParams<{ 
    assignmentId: string; 
    tripId?: string;
    destName?: string;
    destLat?: string;
    destLng?: string;
    pickupName?: string;
    pickupLat?: string;
    pickupLng?: string;
    preview?: string;
    driverArrived?: string;
  }>();
  const uid = useAuthStore((s) => s.token);

  const driverAlreadyArrived = driverArrived === 'true';
  const destCoord = parseSafeLatLng(destLat, destLng);
  const pickupCoord = parseSafeLatLng(pickupLat, pickupLng);
  const hasDestParams = !!destCoord;
  const isPreviewMode = preview === 'true' || (!assignmentId && (hasDestParams || !!pickupCoord));

  const [assignment, setAssignment] = useState<AssignmentDoc | null>(
    destCoord
      ? ({
          destination: destName || '',
          destinationLat: destCoord.latitude,
          destinationLng: destCoord.longitude,
          pickupLocation: pickupName || 'Airport arrival',
        } as any)
      : null,
  );
  const [currentLoc, setCurrentLoc] = useState<TravelerLocation | null>(null);
  const [route, setRoute] = useState<DirectionResult | null>(null);
  const [rideStep, setRideStep] = useState<'idle' | 'driver_arrived' | 'tracking' | 'near_destination' | 'completed'>(
    hasDestParams || driverAlreadyArrived ? 'tracking' : 'idle'
  );
  const [distance, setDistance] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rideStartTime, setRideStartTime] = useState<number>(0);
  const [loading, setLoading] = useState(!hasDestParams && !isPreviewMode);
  const [initialRegion, setInitialRegion] = useState<any>(
    destCoord
      ? { ...destCoord, latitudeDelta: 0.05, longitudeDelta: 0.05 }
      : pickupCoord
        ? { ...pickupCoord, latitudeDelta: 0.05, longitudeDelta: 0.05 }
        : { latitude: 0.3136, longitude: 32.5811, latitudeDelta: 0.5, longitudeDelta: 0.5 }
  );
  const [elapsed, setElapsed] = useState(0);
  const [speed, setSpeed] = useState(0);
  const [isOffline, setIsOffline] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showInfoOverlay, setShowInfoOverlay] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [pickupPin, setPickupPin] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);

  useEffect(() => {
    if (!assignmentId || !uid) return;
    ensurePickupPin(assignmentId)
      .then((res) => setPickupPin(res.pickupPin))
      .catch(() => undefined);
  }, [assignmentId, uid]);

  // Ride location consent is per ride: the ride may only publish position after
  // the traveller has been told and has explicitly authorized it. General app
  // sharing (already consented in Privacy) covers the ride without a second ask.
  const sharingEnabled = useLocationSharingStore(
    (s) => !!uid && s.enabled && s.ownerUid === uid,
  );
  const sharingHydrated = useLocationSharingStore((s) => s.hydrated);
  const [rideConsent, setRideConsent] = useState<'pending' | 'granted' | 'denied'>('pending');
  const [rideSharingActive, setRideSharingActive] = useState(false);
  const [showRideSharePrompt, setShowRideSharePrompt] = useState(false);

  const mapRef = useRef<any>(null);
  const locationSubRef = useRef<boolean>(false);
  const destLatRef = useRef<number | null>(null);
  const destLngRef = useRef<number | null>(null);
  const prevLocRef = useRef<TravelerLocation | null>(null);
  const cachedGpsRef = useRef<TravelerLocation | null>(null);
  // Strict opt-in gate: GPS coordinates are NEVER transmitted to Firestore
  // unless app-wide location sharing is enabled OR per-ride consent is granted.
  const canShareGps = sharingEnabled || rideConsent === 'granted';
  const canShareGpsRef = useRef<boolean>(canShareGps);
  canShareGpsRef.current = canShareGps;

  const progressAnim = useSharedValue(0);
  const fadeAnim = useSharedValue(1);

  const animatedProgress = useAnimatedStyle(() => ({
    width: `${withSpring(progressAnim.value * 100)}%` as any,
  }));

  // Preview mode: immediately compute route & ETA between pickup and destination
  // even before an operator confirms or assigns a driver.
  useEffect(() => {
    if (!isPreviewMode || !pickupCoord || !destCoord) return;
    let cancelled = false;
    fetchDirections(
      pickupCoord.latitude,
      pickupCoord.longitude,
      destCoord.latitude,
      destCoord.longitude,
    ).then((r) => {
      if (cancelled) return;
      if (r) {
        setRoute(r);
        setDistance(r.distanceMeters);
        setDuration(r.durationSeconds);
      } else {
        const directDist = haversineDistance(
          pickupCoord.latitude,
          pickupCoord.longitude,
          destCoord.latitude,
          destCoord.longitude,
        );
        setDistance(directDist);
        setDuration((directDist / 1000 / 35) * 3600);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isPreviewMode, pickupCoord, destCoord]);

  // Listen to assignment changes directly by assignmentId (works with or without tripId)
  useEffect(() => {
    if (!assignmentId || !uid) return;
    const unsub = listenToAssignmentById(assignmentId, (snap) => {
      if (snap) {
        setAssignment(snap.data);
        setLoading(false);

        const data = snap.data;
        const parsedDest = parseSafeLatLng(data.destinationLat, data.destinationLng);
        if (parsedDest) {
          destLatRef.current = parsedDest.latitude;
          destLngRef.current = parsedDest.longitude;
          setInitialRegion({
            latitude: parsedDest.latitude,
            longitude: parsedDest.longitude,
            latitudeDelta: 0.05,
            longitudeDelta: 0.05,
          });
        }

        if (data.status === 'completed' || data.status === 'cancelled') {
          setRideStep('completed');
          stopWatchingLocation();
          locationSubRef.current = false;
        } else if (data.status === 'near_destination') {
          setRideStep('near_destination');
        } else if (data.status === 'ride_started' || data.status === 'in_progress') {
          setRideStep('tracking');
          setRideStartTime((prev) => prev ?? Date.now());
        } else if (data.status === 'driver_arrived' || data.status === 'arrived') {
          setRideStep('driver_arrived');
        } else if (data.status === 'assigned' || data.status === 'en_route' || data.status === 'driver_en_route') {
          // If a destination is already set, enter tracking; otherwise wait for driver arrival
          if (data.destinationLat != null && data.destinationLng != null) {
            setRideStep('tracking');
            setRideStartTime((prev) => prev ?? Date.now());
          } else {
            setRideStep('idle');
          }
        }
      } else {
        setLoading(false);
      }
    });
    return () => {
      unsub();
      stopWatchingLocation();
      locationSubRef.current = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId, uid]);

  // Start foreground GPS watch only while ride is active; NEVER transmit coordinates
  // to Firestore when app-wide sharing is OFF and per-ride consent is not granted.
  useEffect(() => {
    if (rideStep !== 'tracking' && rideStep !== 'near_destination') {
      if (locationSubRef.current) {
        stopWatchingLocation();
        locationSubRef.current = false;
      }
      return;
    }
    if (!canShareGps) {
      if (locationSubRef.current) {
        stopWatchingLocation();
        locationSubRef.current = false;
      }
      return;
    }
    if (locationSubRef.current) return;

    (async () => {
      const ok = await requestLocationPermission();
      if (!ok) return;

      startWatchingLocation((loc) => {
        setCurrentLoc(loc);
        setSpeed(loc.speed ?? 0);
        cachedGpsRef.current = loc;

        // Enforce consent gate before transmitting any coordinates to Firestore.
        if (assignmentId && canShareGpsRef.current) {
          updateTravelerLocation(assignmentId, {
            latitude: loc.latitude,
            longitude: loc.longitude,
          }).catch(() => setIsOffline(true));
        }

        const dLat = destLatRef.current || assignment?.destinationLat || null;
        const dLng = destLngRef.current || assignment?.destinationLng || null;

        if (dLat != null && dLng != null && !route) {
          fetchDirections(loc.latitude, loc.longitude, dLat, dLng).then((r) => {
            if (r) {
              setRoute(r);
              setDistance(r.distanceMeters);
              setDuration(r.durationSeconds);
            } else {
              const directDist = haversineDistance(loc.latitude, loc.longitude, dLat, dLng);
              setDistance(directDist);
              const estimatedDuration = (directDist / 1000) / 30 * 3600;
              setDuration(estimatedDuration);
            }
          });
        }

        if (dLat != null && dLng != null) {
          const d = haversineDistance(loc.latitude, loc.longitude, dLat, dLng);
          setDistance(d);

          if (route?.distanceMeters) {
            const pct = Math.max(0, Math.min(1, 1 - d / route.distanceMeters));
            setProgress(pct);
            progressAnim.value = pct;
          } else if (distance > 0) {
            const initialDist = distance;
            const pct = Math.max(0, Math.min(1, 1 - d / initialDist));
            setProgress(pct);
            progressAnim.value = pct;
          }

          if (route && prevLocRef.current) {
            const moved = haversineDistance(
              loc.latitude, loc.longitude,
              prevLocRef.current.latitude, prevLocRef.current.longitude
            );
            if (moved > ROUTE_REFRESH_DISTANCE && dLat && dLng) {
              fetchDirections(loc.latitude, loc.longitude, dLat, dLng).then((r) => {
                if (r) {
                  setRoute(r);
                  setDuration(r.durationSeconds);
                }
              });
            }
          }

          prevLocRef.current = loc;

          if (d <= ARRIVAL_THRESHOLD_METERS && rideStep === 'tracking' && assignmentId) {
            markNearDestination(assignmentId).catch((err) => {
              console.warn('[RideTracking] Could not sync near-destination status:', err);
            });
            setRideStep('near_destination');
          }
        }
      }, { timeInterval: LOCATION_UPDATE_INTERVAL, distanceInterval: 10 });
      locationSubRef.current = true;
    })();

    return () => {
      stopWatchingLocation();
      locationSubRef.current = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rideStep, assignmentId, uid, canShareGps]);

  // Per-ride location authorization. General sharing (already consented in
  // Privacy & data) covers the ride; otherwise the traveller is asked once and
  // must explicitly opt in before any position is published.
  useEffect(() => {
    if (!uid || isPreviewMode) {
      setShowRideSharePrompt(false);
      return;
    }

    const rideActive = rideStep === 'tracking' || rideStep === 'near_destination';
    if (!rideActive || sharingEnabled || !sharingHydrated) {
      setShowRideSharePrompt(false);
      return;
    }
    if (rideConsent === 'pending') {
      setShowRideSharePrompt(true);
      return;
    }
    if (rideConsent !== 'granted') return;

    startRideLocationBroadcast(uid);
    setRideSharingActive(true);

    return () => {
      setRideSharingActive(false);
      void stopRideLocationBroadcast(uid);
    };
  }, [uid, rideStep, sharingEnabled, sharingHydrated, rideConsent]);

  // Turning app-wide sharing on supersedes any earlier per-ride grant. If it is
  // turned off again mid-ride, the traveller is asked again instead of the old
  // grant silently resuming publication.
  useEffect(() => {
    if (!sharingEnabled) return;
    setRideConsent('pending');
    setRideSharingActive(false);
  }, [sharingEnabled]);

  const grantRideSharing = useCallback(() => {
    setShowRideSharePrompt(false);
    setRideConsent('granted');
  }, []);

  const declineRideSharing = useCallback(() => {
    setShowRideSharePrompt(false);
    setRideConsent('denied');
  }, []);

  const stopRideSharing = useCallback(() => {
    setRideConsent('denied');
    setRideSharingActive(false);
    if (uid) void stopRideLocationBroadcast(uid);
  }, [uid]);

  // Elapsed timer
  useEffect(() => {
    if (rideStep !== 'tracking' || !rideStartTime) return;
    const iv = setInterval(() => setElapsed(Math.floor((Date.now() - rideStartTime) / 1000)), 1000);
    return () => clearInterval(iv);
  }, [rideStep, rideStartTime]);

  // Handlers
  const handleDriverArrived = useCallback(async () => {
    if (!assignmentId) return;
    try {
      await markDriverArrived(assignmentId);
      setRideStep('tracking');
    } catch (e: any) {
      showAppAlert('Error', e?.message ?? 'Failed to update status');
    }
  }, [assignmentId]);

  const handleArrived = useCallback(async () => {
    if (!assignmentId) return;
    try {
      const rideDuration = rideStartTime ? Math.floor((Date.now() - rideStartTime) / 1000) : 0;
      const consentedLoc =
        canShareGpsRef.current && currentLoc
          ? { latitude: currentLoc.latitude, longitude: currentLoc.longitude }
          : null;
      await completeRide(
        assignmentId,
        consentedLoc,
        rideDuration,
        distance,
      );
      setRideStep('completed');
      stopWatchingLocation();
      locationSubRef.current = false;
      const tId = tripId || assignment?.tripId || '';
      router.replace({
        pathname: '/last-mile/ride-complete' as any,
        params: { tripId: tId },
      } as any);
    } catch (e: any) {
      showAppAlert('Error', e?.message ?? 'Failed to complete ride');
    }
  }, [assignmentId, assignment?.tripId, currentLoc, distance, rideStartTime, router, tripId]);

  const handleCallDriver = useCallback(() => {
    const phone = assignment?.driverPhone;
    if (phone) {
      Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`);
    }
  }, [assignment?.driverPhone]);

  const handleWhatsApp = useCallback(() => {
    const phone = assignment?.driverPhone;
    if (phone) {
      Linking.openURL(`https://wa.me/${phone.replace(/[^\d]/g, '')}`);
    }
  }, [assignment?.driverPhone]);

  const handleChangeDestination = useCallback(() => {
    router.push({
      pathname: '/last-mile/destination-select' as any,
      params: { assignmentId },
    } as any);
  }, [assignmentId, router]);

  const handleCancelRide = useCallback(() => {
    showAppAlert(
      'Cancel Ride',
      'Are you sure you want to cancel this ride?',
      [
        { text: 'No', style: 'cancel' },
        {
          text: 'Yes, Cancel',
          style: 'destructive',
          onPress: async () => {
            if (!assignmentId) {
              router.back();
              return;
            }
            setCancelling(true);
            try {
              const consentedLoc =
                canShareGpsRef.current && currentLoc
                  ? { latitude: currentLoc.latitude, longitude: currentLoc.longitude }
                  : null;
              await completeRide(assignmentId, consentedLoc, 0, 0, 'cancelled');
              router.back();
            } catch (e: any) {
              showAppAlert(
                'Ride not cancelled',
                e?.message ?? 'We could not cancel this ride. Please check your connection and try again.',
                [{ text: 'OK' }],
              );
            } finally {
              setCancelling(false);
            }
          },
        },
      ],
    );
  }, [assignmentId, currentLoc, router]);

  const handleEmergency = useCallback(() => {
    showAppAlert(
      'Emergency',
      'Contact emergency services?\n\nThis will call the local emergency number.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Call Emergency',
          style: 'destructive',
          onPress: () => Linking.openURL('tel:112'),
        },
      ],
    );
  }, []);

  const toggleInfoOverlay = useCallback(() => {
    setShowInfoOverlay(prev => !prev);
  }, []);

  const currentSpeedKmh = speed * 3.6;

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color="#8B5CF6" />
        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 14, marginTop: 12 }}>
          Loading ride data...
        </SafeText>
      </View>
    );
  }

  if (rideStep === 'completed') {
    return (
      <View style={{ flex: 1, backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center', padding: 8 }}>
        <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: 'rgba(34,197,94,0.15)', alignItems: 'center', justifyContent: 'center', marginBottom: 16 }}>
          <Ionicons name="checkmark-circle" size={48} color="#22C55E" />
        </View>
        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 22 }}>Ride Complete!</SafeText>
        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 13, marginTop: 8, textAlign: 'center' }}>
          You have arrived at {assignment?.destination || 'your destination'}
        </SafeText>
        <View style={{ flexDirection: 'row', gap: 12, marginTop: 24, width: '100%' }}>
          <Pressable onPress={() => router.back()} className="flex-1 bg-tics-amber/35 border border-tics-amber/20 rounded-full p-5" style={{ alignItems: 'center', justifyContent: 'center' }}>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fff', fontSize: 14 }}>Done</SafeText>
          </Pressable>
        </View>
        {isOffline && (
          <View style={{ marginTop: 16, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 12, backgroundColor: 'rgba(245,158,11,0.15)', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="cloud-offline-outline" size={14} color="#F59E0B" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F59E0B', fontSize: 12 }}>Offline - Data will sync when connected</SafeText>
          </View>
        )}
      </View>
    );
  }
  
  const hasDriverInfo = assignment?.driverName || assignment?.vehicle || assignment?.driverPhone;
  const rideActive = rideStep === 'tracking' || rideStep === 'near_destination';
  const locationShared = sharingEnabled || rideSharingActive;

  // Always show markers when we have an assignment or route preview
  const showMarkers = !!assignment || isPreviewMode;
  const trackingMarkers: MapMarkerItem[] = [];
  if (showMarkers && pickupCoord) {
    trackingMarkers.push({
      id: 'pickup',
      latitude: pickupCoord.latitude,
      longitude: pickupCoord.longitude,
      title: 'Pickup',
      description: pickupName || (assignment as any)?.pickupLocation || 'Airport arrival',
      color: '#3B82F6',
    });
  }
  const safeDest = parseSafeLatLng(assignment?.destinationLat, assignment?.destinationLng) ?? destCoord;
  if (showMarkers && safeDest) {
    trackingMarkers.push({
      id: 'dropoff',
      latitude: safeDest.latitude,
      longitude: safeDest.longitude,
      title: 'Drop-off',
      description: assignment?.destination || destName || 'Arranged location',
      color: '#8B5CF6',
    });
  }
  const safeCurrent = parseSafeLatLng(currentLoc?.latitude, currentLoc?.longitude);
  if (showMarkers && safeCurrent) {
    trackingMarkers.push({
      id: 'user-loc',
      latitude: safeCurrent.latitude,
      longitude: safeCurrent.longitude,
      title: 'Your Location',
      description: 'Current position',
      color: '#3B82F6',
    });
  }

  const previewFallbackPolyline =
    isPreviewMode && pickupCoord && safeDest ? [pickupCoord, safeDest] : [];
  const mapPolyline = route?.polylinePoints?.length ? route.polylinePoints : previewFallbackPolyline;

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      {isOffline && (
        <View style={{ position: 'absolute', top: insets.top + (rideActive ? 104 : 60), left: 16, right: 16, zIndex: 20, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, backgroundColor: 'rgba(245,158,11,0.15)', borderWidth: 1, borderColor: 'rgba(245,158,11,0.3)', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="cloud-offline" size={16} color="#F59E0B" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F59E0B', fontSize: 11, flex: 1 }}>No internet connection - retrying...</SafeText>
        </View>
      )}

      {isPreviewMode && (
        <View style={{ position: 'absolute', top: insets.top + 60, left: 16, right: 16, zIndex: 20, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, backgroundColor: 'rgba(245,158,11,0.16)', borderWidth: 1, borderColor: 'rgba(245,158,11,0.35)', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="time-outline" size={15} color="#F59E0B" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#FDE68A', fontSize: 11, flex: 1 }}>
            Route preview — awaiting operator confirmation & driver assignment
          </SafeText>
        </View>
      )}

      {rideActive && !isPreviewMode && (
        <View style={{ position: 'absolute', top: insets.top + 60, left: 16, right: 16, zIndex: 20, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, backgroundColor: locationShared ? 'rgba(34,197,94,0.14)' : 'rgba(148,163,184,0.14)', borderWidth: 1, borderColor: locationShared ? 'rgba(34,197,94,0.32)' : 'rgba(148,163,184,0.28)', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name={locationShared ? 'navigate' : 'navigate-outline'} size={15} color={locationShared ? '#22C55E' : '#94A3B8'} />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: locationShared ? '#86EFAC' : '#94A3B8', fontSize: 11, flex: 1 }}>
            {sharingEnabled
              ? 'Live location shared with your operator via app settings.'
              : rideSharingActive
                ? 'Live location shared with your operator for this ride.'
                : 'Location is not being shared for this ride.'}
          </SafeText>
          {!sharingEnabled && (
            <Pressable onPress={locationShared ? stopRideSharing : grantRideSharing} hitSlop={8}>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC', fontSize: 11, textDecorationLine: 'underline' }}>
                {locationShared ? 'Stop' : 'Share'}
              </SafeText>
            </Pressable>
          )}
        </View>
      )}

      {/* Crash-proof interactive Leaflet map (Fabric/New Architecture safe) */}
      <InteractiveMapView
        style={{ width: SCREEN_WIDTH, height: SCREEN_HEIGHT }}
        markers={trackingMarkers}
        polyline={mapPolyline}
        polylineColor="#8B5CF6"
        polylineDashed={!route?.polylinePoints?.length}
        initialCenter={{
          latitude: initialRegion?.latitude ?? 0.3136,
          longitude: initialRegion?.longitude ?? 32.5811,
        }}
        initialZoom={13}
      />

      {/* Top bar */}
      <View style={{ position: 'absolute', top: insets.top + 8, left: 8, right: 8, flexDirection: 'row', justifyContent: 'space-between', zIndex: 10 }}>
        <Pressable onPress={() => router.back()} style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(10,11,30,0.85)', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="chevron-back" size={22} color="#f8fafc" />
        </Pressable>
        {assignment?.destination && (rideStep === 'tracking' || rideStep === 'near_destination') && (
          <View style={{ borderRadius: 20, backgroundColor: 'rgba(10,11,30,0.85)', paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '50%' }}>
            <Ionicons name="location" size={16} color="#8B5CF6" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 11 }} numberOfLines={1}>{assignment.destination}</SafeText>
          </View>
        )}
        {assignment?.driverName && (
          <View style={{ borderRadius: 20, backgroundColor: 'rgba(10,11,30,0.85)', paddingHorizontal: 14, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="person-circle" size={20} color="#22C55E" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 12 }}>{assignment.driverName}</SafeText>
          </View>
        )}
      </View>
      
      {/* Map overlay action buttons — Fitts's Law ≥44×44pt targets */}
      {!isPreviewMode && (rideStep === 'tracking' || rideStep === 'idle' || rideStep === 'driver_arrived') && !assignment?.destination && (
        <View style={{ position: 'absolute', top: insets.top + 56, right: 8, zIndex: 10, gap: 8 }}>
          <Pressable onPress={handleChangeDestination} hitSlop={4} accessibilityRole="button" accessibilityLabel="Change destination" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(139,92,246,0.85)', alignItems: 'center', justifyContent: 'center', shadowColor: '#8B5CF6', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.4, shadowRadius: 4, elevation: 4 }}>
            <Ionicons name="location-outline" size={20} color="#fff" />
          </Pressable>
          <Pressable onPress={handleCancelRide} disabled={cancelling} hitSlop={4} accessibilityRole="button" accessibilityLabel="Cancel ride" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(239,68,68,0.85)', alignItems: 'center', justifyContent: 'center', opacity: cancelling ? 0.5 : 1, shadowColor: '#EF4444', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.4, shadowRadius: 4, elevation: 4 }}>
            <Ionicons name="close" size={20} color="#fff" />
          </Pressable>
        </View>
      )}
      
      {!isPreviewMode && (rideStep === 'tracking') && assignment?.destination && (
        <View style={{ position: 'absolute', top: insets.top + 56, left: 8, zIndex: 10, gap: 8 }}>
          <Pressable onPress={handleChangeDestination} hitSlop={4} accessibilityRole="button" accessibilityLabel="Change destination" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(139,92,246,0.85)', alignItems: 'center', justifyContent: 'center', shadowColor: '#8B5CF6', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.4, shadowRadius: 4, elevation: 4 }}>
            <Ionicons name="swap-horizontal" size={20} color="#fff" />
          </Pressable>
          <Pressable onPress={handleCancelRide} disabled={cancelling} hitSlop={4} accessibilityRole="button" accessibilityLabel="Cancel ride" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(239,68,68,0.85)', alignItems: 'center', justifyContent: 'center', opacity: cancelling ? 0.5 : 1, shadowColor: '#EF4444', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.4, shadowRadius: 4, elevation: 4 }}>
            <Ionicons name="close" size={20} color="#fff" />
          </Pressable>
        </View>
      )}

      {(rideStep === 'tracking' || rideStep === 'near_destination') && (
        <Pressable
          onPress={() => {
            haptics.selection();
            toggleInfoOverlay();
          }}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={showInfoOverlay ? 'Collapse ride telemetry' : 'Expand ride telemetry'}
          style={{ position: 'absolute', bottom: showInfoOverlay ? 340 : 100, right: 8, zIndex: 15, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(10,11,30,0.85)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' }}
        >
          <MorphIcon
            active={showInfoOverlay}
            activeName="chevron-down"
            inactiveName="chevron-up"
            size={18}
            activeColor="#94a3b8"
            inactiveColor="#94a3b8"
            pulseOnActivate={false}
          />
        </Pressable>
      )}

      {(rideStep === 'tracking' || rideStep === 'near_destination') && showInfoOverlay && (
        <LinearGradient colors={['rgba(10,11,30,0.95)', 'rgba(10,11,30,0.98)']} style={{ position: 'absolute', bottom: 0, left: 0, right: 0, paddingTop: 16, paddingBottom: insets.bottom + 20, paddingHorizontal: 20, borderTopLeftRadius: 24, borderTopRightRadius: 24 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 }}>
            <View style={{ alignItems: 'center', flex: 1 }}>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 11 }}>DISTANCE</SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 20, marginTop: 4 }}>{formatDistance(distance)}</SafeText>
            </View>
            <View style={{ alignItems: 'center', flex: 1 }}>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 11 }}>ETA</SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 20, marginTop: 4 }}>{duration > 0 ? formatDuration(duration) : '...'}</SafeText>
            </View>
            <View style={{ alignItems: 'center', flex: 1 }}>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 11 }}>SPEED</SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#60A5FA', fontSize: 20, marginTop: 4 }}>{currentSpeedKmh > 0 ? `${currentSpeedKmh.toFixed(0)} km/h` : '—'}</SafeText>
            </View>
            <View style={{ alignItems: 'center', flex: 1 }}>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 11 }}>ELAPSED</SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 20, marginTop: 4 }}>{formatDuration(elapsed)}</SafeText>
            </View>
          </View>

          <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.1)', marginBottom: 16, overflow: 'hidden' }}>
            <Animated.View style={[{ height: '100%', borderRadius: 2, backgroundColor: '#8B5CF6' }, animatedProgress]} />
          </View>

          {hasDriverInfo && (
            <View style={{ borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.05)', padding: 14, marginBottom: 12, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(34,197,94,0.15)', alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="person" size={22} color="#22C55E" />
                </View>
                <View style={{ flex: 1 }}>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 14 }}>{assignment?.driverName || 'Driver'}</SafeText>
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                    {assignment?.vehicle && <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11 }}><Ionicons name="car" size={10} color="#94a3b8" /> {assignment.vehicle}</SafeText>}
                    {assignment?.plateNumber && <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 11 }}>{assignment.plateNumber}</SafeText>}
                  </View>
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <Pressable onPress={handleCallDriver} style={{ flex: 1, borderRadius: 12, backgroundColor: 'rgba(59,130,246,0.15)', padding: 10, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
                  <Ionicons name="call" size={16} color="#60A5FA" />
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#60A5FA', fontSize: 12 }}>Call</SafeText>
                </Pressable>
                <Pressable onPress={handleWhatsApp} style={{ flex: 1, borderRadius: 12, backgroundColor: 'rgba(34,197,94,0.15)', padding: 10, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
                  <Ionicons name="logo-whatsapp" size={16} color="#22C55E" />
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#22C55E', fontSize: 12 }}>WhatsApp</SafeText>
                </Pressable>
              </View>
            </View>
          )}

          {assignment?.operatorName && (
            <View style={{ flexDirection: 'row', justifyContent: 'center', marginBottom: 10 }}>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 11 }}><Ionicons name="business" size={10} color="#64748b" /> {assignment.operatorName}</SafeText>
            </View>
          )}

          {rideStep === 'near_destination' && (
            <Pressable onPress={handleArrived} style={{ borderRadius: 24, backgroundColor: '#22C55E', padding: 18, alignItems: 'center', shadowColor: '#22C55E', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.4, shadowRadius: 12, elevation: 8 }}>
              <Ionicons name="location" size={24} color="#fff" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fff', fontSize: 18, marginTop: 4 }}>Arrived</SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: 'rgba(255,255,255,0.7)', fontSize: 11, marginTop: 4 }}>Tap to complete your ride</SafeText>
            </Pressable>
          )}

          {rideStep === 'tracking' && (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable onPress={handleChangeDestination} style={{ flex: 1, borderRadius: 16, backgroundColor: 'rgba(139,92,246,0.15)', padding: 14, alignItems: 'center', gap: 4 }}>
                <Ionicons name="swap-horizontal" size={20} color="#A78BFA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#A78BFA', fontSize: 11 }}>Change Dest</SafeText>
              </Pressable>
              <Pressable onPress={handleCancelRide} disabled={cancelling} style={{ flex: 1, borderRadius: 16, backgroundColor: 'rgba(239,68,68,0.15)', padding: 14, alignItems: 'center', gap: 4, opacity: cancelling ? 0.5 : 1 }}>
                {cancelling ? (
                  <ActivityIndicator size="small" color="#EF4444" />
                ) : (
                  <Ionicons name="close-circle" size={20} color="#EF4444" />
                )}
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#EF4444', fontSize: 11 }}>{cancelling ? 'Cancelling…' : 'Cancel'}</SafeText>
              </Pressable>
              <Pressable onPress={handleEmergency} style={{ flex: 1, borderRadius: 16, backgroundColor: 'rgba(239,68,68,0.25)', padding: 14, alignItems: 'center', gap: 4, borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)' }}>
                <Ionicons name="warning" size={20} color="#EF4444" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#EF4444', fontSize: 11 }}>Emergency</SafeText>
              </Pressable>
            </View>
          )}

          {rideStep === 'tracking' && (
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, textAlign: 'center', marginTop: 10 }}>
              {assignment?.destination ? `Heading to ${assignment.destination}` : 'Tracking your ride...'}
            </SafeText>
          )}
        </LinearGradient>
      )}

      {rideStep === 'idle' && !driverAlreadyArrived && (
        <View style={{ position: 'absolute', bottom: insets.bottom + 2, left: 8, right: 8, zIndex: 10 }}>
          <Pressable onPress={handleDriverArrived} style={{ alignItems: 'center' }} className='rounded-full p-2 bg-tics-amber/20 border border-tics-amber/10 flex-row gap-3'>
            <View style={{ width: 46, height: 46 }} className='rounded-full bg-tics-amber/35 border border-tics-amber/20 items-center justify-center'>
              <Ionicons name="car" size={24} color="#fff" />
            </View>
            <View>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#fff', fontSize: 17, marginTop: 6 }}>Driver Has Arrived</SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 4 }}>Tap when the driver picks you up</SafeText>
            </View>
          </Pressable>
        </View>
      )}

      {/* Phase 2: 4-Digit Safety Handshake PIN & Driver Chat Floating Pill */}
      {assignmentId && (
        <View
          style={{
            position: 'absolute',
            top: insets.top + 66,
            right: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            zIndex: 30,
          }}
        >
          {pickupPin && (
            <View className="rounded-full border border-tics-amber/40 bg-tics-navy2/95 px-3.5 py-2">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-tics-text">
                PIN: {pickupPin}
              </SafeText>
            </View>
          )}
          <Pressable
            onPress={() => setChatOpen(true)}
            className="flex-row items-center gap-1.5 rounded-full border border-tics-amber/30 bg-tics-amber/90 px-3.5 py-2 active:opacity-80"
          >
            <Ionicons name="chatbubble-ellipses-outline" size={14} color="#F8FAFC" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-tics-text">
              Chat
            </SafeText>
          </Pressable>
        </View>
      )}

      {assignmentId && uid && (
        <EcosystemChatModal
          visible={chatOpen}
          onClose={() => setChatOpen(false)}
          title={assignment?.driverName ? `Driver · ${assignment.driverName}` : 'Pickup Coordination'}
          subtitle={pickupPin ? `Safety Handshake PIN: ${pickupPin}` : 'Live pickup thread'}
          entityType="assignment"
          entityId={assignmentId}
          tripId={tripId || (assignment as any)?.tripId || null}
          travelerId={uid}
          operatorId={(assignment as any)?.operatorId || null}
          driverUid={(assignment as any)?.driverUid || null}
          currentUserId={uid}
        />
      )}

      <BottomSheet
        visible={showRideSharePrompt}
        onClose={declineRideSharing}
        title="Share location for this ride?"
        description={`Your live position will be sent to ${assignment?.operatorName || 'your operator'} while this ride is active and TICS is open. It pauses when you leave the app and stops when the ride ends or you stop sharing.`}
        maxHeightRatio={0.7}
        actions={[
          {
            label: 'Share for this ride',
            variant: 'primary',
            onPress: grantRideSharing,
          },
          {
            label: 'Not now',
            variant: 'ghost',
            onPress: declineRideSharing,
          },
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(59,130,246,0.16)', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="navigate" size={18} color="#60A5FA" />
          </View>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748B', fontSize: 11, lineHeight: 16, flex: 1 }}>
            You can keep using the map and ETA without sharing. Only your operator&apos;s live map is affected.
          </SafeText>
        </View>
      </BottomSheet>
    </View>
  );
}
