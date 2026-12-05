import { useEffect, useState, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  User,
  Plane,
  Hotel,
  Clock,
  Phone,
  AlertTriangle,
  Car,
  Brain,
  Calendar,
  MapPin,
  Loader2,
  Navigation,
  MessageCircle,
  History,
  Route,
  CheckCircle,
} from 'lucide-react';
import { doc, collection, query, where, onSnapshot, orderBy, limit as firestoreLimit } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseFirestore, getFirebaseFunctions } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { TripDoc, AlertDoc, RecommendationDoc, AssignmentDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import SectionHeader from '../components/ui/SectionHeader';
import EmptyState from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';
import L from 'leaflet';
import iconUrl from 'leaflet/dist/images/marker-icon.png';
import iconRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png';
import shadowUrl from 'leaflet/dist/images/marker-shadow.png';

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({ iconUrl, iconRetinaUrl, shadowUrl });

interface RideRecord {
  id: string;
  pickupLocation: string;
  destination: string;
  distanceMeters?: number;
  durationSeconds?: number;
  driverName?: string;
  operatorName?: string;
  vehicle?: string;
  plateNumber?: string;
  status: string;
  completedAt?: any;
  createdAt?: any;
}

interface HistoryEntry {
  id: string;
  type: string;
  title: string;
  subtitle?: string;
  location?: string;
  timestamp: any;
  order: number;
  rideId?: string;
}

function formatDateTime(iso: string | number | Date | undefined): string {
  if (!iso) return 'N/A';
  try {
    const d = new Date(iso);
    return d.toLocaleString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return String(iso);
  }
}

function formatDuration(sec?: number): string {
  if (!sec) return '—';
  const mins = Math.round(sec / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

function formatDist(meters?: number): string {
  if (!meters) return '—';
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}

function rideStatusBadge(status: string): string {
  if (status === 'completed') return 'badge-green';
  if (status === 'cancelled') return 'badge-red';
  return 'badge-blue';
}

function LiveMap({ assignment }: { assignment: AssignmentDoc & { id: string } }) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.Marker[]>([]);
  const polylineRef = useRef<L.Polyline | null>(null);

  const hasLocation = assignment.currentLat != null && assignment.currentLng != null;
  const hasDest = assignment.destinationLat != null && assignment.destinationLng != null;

  useEffect(() => {
    if (!mapContainerRef.current) return;

    // Clean up previous map instance
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
      markersRef.current = [];
      polylineRef.current = null;
    }

    if (!hasLocation && !hasDest) return;

    const centerLat = assignment.currentLat || assignment.destinationLat || 0;
    const centerLng = assignment.currentLng || assignment.destinationLng || 0;

    const map = L.map(mapContainerRef.current, {
      center: [centerLat, centerLng],
      zoom: 14,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);

    mapRef.current = map;

    const buildSafePopup = (heading: string, body: string) => {
      const container = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = heading;
      container.appendChild(strong);
      container.appendChild(document.createElement('br'));
      container.appendChild(document.createTextNode(body));
      return container;
    };

    // Add destination marker (use != null because Uganda crosses the Equator at lat 0.0)
    if (hasDest && assignment.destinationLat != null && assignment.destinationLng != null) {
      const destLabel =
        typeof assignment.destination === 'string'
          ? assignment.destination
          : assignment.destination?.name || 'Drop-off point';
      const destMarker = L.marker([assignment.destinationLat, assignment.destinationLng], {
        icon: L.divIcon({
          html: `<div style="width: 24px; height: 24px; background: #8B5CF6; border: 4px solid white; border-radius: 50%;"></div>`,
          className: 'custom-marker',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        }),
      }).addTo(map);
      destMarker.bindPopup(buildSafePopup('Destination', destLabel));
      markersRef.current.push(destMarker);
    }

    // Add traveler/driver location marker
    if (hasLocation && assignment.currentLat != null && assignment.currentLng != null) {
      const travelerMarker = L.marker([assignment.currentLat, assignment.currentLng], {
        icon: L.divIcon({
          html: `<div style="width: 24px; height: 24px; background: #3B82F6; border: 4px solid white; border-radius: 50%;"></div>`,
          className: 'custom-marker',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        }),
      }).addTo(map);
      travelerMarker.bindPopup(buildSafePopup('Current Location', assignment.driverName || 'Traveler'));
      markersRef.current.push(travelerMarker);
    }

    // Draw route line if we have both points
    if (
      hasLocation &&
      hasDest &&
      assignment.currentLat != null &&
      assignment.currentLng != null &&
      assignment.destinationLat != null &&
      assignment.destinationLng != null
    ) {
      const routeLine = L.polyline(
        [[assignment.currentLat, assignment.currentLng], [assignment.destinationLat, assignment.destinationLng]],
        {
          color: '#8B5CF6',
          weight: 5,
          opacity: 0.8,
          dashArray: '10, 10',
          lineCap: 'round',
        }
      ).addTo(map);
      polylineRef.current = routeLine;
    }

    // Fit bounds to show all markers
    if (markersRef.current.length > 0) {
      const group = L.featureGroup(markersRef.current);
      if (polylineRef.current) {
        group.addLayer(polylineRef.current);
      }
      map.fitBounds(group.getBounds().pad(0.3));
    }

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markersRef.current = [];
        polylineRef.current = null;
      }
    };
  }, [assignment.currentLat, assignment.currentLng, assignment.destinationLat, assignment.destinationLng, assignment.destination, assignment.driverName, hasLocation, hasDest]);

  if (!hasLocation && !hasDest) return null;

  return (
    <div>
      <div className="relative overflow-hidden  border border-white/10">
        <div ref={mapContainerRef} className="z-0 h-[320px] w-full" />
        <div className="absolute bottom-3 left-3 z-[1000] rounded-full border border-white/10 bg-navy-900/85 px-3 py-1.5 backdrop-blur">
          <span className="flex items-center gap-1.5 font-display text-[10px] uppercase tracking-[0.14em] text-ink">
            <Navigation className="h-3 w-3 text-brand-400" />
            {assignment.status?.replace(/_/g, ' ') || 'Tracking'}
          </span>
        </div>
        {hasLocation && hasDest && (
          <div className="absolute right-3 top-3 z-[1000] rounded-full border border-accent-500/30 bg-navy-900/85 px-3 py-1.5 backdrop-blur">
            <span className="font-display text-[10px] uppercase tracking-[0.14em] text-accent-300">
              {assignment.distanceRemaining != null ? `${(assignment.distanceRemaining / 1000).toFixed(1)} km` : 'En route'}
            </span>
          </div>
        )}
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {hasLocation && (
          <div className="flex items-center gap-2.5  border border-white/[0.06] bg-navy-800/60 p-3">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-brand-500 animate-pulse-dot" />
            <div className="min-w-0">
              <span className="micro-label block">Current</span>
              <span className="truncate text-xs font-medium text-ink">
                {assignment.currentLat?.toFixed(4)}, {assignment.currentLng?.toFixed(4)}
              </span>
            </div>
          </div>
        )}
        {hasDest && (
          <div className="flex items-center gap-2.5  border border-white/[0.06] bg-navy-800/60 p-3">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent-500" />
            <div className="min-w-0">
              <span className="micro-label block">Destination</span>
              <span className="truncate text-xs font-medium text-ink">
                {typeof assignment.destination === 'string'
                  ? assignment.destination
                  : assignment.destination?.name || 'Drop-off point'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function TravelerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [trip, setTrip] = useState<(TripDoc & { id: string }) | null>(null);
  const [alerts, setAlerts] = useState<(AlertDoc & { id: string })[]>([]);
  const [recommendations, setRecommendations] = useState<(RecommendationDoc & { id: string })[]>([]);
  const [assignments, setAssignments] = useState<(AssignmentDoc & { id: string })[]>([]);
  const [rides, setRides] = useState<RideRecord[]>([]);
  const [timeline, setTimeline] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'rides' | 'timeline' | 'map'>('overview');

  const { operator } = useAuthStore();

  useEffect(() => {
    if (!id || !operator?.uid) return;
    const db = getFirebaseFirestore();
    let innerCleanups: (() => void)[] = [];
    const clearInner = () => {
      innerCleanups.forEach((fn) => { try { fn(); } catch {} });
      innerCleanups = [];
    };

    const tripRef = doc(db, 'trips', id);
    const unsubTrip = onSnapshot(tripRef, (snap) => {
      // Prevent listener multiplication leak on repeated trip updates
      clearInner();

      if (snap.exists()) {
        const tripData = { id: snap.id, ...snap.data() } as TripDoc & { id: string };
        setTrip(tripData);

        const userId = tripData.userId;
        if (!userId) {
          setLoading(false);
          return;
        }

        const alertsQ = query(
          collection(db, 'alerts'),
          where('userId', '==', userId),
          where('tripId', '==', snap.id),
          where('active', '==', true),
        );
        innerCleanups.push(
          onSnapshot(alertsQ, (alertsSnap) => {
            setAlerts(alertsSnap.docs.map(d => ({ id: d.id, ...d.data() } as AlertDoc & { id: string })));
          }, () => {}),
        );

        const recsQ = query(
          collection(db, 'recommendations'),
          where('userId', '==', userId),
          where('tripId', '==', snap.id),
        );
        innerCleanups.push(
          onSnapshot(recsQ, (recsSnap) => {
            setRecommendations(recsSnap.docs.map(d => ({ id: d.id, ...d.data() } as RecommendationDoc & { id: string })));
          }, () => {}),
        );

        // Tenant-scoped assignments listener
        const assignQ = operator.role === 'admin'
          ? query(collection(db, 'assignments'), where('tripId', '==', snap.id))
          : query(
              collection(db, 'assignments'),
              where('tripId', '==', snap.id),
              where('operatorId', '==', operator.uid),
            );
        innerCleanups.push(
          onSnapshot(assignQ, (assignSnap) => {
            setAssignments(assignSnap.docs.map(d => ({ id: d.id, ...d.data() } as AssignmentDoc & { id: string })));
          }, () => {}),
        );

        const ridesQ =
          operator.role === 'admin'
            ? query(
                collection(db, 'rides'),
                where('travelerId', '==', userId),
                where('tripId', '==', snap.id),
                orderBy('completedAt', 'desc'),
                firestoreLimit(50),
              )
            : query(
                collection(db, 'rides'),
                where('operatorId', '==', operator.uid),
                where('travelerId', '==', userId),
                where('tripId', '==', snap.id),
                orderBy('completedAt', 'desc'),
                firestoreLimit(50),
              );
        innerCleanups.push(
          onSnapshot(ridesQ, (ridesSnap) => {
            setRides(ridesSnap.docs.map(d => ({ id: d.id, ...d.data() } as RideRecord)));
          }, () => {}),
        );

        const timelineQ = query(
          collection(db, 'tripHistory'),
          where('travelerId', '==', userId),
          where('tripId', '==', snap.id),
          orderBy('order', 'asc'),
          firestoreLimit(100),
        );
        innerCleanups.push(
          onSnapshot(timelineQ, (tlSnap) => {
            setTimeline(tlSnap.docs.map(d => ({ id: d.id, ...d.data() } as HistoryEntry)));
          }, () => {}),
        );
      } else {
        setTrip(null);
      }
      setLoading(false);
    }, (err) => {
      console.error('Error loading trip:', err);
      setLoading(false);
    });

    return () => {
      clearInner();
      unsubTrip();
    };
  }, [id, operator?.uid, operator?.role]);

  const handleAskAI = async () => {
    if (!id) return;
    setAiLoading(true);
    setAiSummary(null);
    try {
      // Real tenant-verified backend workflow replacing the fake client-side template
      const briefingFn = httpsCallable(getFirebaseFunctions(), 'operatorTripBriefing');
      const res = await briefingFn({ tripId: id });
      const data = res.data as { briefing?: string; source?: string };
      setAiSummary(data?.briefing || 'No operational briefing available.');
    } catch (err: any) {
      console.error('Operational briefing failed:', err);
      setAiSummary(err?.message || 'Unable to load backend operational briefing. Please try again.');
    } finally {
      setAiLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading traveler">
        <Skeleton className="h-4 w-16" />
        <div className="space-y-3">
          <Skeleton className="h-8 w-72 max-w-full" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="grid grid-cols-1 gap-px overflow-hidden  border border-white/[0.07] bg-navy-700 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2 bg-navy-700 p-5">
              <Skeleton className="h-2.5 w-16" />
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-24" />
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-9 w-28 rounded-full" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="card space-y-3">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-16 w-full " />
              <Skeleton className="h-16 w-full " />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!trip) {
    return (
      <div className="space-y-6">
        <button onClick={() => navigate(-1)} className="inline-flex items-center gap-2 text-sm text-ink-muted transition-colors hover:text-ink">
          <ArrowLeft className="w-4 h-4" /> Back
        </button>
        <EmptyState
          icon={Plane}
          title="Trip not found"
          description="This trip may have been removed or you no longer have access to it."
          action={<Link to="/dashboard" className="btn-primary">Back to dashboard</Link>}
        />
      </div>
    );
  }

  const actAssign = assignments.find(a => a.status !== 'cancelled' && a.status !== 'completed');
  const trackableAssign = assignments.find(a =>
    // Include all active canonical and legacy ride statuses for live tracking
    [
      'assigned',
      'en_route',
      'driver_en_route',
      'arrived',
      'driver_arrived',
      'ride_started',
      'in_progress',
      'near_destination',
    ].includes(a.status)
  );
  const showMap = trackableAssign != null && (trackableAssign.currentLat != null || trackableAssign.destinationLat != null);

  const tabs = [
    { key: 'overview' as const, label: 'Overview', icon: User, count: undefined as number | undefined },
    { key: 'rides' as const, label: 'Ride history', icon: History, count: rides.length },
    { key: 'timeline' as const, label: 'Timeline', icon: Route, count: timeline.length },
    { key: 'map' as const, label: 'Map', icon: Navigation, count: undefined },
  ];

  const tripStatusBadge =
    trip.status === 'active' || trip.status === 'airborne'
      ? 'badge-yellow'
      : trip.status === 'completed'
        ? 'badge-green'
        : trip.status === 'canceled'
          ? 'badge-red'
          : 'badge-blue';

  const monitoringBadge =
    trip.monitoringStatus === 'on_track'
      ? 'badge-green'
      : trip.monitoringStatus === 'at_risk'
        ? 'badge-yellow'
        : 'badge-gray';

  return (
    <div className="space-y-6">
      <button onClick={() => navigate(-1)} className="inline-flex items-center gap-2 text-sm text-ink-muted transition-colors hover:text-ink">
        <ArrowLeft className="w-4 h-4" /> Back
      </button>

      <PageHeader
        icon={Plane}
        eyebrow={`${trip.flightNumber || 'Flight TBD'} · ${trip.airline || 'Airline TBD'}`}
        title={trip.title}
        description={`${trip.from} → ${trip.to} · Departs ${formatDateTime(trip.departureTime)}`}
        actions={
          <>
            {trip.monitoringEnabled && (
              <span className={`badge ${monitoringBadge}`}>
                {trip.monitoringStatus === 'on_track' ? 'On track' : trip.monitoringStatus === 'at_risk' ? 'At risk' : 'Unknown'}
              </span>
            )}
            <span className={`badge ${tripStatusBadge}`}>{trip.status || 'upcoming'}</span>
            {!actAssign && (
              <Link to={'/assignments/new/' + id} className="btn-primary">
                <Car className="w-4 h-4" /> Assign pickup
              </Link>
            )}
          </>
        }
      />

      {/* Journey strip */}
      <div className="panel grid grid-cols-1 gap-px overflow-hidden !p-0 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex items-start gap-3 bg-navy-700/40 p-5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center  border border-brand-500/25 bg-brand-500/10 text-brand-300">
            <Plane className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="micro-label">Flight</p>
            <p className="mt-1 truncate text-sm font-medium text-ink">{trip.flightNumber || 'Not provided'}</p>
            <p className="truncate text-xs text-ink-subtle">{trip.airline || 'Airline TBD'}</p>
          </div>
        </div>
        <div className="flex items-start gap-3 bg-navy-700/40 p-5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center  border border-warning-500/25 bg-warning-500/10 text-warning-400">
            <Clock className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="micro-label">Arrival</p>
            <p className="mt-1 truncate text-sm font-medium text-ink">{formatDateTime(trip.arrivalTime)}</p>
            <p className="truncate text-xs text-ink-subtle">{trip.to}</p>
          </div>
        </div>
        <div className="flex items-start gap-3 bg-navy-700/40 p-5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center  border border-accent-500/25 bg-accent-500/10 text-accent-400">
            <Hotel className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="micro-label">Hotel</p>
            <p className="mt-1 truncate text-sm font-medium text-ink">{trip.hotels?.[0]?.name || 'Not provided'}</p>
            <p className="truncate text-xs text-ink-subtle">{trip.hotels?.length ? `${trip.hotels.length} stay${trip.hotels.length !== 1 ? 's' : ''} planned` : 'No stay yet'}</p>
          </div>
        </div>
        <div className="flex items-start gap-3 bg-navy-700/40 p-5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center  border border-success-500/25 bg-success-500/10 text-success-400">
            <Car className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="micro-label">Last mile</p>
            <p className="mt-1 truncate text-sm font-medium capitalize text-ink">{(trip.lastMileStatus || actAssign?.status || 'not scheduled').replace(/_/g, ' ')}</p>
            <p className="truncate text-xs text-ink-subtle">{actAssign ? actAssign.driverName : 'No driver assigned'}</p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="inline-flex max-w-full flex-nowrap gap-1 overflow-x-auto border border-white/[0.07] bg-navy-800/60 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map(tab => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              aria-pressed={isActive}
              className={`flex shrink-0 items-center gap-2 px-4 py-2 text-sm font-medium transition-all ${
                isActive ? 'bg-brand-500/15 text-brand-300 ring-1 ring-inset ring-brand-500/40' : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
              {tab.count !== undefined && (
                <span className={`rounded-full px-1.5 py-0.5 font-display text-[10px] ${isActive ? 'bg-brand-500/20 text-brand-200' : 'bg-white/5 text-ink-subtle'}`}>
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW TAB */}
      {activeTab === 'overview' && (
        <>
          {/* Live Tracking Map */}
          {showMap && trackableAssign && (
            <div className="panel">
              <SectionHeader
                title="Live tracking"
                action={<span className="badge badge-yellow"><span className="h-1.5 w-1.5 rounded-full bg-warning-400 animate-pulse-dot" />Live</span>}
              />
              <LiveMap assignment={trackableAssign} />
            </div>
          )}

          {/* Quick Map Access Button */}
          {!showMap && actAssign && (
            <div className="panel flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="section-title">Tracking map</h2>
                <p className="mt-1 text-sm text-ink-muted">The map activates automatically when the driver starts the ride.</p>
              </div>
              <span className="badge badge-gray">Waiting</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="panel">
              <SectionHeader title="Trip details" />
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className=" border border-white/[0.06] bg-navy-800/50 p-4">
                  <dt className="micro-label">Departure</dt>
                  <dd className="mt-1.5 text-sm font-medium text-ink">{formatDateTime(trip.departureTime)}</dd>
                </div>
                <div className=" border border-white/[0.06] bg-navy-800/50 p-4">
                  <dt className="micro-label">Arrival</dt>
                  <dd className="mt-1.5 text-sm font-medium text-ink">{formatDateTime(trip.arrivalTime)}</dd>
                </div>
                <div className=" border border-white/[0.06] bg-navy-800/50 p-4 sm:col-span-2">
                  <dt className="micro-label">Route</dt>
                  <dd className="mt-1.5 flex items-center gap-2 text-sm font-medium text-ink">
                    <MapPin className="h-3.5 w-3.5 text-ink-subtle" />
                    {trip.from} <span className="text-ink-subtle">→</span> {trip.to}
                  </dd>
                </div>
                {trip.hotels && trip.hotels.length > 0 && (
                  <div className=" border border-white/[0.06] bg-navy-800/50 p-4 sm:col-span-2">
                    <dt className="micro-label">Hotel</dt>
                    <dd className="mt-1.5 flex items-center gap-2 text-sm font-medium text-ink">
                      <Hotel className="h-3.5 w-3.5 text-ink-subtle" /> {trip.hotels[0].name || 'Not provided'}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            {/* Current Assignment */}
            <div className="panel">
              <SectionHeader
                title="Current ride"
                action={
                  !actAssign ? (
                    <button onClick={() => navigate('/assignments/new/' + id)} className="btn-primary text-xs">
                      Assign driver
                    </button>
                  ) : (
                    <span className="badge badge-blue">{actAssign.status.replace(/_/g, ' ')}</span>
                  )
                }
              />
              {actAssign ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-3  border border-brand-500/20 bg-brand-500/[0.07] p-4">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy-800 text-brand-300">
                      <User className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{actAssign.driverName}</p>
                      <p className="truncate text-xs text-ink-subtle">{actAssign.vehicle} · {actAssign.plateNumber}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {actAssign.driverPhone && (
                      <>
                        <a href={`tel:${actAssign.driverPhone}`} className="btn-glass flex-1 text-xs">
                          <Phone className="h-3.5 w-3.5" /> Call
                        </a>
                        <a
                          href={`https://wa.me/${actAssign.driverPhone.replace(/[^\d]/g, '')}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-glass flex-1 text-xs"
                        >
                          <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                        </a>
                      </>
                    )}
                    <Link to="/live" className="btn-glass flex-1 text-xs">
                      <Navigation className="h-3.5 w-3.5" /> Operations
                    </Link>
                  </div>
                  <div className=" border border-white/[0.06] bg-navy-800/50 p-4">
                    <p className="micro-label">Pickup ETA</p>
                    <p className="mt-1.5 text-sm font-medium text-ink">{actAssign.eta ? formatDateTime(actAssign.eta) : 'Not set'}</p>
                    {actAssign.notes && <p className="mt-2 text-xs text-ink-muted">{actAssign.notes}</p>}
                  </div>
                </div>
              ) : (
                <EmptyState icon={Car} title="No active ride" description="Assign a driver to prepare the airport pickup." className="!py-8" />
              )}
            </div>
          </div>

          {/* Alerts */}
          {alerts.length > 0 && (
            <div className="panel border-danger-500/20">
              <SectionHeader
                title="Active alerts"
                caption={`${alerts.length} open`}
                action={<span className="badge badge-red"><AlertTriangle className="h-3 w-3" />Attention</span>}
              />
              <div className="space-y-2.5">
                {alerts.map((a) => (
                  <div key={a.id} className="flex items-start gap-3  border border-danger-500/15 bg-danger-500/[0.06] p-4">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger-400" />
                    <div className="min-w-0">
                      <p className="text-sm text-ink">{a.explanation}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-subtle">
                        <span className={`badge ${a.severity === 'critical' ? 'badge-red' : a.severity === 'warning' ? 'badge-yellow' : 'badge-blue'}`}>{a.severity}</span>
                        <span>Risk {a.riskScore}/100</span>
                        <span className="text-ink-subtle/70">·</span>
                        <span>{a.type.replace(/_/g, ' ')}</span>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* AI Intelligence */}
          <div className="panel">
            <SectionHeader
              title="AI travel intelligence"
              caption="Generated from this trip's signals"
              action={
                <button onClick={handleAskAI} disabled={aiLoading} className="btn-secondary text-xs">
                  {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Brain className="h-3.5 w-3.5" />}
                  {aiLoading ? 'Analyzing…' : 'Ask AI'}
                </button>
              }
            />
            <div className="mb-3 flex items-center gap-2">
              <span className="badge badge-purple">AI suggestion</span>
              <span className="text-xs text-ink-subtle">Review before acting — not a confirmed booking.</span>
            </div>
            {aiSummary ? (
              <div className=" border border-white/[0.06] bg-navy-800/60 p-4">
                <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink-muted">{aiSummary}</pre>
              </div>
            ) : (
              <p className=" border border-dashed border-white/10 bg-navy-800/30 px-4 py-6 text-center text-sm text-ink-subtle">
                Select “Ask AI” for a summary of alerts, rides, and timeline activity.
              </p>
            )}
          </div>
        </>
      )}

      {/* MAP TAB */}
      {activeTab === 'map' && (
        <div className="panel">
          <SectionHeader
            title="Journey map"
            action={trackableAssign ? <span className="badge badge-yellow"><span className="h-1.5 w-1.5 rounded-full bg-warning-400 animate-pulse-dot" />Live</span> : undefined}
          />
          {trackableAssign ? (
            <LiveMap assignment={trackableAssign} />
          ) : (
            <EmptyState
              icon={MapPin}
              title="No active journey"
              description="The map appears once a driver is assigned and the ride begins."
              action={<Link to="/live" className="btn-secondary">Open live operations</Link>}
            />
          )}
        </div>
      )}

      {/* RIDE HISTORY TAB */}
      {activeTab === 'rides' && (
        <div className="panel">
          <SectionHeader title="Ride history" caption={`${rides.length} ride${rides.length !== 1 ? 's' : ''}`} />
          {rides.length === 0 ? (
            <EmptyState icon={Car} title="No rides completed yet" description="Completed airport transfers for this trip will appear here." />
          ) : (
            <div className="space-y-2.5">
              {rides.map((ride) => (
                <div key={ride.id} className=" border border-white/[0.06] bg-navy-800/50 p-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">
                        {ride.pickupLocation} → {ride.destination}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
                        <span className="flex items-center gap-1"><Route className="h-3 w-3 text-ink-subtle" />{formatDist(ride.distanceMeters)}</span>
                        <span className="flex items-center gap-1"><Clock className="h-3 w-3 text-ink-subtle" />{formatDuration(ride.durationSeconds)}</span>
                        {ride.driverName && <span>Driver: {ride.driverName}</span>}
                        {ride.vehicle && <span>{ride.vehicle}{ride.plateNumber ? ` (${ride.plateNumber})` : ''}</span>}
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <span className={`badge ${rideStatusBadge(ride.status)}`}>{ride.status}</span>
                        {ride.completedAt && (
                          <span className="text-xs text-ink-subtle">
                            {ride.completedAt?.toDate
                              ? new Date(ride.completedAt.toDate()).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric' })
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TRIP TIMELINE TAB */}
      {activeTab === 'timeline' && (
        <div className="panel">
          <SectionHeader title="Trip timeline" caption={`${timeline.length} entr${timeline.length === 1 ? 'y' : 'ies'}`} />
          {timeline.length === 0 ? (
            <EmptyState icon={Route} title="No timeline entries yet" description="Activity will appear here as the trip progresses." />
          ) : (
            <div className="relative">
              <div className="absolute bottom-2 left-[15px] top-2 w-px bg-white/10" />
              <div className="space-y-3">
                {timeline.map((entry) => {
                  const tone =
                    entry.type === 'ride' ? 'border-brand-500/30 bg-brand-500/15 text-brand-300' :
                      entry.type === 'flight_arrival' ? 'border-brand-500/30 bg-brand-500/15 text-brand-300' :
                        entry.type === 'hotel_checkin' ? 'border-warning-500/30 bg-warning-500/15 text-warning-400' :
                          entry.type === 'attraction' ? 'border-accent-500/30 bg-accent-500/15 text-accent-400' :
                            entry.type === 'meal' ? 'border-warning-500/30 bg-warning-500/15 text-warning-400' :
                              'border-white/15 bg-white/5 text-ink-subtle';

                  return (
                    <div key={entry.id} className="relative pl-10">
                      <span className={`absolute left-2.5 top-3 h-3 w-3 rounded-full border-2 border-navy-900 ${tone}`} />
                      <div className=" border border-white/[0.06] bg-navy-800/50 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-medium text-ink">{entry.title}</p>
                          {entry.timestamp && (
                            <p className="text-xs text-ink-subtle">
                              {entry.timestamp?.toDate
                                ? new Date(entry.timestamp.toDate()).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
                                : ''}
                            </p>
                          )}
                        </div>
                        {entry.subtitle && <p className="mt-0.5 text-xs text-ink-muted">{entry.subtitle}</p>}
                        {entry.location && (
                          <p className="mt-1.5 flex items-center gap-1 text-xs text-ink-subtle">
                            <MapPin className="h-3 w-3" /> {entry.location}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Recommendations */}
      {recommendations.length > 0 && (
        <div className="panel">
          <SectionHeader
            title="Recommendations"
            action={<span className="badge badge-purple"><CheckCircle className="h-3 w-3" />AI suggestion</span>}
          />
          <div className="space-y-2.5">
            {recommendations.map((r) => (
              <div key={r.id} className=" border border-accent-500/15 bg-accent-500/[0.06] p-4">
                <p className="text-sm font-medium text-ink">{r.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">{r.message}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
