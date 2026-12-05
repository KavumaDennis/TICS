import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  User,
  Users,
  MapPin,
  Navigation,
  Phone,
  MessageCircle,
  Car,
  Clock,
  RefreshCw,
  Map as MapIcon,
  XCircle,
  Radio,
  Crosshair,
  Activity,
  WifiOff,
  MapPinned,
  ShieldCheck,
  AlertTriangle,
  type LucideIcon,
} from 'lucide-react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { onValue, ref as databaseRef } from 'firebase/database';
import { getFirebaseDatabase, getFirebaseFirestore } from '../lib/firebase';
import {
  aggregatePresence,
  getLocationFreshness,
  lastSignalAt as latestSignalAt,
  sharingScope,
  type FreshnessInfo,
  type FreshnessLevel,
  type PresenceInfo,
  type PresenceState,
  type SharingScope,
} from '../lib/livePresence';
import { useAuthStore } from '../store/authStore';
import { TICS_GOOGLE_MAP_STYLES, loadGoogleMapsApi } from '../lib/ticsMapStyle';
import L from 'leaflet';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import SearchField from '../components/ui/SearchField';
import FilterTabs from '../components/ui/FilterTabs';
import StatCard from '../components/ui/StatCard';
import { Skeleton } from '../components/ui/Skeleton';

import iconUrl from 'leaflet/dist/images/marker-icon.png';
import iconRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png';
import shadowUrl from 'leaflet/dist/images/marker-shadow.png';

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({ iconUrl, iconRetinaUrl, shadowUrl });

/* ── Model ──────────────────────────────────────────────────────────────── */

type FilterKey = 'all' | 'online' | 'offline' | 'active' | 'unavailable';

interface Relationship {
  id: string;
  key: string;
  travelerId: string;
  tripId: string;
}

interface TravelerLive {
  key: string;
  travelerId: string;
  tripId: string;
  travelerName: string;
  travelerEmail?: string;
  photoURL?: string;
  presence: PresenceInfo;
  sharing: boolean;
  sharingScope: SharingScope;
  lat?: number;
  lng?: number;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
  locationUpdatedAt?: number;
  lastSignalAt?: number;
  freshness: FreshnessInfo;
  isLiveLocation: boolean;
  lastKnown: boolean;
  activeJourney: boolean;
  tripDestination?: string;
  tripStatus?: string;
  tripArrival?: string;
  driverName?: string;
  driverPhone?: string;
  rideStatus?: string;
  assignmentId?: string;
  assignmentDestination?: string;
  distanceRemaining?: number;
  flightDisruption?: {
    headline?: string;
    recommendedAction?: string;
    requiresPickupAdjustment?: boolean;
    acknowledgedAt?: any;
  } | null;
}

const DEFAULT_CENTER: [number, number] = [0.3136, 32.5811];

const ACTIVE_RIDE_STATUSES = new Set([
  'assigned',
  'en_route',
  'driver_en_route',
  'arrived',
  'driver_arrived',
  'ride_started',
  'in_progress',
  'near_destination',
]);
const ACTIVE_TRIP_STATUSES = new Set(['boarding', 'active', 'airborne', 'arriving', 'delayed']);

/* ── Helpers ────────────────────────────────────────────────────────────── */

function toMillis(value: any): number | undefined {
  if (value == null) return undefined;
  if (typeof value === 'number') return value;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
}

function formatRelative(ts: number | undefined, now: number): string {
  if (!ts) return '—';
  const diff = Math.max(0, now - ts);
  if (diff < 15_000) return 'just now';
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function formatClock(ts: number | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

function presenceLabel(state: PresenceState): string {
  if (state === 'online') return 'Online';
  if (state === 'background') return 'Background';
  return 'Offline';
}

function presenceBadge(state: PresenceState): string {
  if (state === 'online') return 'badge-green';
  if (state === 'background') return 'badge-yellow';
  return 'badge-gray';
}

const FRESHNESS_LABEL: Record<FreshnessLevel, string> = {
  live: 'Live GPS',
  stale: 'Stale fix',
  expired: 'Expired fix',
  none: 'No GPS fix',
  not_shared: 'Sharing off',
  paused: 'Paused in background',
  permission_denied: 'Permission denied',
  gps_disabled: 'GPS disabled',
  unavailable: 'Location unavailable',
};

function locationLabel(traveler: TravelerLive): string {
  return FRESHNESS_LABEL[traveler.freshness.level];
}

function locationBadge(traveler: TravelerLive): string {
  const level = traveler.freshness.level;
  if (level === 'live') return 'badge-green';
  if (level === 'stale' || level === 'paused') return 'badge-yellow';
  if (level === 'permission_denied' || level === 'gps_disabled' || level === 'unavailable') {
    return 'badge-red';
  }
  return 'badge-gray';
}

function freshnessValue(traveler: TravelerLive, now: number): string {
  const { level, ageMs } = traveler.freshness;
  if (ageMs == null || level === 'none' || level === 'not_shared') return locationLabel(traveler);
  return `${locationLabel(traveler)} · updated ${formatRelative(now - ageMs, now)}`;
}

const SCOPE_LABEL: Record<SharingScope, string> = {
  app: 'App sharing',
  ride: 'Ride tracking',
  legacy: 'Legacy client',
  none: 'Sharing off',
};

function scopeBadge(scope: SharingScope): string {
  if (scope === 'app') return 'badge-green';
  if (scope === 'ride') return 'badge-blue';
  return 'badge-gray';
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function LiveMapPage() {
  const { operator } = useAuthStore();

  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [profiles, setProfiles] = useState<Record<string, any>>({});
  const [locations, setLocations] = useState<Record<string, any>>({});
  const [trips, setTrips] = useState<Record<string, any>>({});
  const [assignments, setAssignments] = useState<Record<string, any>>({});
  const [presenceMap, setPresenceMap] = useState<Record<string, any>>({});
  const [presenceError, setPresenceError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [showDrivers, setShowDrivers] = useState(true);
  const [driversList, setDriversList] = useState<Array<{ id: string; driverUid?: string | null; name: string; vehicle?: string; plateNumber?: string; online?: boolean }>>([]);
  const [driverLocationsMap, setDriverLocationsMap] = useState<Record<string, { lat: number; lng: number; updatedAt?: number }>>({});
  const [now, setNow] = useState(() => Date.now());
  const [zoom, setZoom] = useState(8);
  const [mapEngine, setMapEngine] = useState<'google' | 'leaflet'>(
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY ? 'google' : 'leaflet',
  );
  const [mapReady, setMapReady] = useState(false);

  const mapRef = useRef<L.Map | null>(null);
  const googleMapRef = useRef<any>(null);
  const googleMarkersRef = useRef<any[]>([]);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const hasFittedRef = useRef(false);
  const backfilledCanonicalIdsRef = useRef<Set<string>>(new Set());

  /* ── Clock for stale labels ── */
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  /* ── Active fleet drivers & live driverLocations telemetry ── */
  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();
    const unsub = onSnapshot(
      query(
        collection(db, 'drivers'),
        where('operatorId', '==', operator.uid),
        where('active', '==', true),
      ),
      (snap) => {
        setDriversList(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              driverUid: data.driverUid || null,
              name: data.name || 'Driver',
              vehicle: data.vehicle || '',
              plateNumber: data.plateNumber || '',
              online: Boolean(data.online),
            };
          }),
        );
      },
      (err) => console.error('LiveMap drivers listener error:', err),
    );
    return () => unsub();
  }, [operator?.uid]);

  useEffect(() => {
    if (!driversList.length) {
      setDriverLocationsMap({});
      return;
    }
    const db = getFirebaseFirestore();
    const unsubs: Array<() => void> = [];
    driversList.forEach((drv) => {
      const locDocId = drv.driverUid || drv.id;
      unsubs.push(
        onSnapshot(
          doc(db, 'driverLocations', locDocId),
          (snap) => {
            if (!snap.exists()) return;
            const d = snap.data();
            const lat = typeof d.latitude === 'number' ? d.latitude : typeof d.lat === 'number' ? d.lat : null;
            const lng = typeof d.longitude === 'number' ? d.longitude : typeof d.lng === 'number' ? d.lng : null;
            if (lat == null || lng == null) return;
            setDriverLocationsMap((prev) => ({
              ...prev,
              [drv.id]: { lat, lng, updatedAt: toMillis(d.updatedAt ?? d.timestamp) },
            }));
          },
          () => {},
        ),
      );
    });
    return () => unsubs.forEach((u) => u());
  }, [driversList]);

  const liveDriverPins = useMemo(() => {
    return driversList
      .map((drv) => {
        const loc = driverLocationsMap[drv.id];
        if (!loc) return null;
        return { ...drv, lat: loc.lat, lng: loc.lng, updatedAt: loc.updatedAt };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [driversList, driverLocationsMap]);

  /* ── Operator's active traveller relationships ── */
  useEffect(() => {
    if (!operator?.uid) {
      setLoading(false);
      return;
    }

    const db = getFirebaseFirestore();
    const unsub = onSnapshot(
      query(
        collection(db, 'travelerOperators'),
        where('operatorId', '==', operator.uid),
        where('active', '==', true),
      ),
      (snap) => {
        const seen = new Set<string>();
        const items: Relationship[] = [];
        const existingDocIds = new Set(snap.docs.map((d) => d.id));

        snap.docs.forEach((docSnap) => {
          const data = docSnap.data();
          const travelerId = String(data.travelerId || '');
          const tripId = String(data.tripId || '');
          if (!travelerId || !tripId) return;
          const key = `${travelerId}:${tripId}`;
          if (seen.has(key)) return;
          seen.add(key);
          items.push({ id: docSnap.id, key, travelerId, tripId });

          // Backfill legacy random-ID travelerOperators links to canonical
          // `${travelerId}_${operator.uid}` only for admin accounts (Firestore rules
          // forbid non-admin operators from creating travelerOperators links).
          const canonicalId = `${travelerId}_${operator.uid}`;
          if (
            operator.role === 'admin' &&
            docSnap.id !== canonicalId &&
            !existingDocIds.has(canonicalId) &&
            !backfilledCanonicalIdsRef.current.has(canonicalId)
          ) {
            backfilledCanonicalIdsRef.current.add(canonicalId);
            setDoc(
              doc(db, 'travelerOperators', canonicalId),
              {
                travelerId,
                operatorId: operator.uid,
                tripId,
                operatorName: data.operatorName || operator.name || '',
                travelerName: data.travelerName || null,
                active: true,
                updatedAt: serverTimestamp(),
              },
              { merge: true },
            ).catch(() => {});
          }
        });

        setRelationships((prev) => {
          if (
            prev.length === items.length &&
            prev.every((p, idx) => p.key === items[idx].key && p.id === items[idx].id)
          ) {
            return prev;
          }
          return items;
        });
        setLoadError(null);
        setLoading(false);
      },
      (err) => {
        console.error('[LiveMap] relationship listener failed:', err);
        setLoadError('Could not load travellers for this operator.');
        setLoading(false);
      },
    );

    return () => unsub();
  }, [operator?.uid]);

  /* ── RTDB presence for the operator's travellers only ── */
  useEffect(() => {
    const travelerIds = Array.from(new Set(relationships.map((rel) => rel.travelerId)));

    if (!travelerIds.length) {
      setPresenceMap({});
      return;
    }

    let cancelled = false;
    const unsubs: Array<() => void> = [];

    try {
      const db = getFirebaseDatabase();

      travelerIds.forEach((travelerId) => {
        unsubs.push(
          onValue(
            databaseRef(db, `presence/${travelerId}`),
            (snap) => {
              if (cancelled) return;
              setPresenceMap((prev) => ({ ...prev, [travelerId]: snap.val() || {} }));
              setPresenceError(null);
            },
            (err: any) => {
              if (cancelled) return;
              const rawMsg = String(err?.message || err || '');
              console.warn('[LiveMap] presence unavailable:', rawMsg);
              if (/permission[_ ]denied/i.test(rawMsg)) {
                setPresenceError(
                  'Realtime presence permission denied. Ensure Firebase Realtime Database rules are deployed and your operator auth claim is synced (sign out and sign back in after deploying syncOperatorClaims).',
                );
              } else {
                setPresenceError(
                  `Realtime presence is unavailable (${rawMsg || 'connection error'}). Verify Realtime Database is enabled and VITE_FIREBASE_DATABASE_URL is set in Vercel.`,
                );
              }
            },
          ),
        );
      });
    } catch (err: any) {
      const rawMsg = String(err?.message || err || '');
      console.warn('[LiveMap] presence init failed:', rawMsg);
      setPresenceError(
        `Realtime presence is unavailable (${rawMsg || 'init error'}). Verify Realtime Database is enabled and VITE_FIREBASE_DATABASE_URL is set in Vercel.`,
      );
    }

    return () => {
      cancelled = true;
      unsubs.forEach((unsub) => unsub());
    };
  }, [relationships]);

  /* ── Per-traveller realtime Firestore subscriptions ── */
  useEffect(() => {
    if (!relationships.length) {
      setProfiles({});
      setLocations({});
      setTrips({});
      setAssignments({});
      return;
    }

    const db = getFirebaseFirestore();
    const unsubs: Unsubscribe[] = [];
    const travelerIds = Array.from(new Set(relationships.map((rel) => rel.travelerId)));
    const tripIds = Array.from(new Set(relationships.map((rel) => rel.tripId)));

    travelerIds.forEach((travelerId) => {
      unsubs.push(
        onSnapshot(
          doc(db, 'users', travelerId),
          (snap) => setProfiles((prev) => ({ ...prev, [travelerId]: snap.exists() ? snap.data() : {} })),
          () => setProfiles((prev) => ({ ...prev, [travelerId]: {} })),
        ),
      );

      unsubs.push(
        onSnapshot(
          doc(db, 'travelerLocations', travelerId),
          (snap) =>
            setLocations((prev) => ({
              ...prev,
              [travelerId]: snap.exists() ? { id: snap.id, ...snap.data() } : {},
            })),
          (err) => {
            console.warn(`[LiveMap] location read denied/failed for ${travelerId}:`, err?.code || err?.message);
            setLocations((prev) => ({ ...prev, [travelerId]: {} }));
          },
        ),
      );
    });

    tripIds.forEach((tripId) => {
      unsubs.push(
        onSnapshot(
          doc(db, 'trips', tripId),
          (snap) => setTrips((prev) => ({ ...prev, [tripId]: snap.exists() ? snap.data() : {} })),
          () => setTrips((prev) => ({ ...prev, [tripId]: {} })),
        ),
      );
    });

    relationships.forEach((rel) => {
      const assignQuery =
        operator?.role === 'admin'
          ? query(
              collection(db, 'assignments'),
              where('travelerId', '==', rel.travelerId),
              where('tripId', '==', rel.tripId),
            )
          : query(
              collection(db, 'assignments'),
              where('operatorId', '==', operator?.uid || ''),
              where('travelerId', '==', rel.travelerId),
              where('tripId', '==', rel.tripId),
            );
      unsubs.push(
        onSnapshot(
          assignQuery,
          (snap) => {
            const docs = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
            docs.sort((a: any, b: any) => {
              const at = toMillis(a.assignedAt) ?? 0;
              const bt = toMillis(b.assignedAt) ?? 0;
              return bt - at;
            });
            setAssignments((prev) => ({ ...prev, [rel.key]: docs[0] || null }));
          },
          () => setAssignments((prev) => ({ ...prev, [rel.key]: null })),
        ),
      );
    });

    return () => unsubs.forEach((unsub) => unsub());
  }, [relationships, operator?.uid, operator?.role]);

  /* ── Compose live traveller view ── */
  const travelers = useMemo<TravelerLive[]>(() => {
    return relationships.map((rel) => {
      const profile = profiles[rel.travelerId] || {};
      const loc = locations[rel.travelerId] || {};
      const trip = trips[rel.tripId] || {};
      const assignment = assignments[rel.key] || null;

      const presence = aggregatePresence(presenceMap[rel.travelerId], now);

      const hasCoords = typeof loc.lat === 'number' && typeof loc.lng === 'number';
      const sharing = loc.sharing !== false;
      const locationStatus = typeof loc.status === 'string' ? loc.status : undefined;
      const locationSource = typeof loc.source === 'string' ? loc.source : undefined;
      const locationTs = toMillis(loc.timestamp);

      // Freshness is derived from the GPS timestamp only. Heartbeats and
      // status writes never make an old fix look live.
      const freshness = getLocationFreshness({
        hasCoords,
        sharing,
        status: locationStatus,
        timestamp: locationTs,
        now,
      });
      const isLiveLocation = freshness.level === 'live';
      // Always allow plotting the traveler's last known GPS coordinates whenever
      // coordinates exist and sharing has not been disabled (even if > 24h old),
      // while keeping live vs last-known badges clearly distinguished.
      const lastKnown =
        hasCoords &&
        sharing &&
        (freshness.level === 'live' ||
          freshness.level === 'stale' ||
          freshness.level === 'expired' ||
          freshness.level === 'paused' ||
          freshness.level === 'permission_denied' ||
          freshness.level === 'gps_disabled' ||
          freshness.level === 'unavailable');

      const rideStatus = typeof assignment?.status === 'string' ? assignment.status : undefined;
      const tripStatus = typeof trip.status === 'string' ? trip.status : undefined;
      const activeJourney =
        (rideStatus != null && ACTIVE_RIDE_STATUSES.has(rideStatus)) ||
        (tripStatus != null && ACTIVE_TRIP_STATUSES.has(tripStatus));

      const name =
        profile.name ||
        profile.displayName ||
        assignment?.travelerName ||
        profile.email?.split('@')[0] ||
        'Traveller';

      return {
        key: rel.key,
        travelerId: rel.travelerId,
        tripId: rel.tripId,
        travelerName: name,
        travelerEmail: profile.email,
        photoURL: profile.photoURL || profile.profilePhotoURL,
        presence,
        sharing,
        sharingScope: sharingScope(sharing, locationSource),
        lat: hasCoords ? loc.lat : undefined,
        lng: hasCoords ? loc.lng : undefined,
        accuracy: typeof loc.accuracy === 'number' ? loc.accuracy : null,
        speed: typeof loc.speed === 'number' ? loc.speed : null,
        heading: typeof loc.heading === 'number' ? loc.heading : null,
        locationUpdatedAt: locationTs,
        lastSignalAt: latestSignalAt(presence.lastSeen, locationTs),
        freshness,
        isLiveLocation,
        lastKnown,
        activeJourney,
        tripDestination: trip.to || trip.destination || trip.destinationAirport?.name,
        tripStatus,
        tripArrival: trip.arrivalTime,
        driverName: assignment?.driverName,
        driverPhone: assignment?.driverPhone || assignment?.phone,
        rideStatus,
        assignmentId: assignment?.id,
        assignmentDestination: assignment?.destination || assignment?.pickupLocation,
        distanceRemaining:
          typeof assignment?.distanceRemaining === 'number' ? assignment.distanceRemaining : undefined,
        flightDisruption: assignment?.flightDisruption || null,
      };
    });
  }, [relationships, profiles, locations, trips, assignments, presenceMap, now]);

  /* ── Stats ── */
  const stats = useMemo(() => {
    const total = travelers.length;
    const online = travelers.filter((t) => t.presence.state === 'online').length;
    const background = travelers.filter((t) => t.presence.state === 'background').length;
    const sharingLocation = travelers.filter((t) => t.isLiveLocation).length;
    const activeJourneys = travelers.filter((t) => t.activeJourney).length;
    return {
      total,
      online,
      background,
      offline: total - online,
      sharingLocation,
      activeJourneys,
    };
  }, [travelers]);

  /* ── Search + filters ── */
  const filteredTravelers = useMemo(() => {
    const term = search.trim().toLowerCase();

    return travelers.filter((traveler) => {
      if (term) {
        const haystack = [
          traveler.travelerName,
          traveler.travelerEmail,
          traveler.tripDestination,
          traveler.tripId,
          traveler.driverName,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(term)) return false;
      }

      switch (filter) {
        case 'online':
          return traveler.presence.state === 'online';
        case 'offline':
          return traveler.presence.state !== 'online';
        case 'active':
          return traveler.activeJourney;
        case 'unavailable':
          return traveler.presence.state !== 'offline' && !traveler.isLiveLocation;
        case 'all':
        default:
          return true;
      }
    });
  }, [travelers, search, filter]);

  const selectedTraveler = useMemo(
    () => travelers.find((traveler) => traveler.key === selectedKey) || null,
    [travelers, selectedKey],
  );

  // Smoothly focus the map only when the selected traveler or their coordinates change
  // (not on the 15s freshness clock tick).
  const selectedTravelerKey = selectedTraveler?.key ?? null;
  const selectedTravelerLat = selectedTraveler?.lat;
  const selectedTravelerLng = selectedTraveler?.lng;

  useEffect(() => {
    if (!selectedTravelerKey || selectedTravelerLat == null || selectedTravelerLng == null) return;
    if (mapEngine === 'google' && googleMapRef.current) {
      googleMapRef.current.panTo({ lat: selectedTravelerLat, lng: selectedTravelerLng });
      if ((googleMapRef.current.getZoom?.() ?? 0) < 13) {
        googleMapRef.current.setZoom(13);
      }
      return;
    }
    if (mapRef.current) {
      mapRef.current.setView([selectedTravelerLat, selectedTravelerLng], Math.max(mapRef.current.getZoom(), 13), {
        animate: true,
      });
    }
  }, [selectedTravelerKey, selectedTravelerLat, selectedTravelerLng, mapEngine]);

  const filterOptions = useMemo(
    () => [
      { value: 'all' as const, label: 'All', count: stats.total },
      { value: 'online' as const, label: 'Online', count: stats.online },
      { value: 'offline' as const, label: 'Offline', count: stats.offline },
      { value: 'active' as const, label: 'Active journeys', count: stats.activeJourneys },
      {
        value: 'unavailable' as const,
        label: 'No live GPS',
        count: travelers.filter((t) => t.presence.state !== 'offline' && !t.isLiveLocation).length,
      },
    ],
    [stats, travelers],
  );

  /* ── Map initialisation (Google Maps API with custom TICS palette + TICS-navy Leaflet fallback) ── */
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    let cancelled = false;
    setMapReady(false);
    hasFittedRef.current = false;

    const cleanupLeaflet = () => {
      if (markerLayerRef.current) {
        markerLayerRef.current.remove();
        markerLayerRef.current = null;
      }
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };

    const cleanupGoogle = () => {
      googleMarkersRef.current.forEach((m) => m.setMap?.(null));
      googleMarkersRef.current = [];
      googleMapRef.current = null;
    };

    const initLeaflet = () => {
      if (cancelled || !mapContainerRef.current) return;
      cleanupGoogle();
      cleanupLeaflet();
      mapContainerRef.current.innerHTML = '';

      const map = L.map(mapContainerRef.current, {
        center: DEFAULT_CENTER,
        zoom: 8,
        zoomControl: true,
        preferCanvas: false,
      });

      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
        className: 'tics-dark-tiles',
      }).addTo(map);

      const layer = L.layerGroup().addTo(map);
      markerLayerRef.current = layer;

      const handleZoom = () => setZoom(map.getZoom());
      map.on('zoomend', handleZoom);

      mapRef.current = map;
      setMapReady(true);
    };

    if (mapEngine === 'google') {
      const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
      const win = window as any;
      const prevAuthFail = win.gm_authFailure;
      win.gm_authFailure = () => {
        if (typeof prevAuthFail === 'function') prevAuthFail();
        if (!cancelled) {
          cleanupGoogle();
          setMapEngine('leaflet');
        }
      };

      loadGoogleMapsApi(apiKey)
        .then((gmaps) => {
          if (cancelled || !mapContainerRef.current) return;
          cleanupLeaflet();
          mapContainerRef.current.innerHTML = '';

          const gMap = new gmaps.Map(mapContainerRef.current, {
            center: { lat: DEFAULT_CENTER[0], lng: DEFAULT_CENTER[1] },
            zoom: 8,
            styles: TICS_GOOGLE_MAP_STYLES,
            backgroundColor: '#0a0b1e',
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false,
            zoomControl: true,
            gestureHandling: 'greedy',
          });

          gMap.addListener('zoom_changed', () => {
            const z = gMap.getZoom();
            if (typeof z === 'number') setZoom(z);
          });

          googleMapRef.current = gMap;
          setMapReady(true);

          // Guard against post-init Maps JS billing/API-not-enabled overlay
          window.setTimeout(() => {
            if (!cancelled && mapContainerRef.current?.querySelector('.gm-err-container')) {
              cleanupGoogle();
              setMapEngine('leaflet');
            }
          }, 2500);
        })
        .catch(() => {
          if (!cancelled) setMapEngine('leaflet');
        });

      return () => {
        cancelled = true;
        win.gm_authFailure = prevAuthFail;
        cleanupGoogle();
        cleanupLeaflet();
      };
    }

    initLeaflet();

    return () => {
      cancelled = true;
      cleanupGoogle();
      cleanupLeaflet();
    };
  }, [mapEngine]);

  const fitToTravelers = useCallback(
    (items: TravelerLive[], maxZoom = 14) => {
      const points = items
        .filter((item) => item.lat != null && item.lng != null)
        .map((item) => [item.lat as number, item.lng as number] as [number, number]);

      if (mapEngine === 'google' && googleMapRef.current) {
        const gMap = googleMapRef.current;
        const gmaps = (window as any).google?.maps;
        if (!gmaps) return;
        if (!points.length) {
          gMap.setCenter({ lat: DEFAULT_CENTER[0], lng: DEFAULT_CENTER[1] });
          gMap.setZoom(8);
          return;
        }
        const bounds = new gmaps.LatLngBounds();
        points.forEach(([lat, lng]) => bounds.extend({ lat, lng }));
        gMap.fitBounds(bounds, 36);
        gmaps.event.addListenerOnce(gMap, 'idle', () => {
          if (typeof gMap.getZoom === 'function' && gMap.getZoom() > maxZoom) {
            gMap.setZoom(maxZoom);
          }
        });
        return;
      }

      const map = mapRef.current;
      if (!map) return;

      if (!points.length) {
        map.setView(DEFAULT_CENTER, 8);
        return;
      }

      map.fitBounds(L.latLngBounds(points), { padding: [28, 28], maxZoom });
    },
    [mapEngine],
  );

  /* ── Marker rendering (with simple grid clustering) ── */
  useEffect(() => {
    if (!mapReady) return;

    const pinnable = filteredTravelers.filter(
      (traveler) => traveler.lat != null && traveler.lng != null && (traveler.isLiveLocation || traveler.lastKnown),
    );

    // Initial sensible view: fit once when the first positions arrive.
    if (!hasFittedRef.current && pinnable.length) {
      fitToTravelers(pinnable);
      hasFittedRef.current = true;
    }

    const showClusters = zoom < 12;
    const cellSize = (360 / (256 * Math.pow(2, zoom))) * 48;

    /* ── Google Maps engine ── */
    if (mapEngine === 'google') {
      const gMap = googleMapRef.current;
      const gmaps = (window as any).google?.maps;
      if (!gMap || !gmaps) return;

      googleMarkersRef.current.forEach((m) => m.setMap(null));
      googleMarkersRef.current = [];
      if (!filteredTravelers.length && !(showDrivers && liveDriverPins.length)) return;

      const pushGooglePin = (traveler: TravelerLive) => {
        if (traveler.lat == null || traveler.lng == null) return;
        const selected = traveler.key === selectedKey;
        const live = traveler.isLiveLocation;
        const fillColor = live ? '#10b981' : '#64748b';
        const marker = new gmaps.Marker({
          position: { lat: traveler.lat, lng: traveler.lng },
          map: gMap,
          title: `${traveler.travelerName}${live ? ' — live' : ' — last known'}`,
          zIndex: selected ? 1000 : live ? 500 : 10,
          icon: {
            path: gmaps.SymbolPath.CIRCLE,
            scale: selected ? 10 : 8,
            fillColor,
            fillOpacity: 1,
            strokeColor: selected ? '#60a5fa' : '#f5f7fb',
            strokeWeight: selected ? 3.5 : 2.5,
          },
        });
        marker.addListener('click', () => setSelectedKey(traveler.key));
        googleMarkersRef.current.push(marker);
      };

      const pushGoogleDrivers = () => {
        if (!showDrivers || !liveDriverPins.length) return;
        liveDriverPins.forEach((drv) => {
          const marker = new gmaps.Marker({
            position: { lat: drv.lat, lng: drv.lng },
            map: gMap,
            title: `Driver: ${drv.name}${drv.vehicle ? ` (${drv.vehicle})` : ''}${drv.plateNumber ? ` · ${drv.plateNumber}` : ''}`,
            zIndex: 750,
            icon: {
              path: 'M -7 -5 L 7 -5 L 9 1 L 7 5 L -7 5 L -9 1 Z',
              scale: 1.5,
              fillColor: '#f59e0b',
              fillOpacity: 1,
              strokeColor: '#0a0b1e',
              strokeWeight: 2,
            },
          });
          googleMarkersRef.current.push(marker);

          // Connect active driver to assigned traveler if both have live coordinates
          const matchedTraveler = pinnable.find(
            (t) =>
              t.driverName &&
              t.driverName.toLowerCase() === drv.name.toLowerCase() &&
              t.lat != null &&
              t.lng != null,
          );
          if (matchedTraveler && matchedTraveler.lat != null && matchedTraveler.lng != null) {
            const line = new gmaps.Polyline({
              path: [
                { lat: drv.lat, lng: drv.lng },
                { lat: matchedTraveler.lat, lng: matchedTraveler.lng },
              ],
              geodesic: true,
              strokeColor: '#38bdf8',
              strokeOpacity: 0.75,
              strokeWeight: 2.5,
              map: gMap,
            });
            googleMarkersRef.current.push(line);
          }
        });
      };

      if (showClusters) {
        const cells = new Map<string, TravelerLive[]>();
        pinnable.forEach((traveler) => {
          const cellKey = `${Math.floor((traveler.lat as number) / cellSize)}:${Math.floor(
            (traveler.lng as number) / cellSize,
          )}`;
          const bucket = cells.get(cellKey);
          if (bucket) bucket.push(traveler);
          else cells.set(cellKey, [traveler]);
        });

        cells.forEach((bucket) => {
          if (bucket.length === 1) {
            pushGooglePin(bucket[0]);
            return;
          }
          const lat = bucket.reduce((sum, item) => sum + (item.lat as number), 0) / bucket.length;
          const lng = bucket.reduce((sum, item) => sum + (item.lng as number), 0) / bucket.length;
          const liveCount = bucket.filter((item) => item.isLiveLocation).length;
          const marker = new gmaps.Marker({
            position: { lat, lng },
            map: gMap,
            title: `${bucket.length} travelers`,
            label: {
              text: String(bucket.length),
              color: '#f5f7fb',
              fontSize: '12px',
              fontWeight: '700',
            },
            icon: {
              path: gmaps.SymbolPath.CIRCLE,
              scale: 18,
              fillColor: liveCount ? '#059669' : '#2563eb',
              fillOpacity: 0.96,
              strokeColor: '#f5f7fb',
              strokeWeight: 2.5,
            },
          });
          marker.addListener('click', () => {
            gMap.setCenter({ lat, lng });
            gMap.setZoom(Math.min(zoom + 2, 16));
          });
          googleMarkersRef.current.push(marker);
        });
        pushGoogleDrivers();
        return;
      }

      pinnable.forEach(pushGooglePin);
      pushGoogleDrivers();
      return;
    }

    /* ── Leaflet fallback engine ── */
    const map = mapRef.current;
    const layer = markerLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (!filteredTravelers.length && !(showDrivers && liveDriverPins.length)) return;

    const pushLeafletDrivers = () => {
      if (!showDrivers || !liveDriverPins.length) return;
      liveDriverPins.forEach((drv) => {
        const icon = L.divIcon({
          className: 'tics-driver-pin',
          html: `<div class="tics-teardrop tics-teardrop-driver" style="--pin-ring:#f59e0b">
            <div class="tics-teardrop-head">
              <div class="tics-teardrop-inner tics-teardrop-driver-inner">${DRIVER_FALLBACK_SVG}</div>
            </div>
            <div class="tics-teardrop-tail"></div>
          </div>`,
          iconSize: [40, 50],
          iconAnchor: [20, 48],
        });
        const marker = L.marker([drv.lat, drv.lng], {
          icon,
          title: `Driver: ${drv.name}`,
        });
        const popupEl = document.createElement('div');
        const titleEl = document.createElement('strong');
        titleEl.textContent = `Driver · ${drv.name}`;
        popupEl.appendChild(titleEl);
        if (drv.vehicle || drv.plateNumber) {
          popupEl.appendChild(document.createElement('br'));
          popupEl.appendChild(
            document.createTextNode([drv.vehicle, drv.plateNumber].filter(Boolean).join(' · ')),
          );
        }
        marker.bindPopup(popupEl);
        marker.addTo(layer);

        const matchedTraveler = pinnable.find(
          (t) =>
            t.driverName &&
            t.driverName.toLowerCase() === drv.name.toLowerCase() &&
            t.lat != null &&
            t.lng != null,
        );
        if (matchedTraveler && matchedTraveler.lat != null && matchedTraveler.lng != null) {
          L.polyline(
            [
              [drv.lat, drv.lng],
              [matchedTraveler.lat, matchedTraveler.lng],
            ],
            {
              color: '#38bdf8',
              weight: 2.5,
              opacity: 0.75,
              dashArray: '6, 8',
            },
          ).addTo(layer);
        }
      });
    };

    if (showClusters) {
      const cells = new Map<string, TravelerLive[]>();
      pinnable.forEach((traveler) => {
        const cellKey = `${Math.floor((traveler.lat as number) / cellSize)}:${Math.floor(
          (traveler.lng as number) / cellSize,
        )}`;
        const bucket = cells.get(cellKey);
        if (bucket) bucket.push(traveler);
        else cells.set(cellKey, [traveler]);
      });

      cells.forEach((bucket) => {
        if (bucket.length === 1) {
          addMarker(bucket[0], layer, setSelectedKey, selectedKey);
          return;
        }

        const lat = bucket.reduce((sum, item) => sum + (item.lat as number), 0) / bucket.length;
        const lng = bucket.reduce((sum, item) => sum + (item.lng as number), 0) / bucket.length;
        const liveCount = bucket.filter((item) => item.isLiveLocation).length;

        const cluster = L.marker([lat, lng], {
          icon: L.divIcon({
            className: 'tics-cluster-icon',
            html: `<div class="tics-teardrop tics-teardrop-cluster${liveCount ? ' is-live' : ''}" style="--pin-ring:${liveCount ? '#bef264' : '#60a5fa'}">
              <div class="tics-teardrop-head">
                <div class="tics-teardrop-inner tics-teardrop-cluster-inner">${bucket.length}</div>
              </div>
              <div class="tics-teardrop-tail"></div>
            </div>`,
            iconSize: [44, 54],
            iconAnchor: [22, 52],
          }),
          keyboard: true,
          title: `${bucket.length} travelers`,
        });

        cluster.on('click', () => {
          map.setView([lat, lng], Math.min(zoom + 2, 16));
        });
        cluster.addTo(layer);
      });
      pushLeafletDrivers();
      return;
    }

    pinnable.forEach((traveler) => addMarker(traveler, layer, setSelectedKey, selectedKey));
    pushLeafletDrivers();
  }, [filteredTravelers, selectedKey, zoom, fitToTravelers, mapEngine, mapReady, showDrivers, liveDriverPins]);

  /* ── Render ── */
  if (!operator?.uid) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="Operator sign-in required"
        description="Sign in with an operator account to view live traveller positions."
      />
    );
  }

  return (
    <div className="space-y-6">
      <LiveMapStyles />

      <PageHeader
        icon={MapIcon}
        eyebrow="Live tracking"
        title="Live Map"
        description="Real-time presence and foreground GPS for travellers assigned to your operation."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className={stats.online > 0 ? 'badge-green' : 'badge-gray'}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  stats.online > 0 ? 'animate-pulse-dot bg-success-400' : 'bg-ink-subtle'
                }`}
              />
              {stats.online} online
            </span>
            <span className="badge-blue">{stats.activeJourneys} active journeys</span>
            <button
              type="button"
              onClick={() => setShowDrivers((v) => !v)}
              className={showDrivers ? 'btn-primary px-3 py-2 text-xs' : 'btn-secondary px-3 py-2 text-xs'}
              aria-pressed={showDrivers}
            >
              <Car className="h-3.5 w-3.5" /> Drivers ({liveDriverPins.length})
            </button>
            <button
              type="button"
              onClick={() => {
                hasFittedRef.current = true;
                fitToTravelers(filteredTravelers);
              }}
              className="btn-secondary px-3 py-2 text-xs"
              aria-label="Fit map to travelers"
            >
              <Crosshair className="h-3.5 w-3.5" /> Fit map
            </button>
          </div>
        }
      />

      {presenceError && (
        <div className="flex items-start gap-2.5  border border-warning-500/25 bg-warning-500/10 px-3.5 py-3 text-xs text-warning-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {presenceError} Travelers are shown as offline until presence is available.
          </span>
        </div>
      )}

      {loadError && (
        <div className="flex items-start gap-2.5  border border-danger-500/25 bg-danger-500/10 px-3.5 py-3 text-xs text-danger-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Total travelers" value={stats.total} icon={Users} tone="brand" />
        <StatCard label="Online" value={stats.online} icon={Activity} tone="success" hint={stats.background ? `${stats.background} in background` : 'Foreground presence'} />
        <StatCard label="Offline" value={stats.offline} icon={WifiOff} tone="neutral" hint="Includes background" />
        <StatCard label="Sharing location" value={stats.sharingLocation} icon={MapPinned} tone="accent" hint="Fresh GPS within 2 min" />
        <StatCard label="Active journeys" value={stats.activeJourneys} icon={Car} tone="warning" hint="Trip or ride in progress" />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        {/* Map */}
        <div className="relative overflow-hidden  border border-white/[0.07] bg-navy-800 shadow-card xl:sticky xl:top-20">
          <div
            ref={mapContainerRef}
            className="z-0 h-[420px] w-full sm:h-[480px] xl:h-[calc(100vh-380px)] xl:min-h-[540px]"
          />

          {loading && (
            <div className="absolute inset-0 z-[500] flex items-center justify-center bg-navy-900/60 backdrop-blur-[2px]">
              <span className="flex items-center gap-2 border border-white/10 bg-navy-900/90 px-4 py-2 text-xs font-medium text-ink-muted">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-brand-400" />
                Loading traveller positions…
              </span>
            </div>
          )}

          {!loading && stats.total === 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-6 z-[500] flex justify-center">
              <span className="border border-white/10 bg-navy-900/90 px-4 py-2 text-xs text-ink-muted shadow-raised backdrop-blur">
                No travellers are currently assigned to your operation.
              </span>
            </div>
          )}

          {!loading && stats.total > 0 && pinnableCount(filteredTravelers) === 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-6 z-[500] flex justify-center">
              <span className="border border-white/10 bg-navy-900/90 px-4 py-2 text-xs text-ink-muted shadow-raised backdrop-blur">
                No positions to plot — travellers appear once they share live location.
              </span>
            </div>
          )}

          <div className="pointer-events-none absolute right-3 top-3 z-[400] flex max-w-[calc(100%-4.5rem)] flex-wrap items-center justify-end gap-x-3 gap-y-1  border border-white/10 bg-navy-900/85 px-3 py-1.5 shadow-raised backdrop-blur">
            <LegendItem color="bg-success-500" label="Online + GPS" pulse />
            <LegendItem color="bg-ink-subtle" label="Last known" />
            <LegendItem color="bg-brand-400" label="Cluster" />
          </div>
        </div>

        {/* Sidebar */}
        <aside
          className={`flex min-w-0 flex-col gap-4 ${
            selectedTraveler ? '' : 'xl:h-[calc(100vh-380px)] xl:min-h-[540px]'
          }`}
        >
          {selectedTraveler && (
            <div className="card animate-fade-up">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <TravelerAvatar traveler={selectedTraveler} size="lg" />
                  <div className="min-w-0">
                    <p className="micro-label mb-1">Selected traveller</p>
                    <h3 className="truncate text-lg font-semibold tracking-tight text-ink">
                      {selectedTraveler.travelerName}
                    </h3>
                    {selectedTraveler.travelerEmail && (
                      <p className="truncate text-[11px] text-ink-subtle">{selectedTraveler.travelerEmail}</p>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => setSelectedKey(null)}
                  aria-label="Clear selection"
                  className="p-1.5 text-ink-subtle transition-colors hover:bg-white/[0.06] hover:text-ink"
                >
                  <XCircle className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className={presenceBadge(selectedTraveler.presence.state)}>
                  <span
                    className={`h-1.5 w-1.5 ${
                      selectedTraveler.presence.state === 'online'
                        ? 'animate-pulse-dot bg-success-400'
                        : selectedTraveler.presence.state === 'background'
                          ? 'bg-warning-400'
                          : 'bg-ink-subtle'
                    }`}
                  />
                  {presenceLabel(selectedTraveler.presence.state)}
                </span>
                <span className={locationBadge(selectedTraveler)}>{locationLabel(selectedTraveler)}</span>
                {selectedTraveler.sharingScope !== 'none' && (
                  <span className={scopeBadge(selectedTraveler.sharingScope)}>
                    {SCOPE_LABEL[selectedTraveler.sharingScope]}
                  </span>
                )}
                {selectedTraveler.activeJourney && (
                  <span className="badge-blue">Active journey</span>
                )}
              </div>

              {selectedTraveler.flightDisruption?.requiresPickupAdjustment && (
                <div className="mt-3  border border-warning-500/30 bg-warning-500/10 p-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning-400" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-warning-300">
                        {selectedTraveler.flightDisruption.headline || 'Flight disruption detected'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        {selectedTraveler.flightDisruption.recommendedAction || 'Adjust airport pickup timing.'}
                      </p>
                    </div>
                  </div>
                  {!selectedTraveler.flightDisruption.acknowledgedAt && selectedTraveler.assignmentId && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!operator?.uid || !selectedTraveler.assignmentId) return;
                        const db = getFirebaseFirestore();
                        await updateDoc(doc(db, 'assignments', selectedTraveler.assignmentId), {
                          'flightDisruption.acknowledgedAt': serverTimestamp(),
                          'flightDisruption.acknowledgedBy': operator.uid,
                          updatedAt: serverTimestamp(),
                        }).catch(() => {});
                        await setDoc(
                          doc(db, 'notifications', `pickup_adjusted_assign_${selectedTraveler.assignmentId}`),
                          {
                            userId: selectedTraveler.travelerId,
                            userType: 'traveler',
                            type: 'driver_arriving',
                            title: 'Pickup ETA updated for flight schedule',
                            message: `${operator.name || 'Your operator'} adjusted your pickup timing based on your latest flight update.`,
                            data: { tripId: selectedTraveler.tripId, assignmentId: selectedTraveler.assignmentId },
                            read: false,
                            createdAt: serverTimestamp(),
                          },
                          { merge: true },
                        ).catch(() => {});
                      }}
                      className="btn-secondary mt-2.5 w-full py-1.5 text-xs"
                    >
                      Acknowledge & adjust pickup ETA
                    </button>
                  )}
                </div>
              )}

              <div className="mt-4 space-y-2.5 text-sm">
                <DetailRow
                  icon={Radio}
                  label="Last presence heartbeat"
                  value={
                    selectedTraveler.presence.lastSeen
                      ? `${formatClock(selectedTraveler.presence.lastSeen)} (${formatRelative(
                          selectedTraveler.presence.lastSeen,
                          now,
                        )})`
                      : 'No heartbeat'
                  }
                />
                <DetailRow
                  icon={Navigation}
                  label="Last GPS update"
                  value={
                    selectedTraveler.locationUpdatedAt
                      ? `${formatClock(selectedTraveler.locationUpdatedAt)} (${formatRelative(
                          selectedTraveler.locationUpdatedAt,
                          now,
                        )})`
                      : 'Never'
                  }
                />
                <DetailRow
                  icon={Clock}
                  label="Last seen"
                  value={formatRelative(selectedTraveler.lastSignalAt, now)}
                />
                <DetailRow
                  icon={Activity}
                  label="Location freshness"
                  value={freshnessValue(selectedTraveler, now)}
                />
                <DetailRow
                  icon={ShieldCheck}
                  label="Sharing source"
                  value={SCOPE_LABEL[selectedTraveler.sharingScope]}
                />
                {selectedTraveler.lat != null && selectedTraveler.lng != null && (
                  <DetailRow
                    icon={MapPin}
                    label="Coordinates"
                    value={`${selectedTraveler.lat.toFixed(5)}, ${selectedTraveler.lng.toFixed(5)}`}
                    mono
                  />
                )}
                {selectedTraveler.accuracy != null && (
                  <DetailRow
                    icon={Radio}
                    label="GPS accuracy"
                    value={`±${Math.round(selectedTraveler.accuracy)} m`}
                  />
                )}
                {selectedTraveler.speed != null && (
                  <DetailRow
                    icon={RefreshCw}
                    label="Speed"
                    value={`${(selectedTraveler.speed * 3.6).toFixed(1)} km/h`}
                  />
                )}
                {selectedTraveler.tripDestination && (
                  <DetailRow icon={MapPinned} label="Trip destination" value={selectedTraveler.tripDestination} />
                )}
                {selectedTraveler.tripStatus && (
                  <DetailRow icon={Activity} label="Trip status" value={selectedTraveler.tripStatus.replace(/_/g, ' ')} />
                )}
                {selectedTraveler.tripArrival && (
                  <DetailRow
                    icon={Clock}
                    label="Scheduled arrival"
                    value={(() => {
                      const d = new Date(selectedTraveler.tripArrival);
                      return Number.isNaN(d.getTime())
                        ? selectedTraveler.tripArrival
                        : d.toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          });
                    })()}
                  />
                )}
                {selectedTraveler.driverName && (
                  <DetailRow icon={Car} label="Driver" value={selectedTraveler.driverName} />
                )}
                {selectedTraveler.rideStatus && selectedTraveler.rideStatus !== 'none' && (
                  <DetailRow icon={Car} label="Journey" value={selectedTraveler.rideStatus.replace(/_/g, ' ')} />
                )}
                {selectedTraveler.assignmentDestination && (
                  <DetailRow icon={MapPin} label="Ride destination" value={selectedTraveler.assignmentDestination} />
                )}
                {selectedTraveler.distanceRemaining != null && (
                  <DetailRow
                    icon={MapPin}
                    label="Distance remaining"
                    value={`${(selectedTraveler.distanceRemaining / 1000).toFixed(1)} km`}
                  />
                )}
              </div>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-white/[0.06] pt-4">
                <Link to={`/travelers/${selectedTraveler.tripId}`} className="btn-secondary flex-1 px-3 py-2 text-xs">
                  View trip
                </Link>
                {selectedTraveler.lat != null && selectedTraveler.lng != null && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${selectedTraveler.lat},${selectedTraveler.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary px-3 py-2 text-xs"
                    aria-label="Open location in Google Maps"
                  >
                    <MapPin className="h-3.5 w-3.5" /> Maps
                  </a>
                )}
                {selectedTraveler.driverPhone && (
                  <a
                    href={`tel:${selectedTraveler.driverPhone}`}
                    className="btn-secondary px-3 py-2 text-xs"
                    aria-label="Call driver"
                  >
                    <Phone className="h-3.5 w-3.5" /> Call
                  </a>
                )}
                {selectedTraveler.driverPhone && (
                  <a
                    href={`https://wa.me/${selectedTraveler.driverPhone.replace(/[^\d]/g, '')}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Message driver on WhatsApp"
                    className="inline-flex min-h-[36px] items-center gap-1.5  border border-success-500/25 bg-success-500/10 px-3 py-2 text-xs font-medium text-success-400 transition-colors hover:bg-success-500/20"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                  </a>
                )}
              </div>
            </div>
          )}

          <div className="card flex min-h-0 flex-1 flex-col">
            <div className="mb-3 flex shrink-0 items-center justify-between gap-2">
              <h2 className="section-title text-base">Travellers</h2>
              <span className="text-xs tabular-nums text-ink-subtle">
                {filteredTravelers.length} / {travelers.length}
              </span>
            </div>

            <SearchField
              value={search}
              onChange={setSearch}
              placeholder="Search name, email or destination"
              label="Search travellers"
              className="mb-3 shrink-0"
            />

            <FilterTabs
              options={filterOptions}
              value={filter}
              onChange={setFilter}
              label="Filter travellers"
              className="mb-3 flex w-full shrink-0"
            />

            {loading ? (
              <div className="flex-1 space-y-2 overflow-hidden" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-3  p-2.5">
                    <Skeleton className="h-9 w-9" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-3 w-2/3" />
                      <Skeleton className="h-2.5 w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredTravelers.length === 0 ? (
              <EmptyState
                icon={travelers.length === 0 ? Users : WifiOff}
                title={travelers.length === 0 ? 'No travellers assigned' : 'No matching travellers'}
                description={
                  travelers.length === 0
                    ? 'Travellers assigned to your operation will appear here.'
                    : 'Try a different search term or filter.'
                }
                className="flex flex-1 flex-col justify-center border-0 bg-transparent px-2 py-8"
              />
            ) : (
              <div
                className={`-mr-1 space-y-1.5 overflow-y-auto pr-1 ${
                  selectedTraveler
                    ? 'max-h-[380px] min-h-[220px]'
                    : 'max-h-[420px] min-h-[240px] flex-1 xl:min-h-0 xl:max-h-none'
                }`}
                aria-label="Travellers on the live map"
              >
                {filteredTravelers.map((traveler) => {
                  const isSelected = selectedKey === traveler.key;
                  return (
                    <button
                      key={traveler.key}
                      onClick={() => setSelectedKey(isSelected ? null : traveler.key)}
                      aria-pressed={isSelected}
                      className={`flex w-full items-start justify-between gap-2  border p-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-brand-500/40 bg-brand-500/10'
                          : 'border-transparent hover:border-white/[0.08] hover:bg-white/[0.03]'
                      }`}
                    >
                      <span className="flex min-w-0 flex-1 items-start gap-2.5">
                        <TravelerAvatar traveler={traveler} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink">
                            {traveler.travelerName}
                          </span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-subtle">
                            <MapPinned className="h-3 w-3 shrink-0" />
                            <span className="truncate">
                              {traveler.tripDestination || 'No destination on file'}
                            </span>
                          </span>
                          <span className="mt-1 flex flex-wrap items-center gap-1.5">
                            <span className={locationBadge(traveler)}>{locationLabel(traveler)}</span>
                            {traveler.sharingScope !== 'none' && (
                              <span className={scopeBadge(traveler.sharingScope)}>
                                {SCOPE_LABEL[traveler.sharingScope]}
                              </span>
                            )}
                            {traveler.activeJourney && (
                              <span className="badge-blue">
                                {traveler.rideStatus?.replace(/_/g, ' ') || traveler.tripStatus || 'Active'}
                              </span>
                            )}
                          </span>
                          <span className="mt-1 block text-[10px] text-ink-subtle">
                            Heartbeat {formatRelative(traveler.presence.lastSeen, now)} · GPS{' '}
                            {traveler.locationUpdatedAt ? formatRelative(traveler.locationUpdatedAt, now) : '—'} ·
                            Last seen {formatRelative(traveler.lastSignalAt, now)}
                          </span>
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span
                          className={`text-[9px] font-medium uppercase tracking-[0.12em] ${
                            traveler.presence.state === 'online'
                              ? 'text-success-400'
                              : traveler.presence.state === 'background'
                                ? 'text-warning-400'
                                : 'text-ink-subtle'
                          }`}
                        >
                          {traveler.presence.state === 'online'
                            ? '● Online'
                            : traveler.presence.state === 'background'
                              ? '◐ Background'
                              : '○ Offline'}
                        </span>
                        {traveler.presence.deviceCount > 1 && (
                          <span className="text-[9px] text-ink-subtle">{traveler.presence.deviceCount} devices</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <p className="mt-3 flex shrink-0 items-start gap-2 border-t border-white/[0.06] pt-3 text-[11px] leading-relaxed text-ink-subtle">
              <Radio className="mt-0.5 h-3 w-3 shrink-0" />
              <span>
                Presence comes from Realtime Database; positions are published by the traveller app only
                while it is open.
              </span>
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ── Small pieces ───────────────────────────────────────────────────────── */

function pinnableCount(items: TravelerLive[]): number {
  return items.filter((item) => item.lat != null && item.lng != null && (item.isLiveLocation || item.lastKnown))
    .length;
}

const USER_FALLBACK_SVG = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"></circle><path d="M20 21a8 8 0 0 0-16 0"></path></svg>`;
const DRIVER_FALLBACK_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"></path><circle cx="7" cy="17" r="2"></circle><path d="M9 17h6"></path><circle cx="17" cy="17" r="2"></circle></svg>`;

function escapePinHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function addMarker(
  traveler: TravelerLive,
  layer: L.LayerGroup,
  onSelect: (key: string) => void,
  selectedKey: string | null,
) {
  if (traveler.lat == null || traveler.lng == null) return;

  const selected = traveler.key === selectedKey;
  const live = traveler.isLiveLocation;
  const ringColor = selected ? '#38bdf8' : live ? '#bef264' : '#94a3b8';
  const safePhoto =
    traveler.photoURL && /^https:\/\/[^\s"'<>]+$/i.test(traveler.photoURL.trim())
      ? escapePinHtml(traveler.photoURL.trim())
      : '';

  const innerContent = safePhoto
    ? `<img src="${safePhoto}" alt="" referrerpolicy="no-referrer" class="tics-teardrop-img" onerror="this.style.display='none';this.nextElementSibling.style.display='grid';" /><span class="tics-teardrop-fallback" style="display:none">${USER_FALLBACK_SVG}</span>`
    : `<span class="tics-teardrop-fallback">${USER_FALLBACK_SVG}</span>`;

  const size: [number, number] = selected ? [52, 64] : [46, 56];
  const anchor: [number, number] = selected ? [26, 62] : [23, 54];

  const marker = L.marker([traveler.lat, traveler.lng], {
    icon: L.divIcon({
      className: 'tics-pin-icon',
      html: `<div class="tics-teardrop${live ? ' is-live' : ''}${selected ? ' is-selected' : ''}" style="--pin-ring:${ringColor}">
        <span class="tics-teardrop-pulse"></span>
        <div class="tics-teardrop-head">
          <div class="tics-teardrop-inner">${innerContent}</div>
        </div>
        <div class="tics-teardrop-tail"></div>
      </div>`,
      iconSize: size,
      iconAnchor: anchor,
    }),
    keyboard: true,
    title: `${traveler.travelerName}${live ? ' — live' : ' — last known'}`,
    zIndexOffset: selected ? 1000 : live ? 500 : 0,
  });

  marker.on('click', () => onSelect(traveler.key));
  marker.addTo(layer);
  return marker;
}

function LegendItem({ color, label, pulse = false }: { color: string; label: string; pulse?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-ink-muted">
      <span className={`h-2 w-2 rounded-full ${color} ${pulse ? 'animate-pulse-dot' : ''}`} />
      {label}
    </span>
  );
}

function DetailRow({
  icon: Icon,
  label,
  value,
  mono = false,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <p className="flex items-start justify-between gap-3 text-ink-muted">
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon className="h-4 w-4 shrink-0 text-brand-300" />
        <span className="text-xs text-ink-subtle">{label}</span>
      </span>
      <span className={`min-w-0 break-words text-right text-xs ${mono ? 'font-data text-ink-subtle' : 'text-ink'}`}>
        {value}
      </span>
    </p>
  );
}

function TravelerAvatar({ traveler, size = 'md' }: { traveler: TravelerLive; size?: 'md' | 'lg' }) {
  const dimension = size === 'lg' ? 'h-11 w-11 text-sm' : 'h-9 w-9 text-[11px]';
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [traveler.photoURL]);

  return (
    <span
      className={`relative flex ${dimension} shrink-0 items-center justify-center overflow-hidden border border-white/[0.08] bg-navy-800 font-semibold text-ink-muted`}
    >
      {traveler.photoURL && !imgFailed ? (
        <img
          src={traveler.photoURL}
          alt=""
          className="h-full w-full object-cover"
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <User className={size === 'lg' ? 'h-5 w-5 text-ink-muted' : 'h-4 w-4 text-ink-muted'} />
      )}
      {traveler.presence.state === 'online' && (
        <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-navy-700 bg-success-500" />
      )}
      {traveler.presence.state === 'background' && (
        <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-navy-700 bg-warning-500" />
      )}
    </span>
  );
}

/**
 * Scoped marker styles. Leaflet's divIcon HTML lives outside React, so these
 * rules are injected with the page rather than relying on Tailwind utilities.
 */
const LIVE_MAP_CSS = `
      .leaflet-container { background: #0a0b1e !important; }
      .tics-dark-tiles {
        filter: invert(100%) hue-rotate(196deg) brightness(0.84) contrast(1.08) saturate(1.15);
      }
      .leaflet-control-zoom {
        border: 1px solid rgba(59,130,246,0.35) !important;
        border-radius: 999px !important;
        overflow: hidden;
        box-shadow: 0 4px 12px rgba(0,0,0,0.45) !important;
      }
      .leaflet-control-zoom a {
        background: #121332 !important;
        color: #cbd5e1 !important;
        border-bottom: 1px solid rgba(59,130,246,0.22) !important;
      }
      .leaflet-control-zoom a:hover {
        background: #1e56cd !important;
        color: #f8fafc !important;
      }
      .leaflet-control-attribution {
        background: rgba(10,11,30,0.82) !important;
        color: #94a3b8 !important;
      }
      .leaflet-control-attribution a { color: #93c5fd !important; }
      .tics-pin-icon, .tics-cluster-icon, .tics-driver-pin { background: transparent; border: 0; }
      .tics-teardrop {
        position: relative;
        width: 100%;
        height: 100%;
        display: flex;
        flex-direction: column;
        align-items: center;
        filter: drop-shadow(0 6px 12px rgba(0,0,0,0.65));
        transition: transform 180ms ease;
      }
      .tics-teardrop:hover { transform: translateY(-2px) scale(1.05); }
      .tics-teardrop.is-selected { transform: scale(1.06); }
      .tics-teardrop-head {
        position: relative;
        z-index: 2;
        width: 44px;
        height: 44px;
        border-radius: 999px;
        padding: 3.5px;
        background: var(--pin-ring, #bef264);
        border: 1.5px solid #0a0b1e;
        box-sizing: border-box;
      }
      .tics-teardrop.is-selected .tics-teardrop-head {
        width: 50px;
        height: 50px;
        padding: 4px;
        box-shadow: 0 0 0 3px rgba(56,189,248,0.28);
      }
      .tics-teardrop-driver .tics-teardrop-head {
        width: 38px;
        height: 38px;
        padding: 3px;
      }
      .tics-teardrop-inner {
        width: 100%;
        height: 100%;
        border-radius: 999px;
        overflow: hidden;
        background: #121332;
        border: 1.5px solid #0a0b1e;
        display: grid;
        place-items: center;
        box-sizing: border-box;
      }
      .tics-teardrop-img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .tics-teardrop-fallback {
        width: 100%;
        height: 100%;
        display: grid;
        place-items: center;
        color: #f8fafc;
        font-size: 13px;
        font-weight: 700;
        letter-spacing: 0.04em;
        background: linear-gradient(135deg, #1e293b, #0f172a);
      }
      .tics-teardrop-driver-inner {
        color: #fbbf24;
        font-size: 12px;
        font-weight: 800;
        background: #0a0b1e;
      }
      .tics-teardrop-cluster-inner {
        color: #f8fafc;
        font-size: 13px;
        font-weight: 800;
        background: #1e56cd;
      }
      .tics-teardrop-cluster.is-live .tics-teardrop-cluster-inner {
        background: #15803d;
      }
      .tics-teardrop-tail {
        position: relative;
        z-index: 1;
        margin-top: -5px;
        width: 0;
        height: 0;
        border-left: 8px solid transparent;
        border-right: 8px solid transparent;
        border-top: 13px solid var(--pin-ring, #bef264);
      }
      .tics-teardrop.is-selected .tics-teardrop-tail {
        border-left-width: 9px;
        border-right-width: 9px;
        border-top-width: 15px;
      }
      .tics-teardrop-pulse {
        position: absolute;
        bottom: -2px;
        left: 50%;
        width: 16px;
        height: 16px;
        margin-left: -8px;
        border-radius: 999px;
        display: none;
      }
      .tics-teardrop.is-live .tics-teardrop-pulse {
        display: block;
        background: rgba(190,242,100,0.45);
        animation: tics-map-pulse 1.8s ease-out infinite;
      }
      .tics-teardrop.is-selected .tics-teardrop-pulse { display: none; }
      @keyframes tics-map-pulse {
        0% { transform: scale(0.5); opacity: 0.9; }
        70% { transform: scale(2.1); opacity: 0; }
        100% { transform: scale(2.1); opacity: 0; }
      }
`;

const LiveMapStyles = memo(function LiveMapStyles() {
  return <style>{LIVE_MAP_CSS}</style>;
});
