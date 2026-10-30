import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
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
} from 'lucide-react';
import { collection, query, where, onSnapshot, doc, getDoc, getDocs } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import L from 'leaflet';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';

// Fix Leaflet default icon issue with bundlers
import iconUrl from 'leaflet/dist/images/marker-icon.png';
import iconRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png';
import shadowUrl from 'leaflet/dist/images/marker-shadow.png';

delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({ iconUrl, iconRetinaUrl, shadowUrl });

interface LiveTraveler {
  travelerId: string;
  travelerName?: string;
  tripId: string;
  currentLat?: number;
  currentLng?: number;
  heading?: number;
  speed?: number;
  lastUpdate?: string;
  online: boolean;
  driverName?: string;
  destination?: string;
  rideStatus?: string;
  phone?: string;
}

const LEGEND = [
  { label: 'Live', color: 'bg-success-500' },
  { label: 'En route', color: 'bg-accent-500' },
  { label: 'Near destination', color: 'bg-warning-500' },
  { label: 'Arrived', color: 'bg-brand-500' },
];

function markerColor(status?: string): string {
  if (status === 'ride_started' || status === 'en_route') return '#22C55E';
  if (status === 'near_destination') return '#F59E0B';
  if (status === 'arrived' || status === 'driver_arrived') return '#3B82F6';
  return '#8B5CF6';
}

function statusBadgeClass(status?: string): string | null {
  if (!status || status === 'none') return null;
  if (['ride_started', 'en_route'].includes(status)) return 'badge-green';
  if (status === 'near_destination') return 'badge-yellow';
  if (status === 'arrived' || status === 'driver_arrived') return 'badge-blue';
  return 'badge-gray';
}

export default function LiveMapPage() {
  const { operator } = useAuthStore();
  const [travelers, setTravelers] = useState<LiveTraveler[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTraveler, setSelectedTraveler] = useState<LiveTraveler | null>(null);
  const [stats, setStats] = useState({ active: 0, online: 0, inRide: 0 });
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const mapContainerRef = useRef<HTMLDivElement>(null);

  // Store polylines for tracking routes
  const polylinesRef = useRef<Map<string, L.Polyline>>(new Map());

  // Initialize Leaflet map
  useEffect(() => {
    if (mapContainerRef.current && !mapRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: [0.3136, 32.5811], // Default: Kampala, Uganda
        zoom: 8,
        zoomControl: true,
      });

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);

      mapRef.current = map;
    }

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  function updateMapMarkers(travelersList: LiveTraveler[]) {
    const map = mapRef.current;
    if (!map) return;

    // Remove markers that are no longer present
    const currentIds = new Set(travelersList.map((t) => t.travelerId));
    markersRef.current.forEach((marker, id) => {
      if (!currentIds.has(id)) {
        map.removeLayer(marker);
        markersRef.current.delete(id);
      }
    });

    // Remove polylines that are no longer present
    polylinesRef.current.forEach((polyline, id) => {
      if (!currentIds.has(id)) {
        map.removeLayer(polyline);
        polylinesRef.current.delete(id);
      }
    });

    // Add/update markers and draw tracking lines
    const travelersWithLoc = travelersList.filter((t) => t.currentLat && t.currentLng);
    travelersWithLoc.forEach((traveler) => {
      const id = traveler.travelerId;
      const lat = traveler.currentLat!;
      const lng = traveler.currentLng!;

      const statusColor = markerColor(traveler.rideStatus);
      const markerHtml = `<div style="
        width: 24px; height: 24px;
        background: ${statusColor};
        border: 3px solid white;
        border-radius: 50%;
        box-shadow: 0 2px 8px rgba(0,0,0,0.4);
        cursor: pointer;
      "></div>`;

      const icon = L.divIcon({
        html: markerHtml,
        className: 'custom-marker',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      const popupHtml = `
        <div style="font-family: sans-serif; min-width: 180px;">
          <strong>${traveler.travelerName || 'Traveler'}</strong><br/>
          ${traveler.driverName ? `Driver: ${traveler.driverName}<br/>` : ''}
          ${traveler.destination ? `Destination: ${traveler.destination}<br/>` : ''}
          ${traveler.speed != null ? `Speed: ${(traveler.speed * 3.6).toFixed(0)} km/h<br/>` : ''}
          <span style="color:${traveler.online ? '#22C55E' : '#94A3B8'}">${traveler.online ? '● Live' : '○ Offline'}</span>
        </div>
      `;

      if (markersRef.current.has(id)) {
        const existing = markersRef.current.get(id)!;
        existing.setLatLng([lat, lng]);
        existing.setIcon(icon);
        existing.setPopupContent(popupHtml);
      } else {
        const marker = L.marker([lat, lng], { icon }).addTo(map).bindPopup(popupHtml);
        markersRef.current.set(id, marker);

        marker.on('click', () => {
          const match = travelersList.find((t) => t.travelerId === traveler.travelerId);
          if (match) setSelectedTraveler(match);
        });
      }

      // Track polyline anchor for each traveler (coords updated in place)
      if (polylinesRef.current.has(id)) {
        polylinesRef.current.get(id)!.setLatLngs([[lat, lng]]);
      }
    });

    // Fit map bounds to show all markers
    if (travelersWithLoc.length > 0) {
      const group = L.featureGroup(Array.from(markersRef.current.values()));
      map.fitBounds(group.getBounds().pad(0.2));
    }
  }

  // Fetch traveler data
  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();

    // Get all travelerOperators for this operator
    const q = query(
      collection(db, 'travelerOperators'),
      where('operatorId', '==', operator.uid),
      where('active', '==', true)
    );

    const unsub = onSnapshot(q, async (snap) => {
      const items: LiveTraveler[] = [];
      let activeCount = 0;
      let onlineCount = 0;
      let inRideCount = 0;

      for (const docSnap of snap.docs) {
        const data = docSnap.data();
        const travelerId = data.travelerId || '';
        const tripId = data.tripId || '';

        const traveler: LiveTraveler = {
          travelerId,
          tripId,
          travelerName: data.travelerName || travelerId.slice(0, 8) || 'Unknown',
          online: false,
          rideStatus: 'none',
        };

        // Get traveler location from travelerLocations (last known GPS)
        try {
          const locDoc = await getDoc(doc(db, 'travelerLocations', travelerId));
          if (locDoc.exists()) {
            const loc = locDoc.data();
            traveler.currentLat = loc.lat;
            traveler.currentLng = loc.lng;
            traveler.heading = loc.heading;
            traveler.speed = loc.speed;
            const ts = loc.timestamp?.toMillis?.() || 0;
            traveler.online = Date.now() - ts < 300000; // 5 min threshold
            traveler.lastUpdate = ts ? new Date(ts).toLocaleTimeString() : 'N/A';
          }
        } catch {}

        // If no live GPS location, try to get trip destination as fallback location
        if (!traveler.currentLat && tripId) {
          try {
            const tripSnap = await getDoc(doc(db, 'trips', tripId));
            if (tripSnap.exists()) {
              const trip = tripSnap.data();
              if (trip.destinationAirport?.lat && trip.destinationAirport?.lng) {
                traveler.currentLat = trip.destinationAirport.lat;
                traveler.currentLng = trip.destinationAirport.lng;
              }
            }
          } catch {}
        }

        // Get latest assignment for this traveler + trip
        try {
          const assignQ = query(
            collection(db, 'assignments'),
            where('travelerId', '==', travelerId),
            where('tripId', '==', tripId)
          );
          const assignSnap = await getDocs(assignQ);
          if (!assignSnap.empty) {
            const assign = assignSnap.docs[0].data();
            traveler.driverName = assign.driverName;
            traveler.destination = assign.destination || assign.pickupLocation;
            traveler.rideStatus = assign.status;
            traveler.phone = assign.driverPhone || assign.phone;
          }
        } catch {}

        activeCount++;
        if (traveler.online) onlineCount++;
        if (
          traveler.rideStatus &&
          traveler.rideStatus !== 'none' &&
          traveler.rideStatus !== 'completed'
        )
          inRideCount++;

        items.push(traveler);
      }

      setTravelers(items);
      setStats({ active: activeCount, online: onlineCount, inRide: inRideCount });
      setLoading(false);

      // Update map markers
      updateMapMarkers(items);
    });

    return () => unsub();
  }, [operator?.uid]);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={MapIcon}
        eyebrow="Live tracking"
        title="Live Map"
        description="Real-time positions of travelers assigned to your operation."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className={stats.online > 0 ? 'badge-green' : 'badge-gray'}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${stats.online > 0 ? 'animate-pulse-dot bg-success-400' : 'bg-ink-subtle'}`}
              />
              {stats.online} online
            </span>
            <span className="badge-blue">{stats.inRide} in ride</span>
            <span className="badge-gray">{stats.active} active</span>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* Map */}
        <div className="relative overflow-hidden rounded-2xl border border-white/[0.07] bg-navy-800 shadow-card">
          <div
            ref={mapContainerRef}
            className="z-0 h-[420px] w-full sm:h-[480px] xl:h-[calc(100vh-250px)] xl:min-h-[540px]"
          />
          {loading && (
            <div className="absolute inset-0 z-[500] flex items-center justify-center bg-navy-900/60 backdrop-blur-[2px]">
              <span className="flex items-center gap-2 rounded-full border border-white/10 bg-navy-900/90 px-4 py-2 text-xs font-medium text-ink-muted">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-brand-400" />
                Locating travelers…
              </span>
            </div>
          )}
          {!loading && travelers.length === 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-6 z-[500] flex justify-center">
              <span className="rounded-full border border-white/10 bg-navy-900/90 px-4 py-2 text-xs text-ink-muted shadow-raised backdrop-blur">
                No traveler positions yet — markers appear once a trip is active.
              </span>
            </div>
          )}
          <div className="pointer-events-none absolute right-3 top-3 z-[400] flex max-w-[calc(100%-4.5rem)] flex-wrap items-center justify-end gap-x-3 gap-y-1 rounded-xl border border-white/10 bg-navy-900/85 px-3 py-1.5 shadow-raised backdrop-blur">
            {LEGEND.map(({ label, color }) => (
              <span
                key={label}
                className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-ink-muted"
              >
                <span className={`h-2 w-2 rounded-full ${color}`} />
                {label}
              </span>
            ))}
          </div>
        </div>

        {/* Side panel */}
        <aside className="flex min-w-0 flex-col gap-4">
          {selectedTraveler && (
            <div className="card animate-fade-up">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="micro-label mb-1">Selected traveler</p>
                  <h3 className="truncate text-lg font-semibold tracking-tight text-ink">
                    {selectedTraveler.travelerName}
                  </h3>
                </div>
                <button
                  onClick={() => setSelectedTraveler(null)}
                  aria-label="Clear selection"
                  className="rounded-full p-1.5 text-ink-subtle transition-colors hover:bg-white/[0.06] hover:text-ink"
                >
                  <XCircle className="h-4 w-4" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={
                    selectedTraveler.online
                      ? 'inline-flex items-center gap-1.5 rounded-md bg-success-500/10 px-2 py-0.5 text-[11px] font-medium text-success-400'
                      : 'badge-gray'
                  }
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${selectedTraveler.online ? 'animate-pulse-dot bg-success-400' : 'bg-ink-subtle'}`}
                  />
                  {selectedTraveler.online ? 'Live' : 'Offline'}
                </span>
                {statusBadgeClass(selectedTraveler.rideStatus) && (
                  <span className={statusBadgeClass(selectedTraveler.rideStatus)!}>
                    {selectedTraveler.rideStatus!.replace(/_/g, ' ')}
                  </span>
                )}
              </div>

              <div className="mt-4 space-y-2.5 text-sm">
                {selectedTraveler.driverName && (
                  <p className="flex items-center gap-2.5 text-ink-muted">
                    <Car className="h-4 w-4 shrink-0 text-brand-300" />
                    {selectedTraveler.driverName}
                  </p>
                )}
                {selectedTraveler.destination && (
                  <p className="flex items-center gap-2.5 text-ink-muted">
                    <MapPin className="h-4 w-4 shrink-0 text-accent-400" />
                    <span className="truncate">{selectedTraveler.destination}</span>
                  </p>
                )}
                {selectedTraveler.currentLat != null && (
                  <p className="flex items-center gap-2.5 text-xs font-data text-ink-subtle">
                    <Navigation className="h-4 w-4 shrink-0" />
                    {selectedTraveler.currentLat.toFixed(4)}, {selectedTraveler.currentLng?.toFixed(4)}
                  </p>
                )}
                {selectedTraveler.speed != null && (
                  <p className="flex items-center gap-2.5 text-ink-muted">
                    <RefreshCw className="h-4 w-4 shrink-0 text-ink-subtle" />
                    {(selectedTraveler.speed * 3.6).toFixed(1)} km/h
                  </p>
                )}
                {selectedTraveler.lastUpdate && (
                  <p className="flex items-center gap-2.5 text-xs text-ink-subtle">
                    <Clock className="h-4 w-4 shrink-0" />
                    Updated {selectedTraveler.lastUpdate}
                  </p>
                )}
              </div>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-white/[0.06] pt-4">
                <Link
                  to={`/travelers/${selectedTraveler.tripId}`}
                  className="btn-secondary flex-1 px-3 py-2 text-xs"
                >
                  View trip
                </Link>
                {selectedTraveler.phone && (
                  <a
                    href={`tel:${selectedTraveler.phone}`}
                    className="btn-secondary px-3 py-2 text-xs"
                    aria-label="Call driver"
                  >
                    <Phone className="h-3.5 w-3.5" /> Call
                  </a>
                )}
                {selectedTraveler.phone && (
                  <a
                    href={`https://wa.me/${selectedTraveler.phone.replace(/[^\d]/g, '')}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Message driver on WhatsApp"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-success-500/25 bg-success-500/10 px-3 py-2 text-xs font-medium text-success-400 transition-colors hover:bg-success-500/20"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                  </a>
                )}
              </div>
            </div>
          )}

          <div className="card flex min-h-0 flex-1 flex-col">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="section-title text-base">All travelers</h2>
              <span className="text-xs tabular-nums text-ink-subtle">{travelers.length}</span>
            </div>

            {loading ? (
              <div className="space-y-2" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-3 rounded-xl p-2.5">
                    <Skeleton className="h-9 w-9 rounded-full" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-3 w-2/3" />
                      <Skeleton className="h-2.5 w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            ) : travelers.length === 0 ? (
              <EmptyState
                icon={Users}
                title="No travelers assigned"
                description="Travelers assigned to your operation will appear here."
                className="border-0 bg-transparent px-2 py-8"
              />
            ) : (
              <div
                className="-mr-1 max-h-[420px] space-y-1 overflow-y-auto pr-1 xl:max-h-[calc(100vh-430px)]"
                aria-label="Travelers on the live map"
              >
                {travelers.map((traveler) => {
                  const isSelected = selectedTraveler?.travelerId === traveler.travelerId;
                  const badge = statusBadgeClass(traveler.rideStatus);
                  return (
                    <button
                      key={traveler.travelerId}
                      onClick={() => setSelectedTraveler(isSelected ? null : traveler)}
                      aria-pressed={isSelected}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border p-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-brand-500/40 bg-brand-500/10'
                          : 'border-transparent hover:border-white/[0.08] hover:bg-white/[0.03]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-navy-800">
                          <Users className="h-4 w-4 text-ink-subtle" />
                          {traveler.online && (
                            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-navy-700 bg-success-500" />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-ink">
                            {traveler.travelerName}
                          </span>
                          <span className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-ink-subtle">
                            <MapPin className="h-3 w-3 shrink-0" />
                            {traveler.currentLat != null
                              ? `${traveler.currentLat.toFixed(3)}, ${traveler.currentLng?.toFixed(3)}`
                              : 'No location'}
                          </span>
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        {badge && (
                          <span className={badge}>{traveler.rideStatus!.replace(/_/g, ' ')}</span>
                        )}
                        <span
                          className={`text-[9px] font-medium uppercase tracking-[0.12em] ${
                            traveler.online ? 'text-success-400' : 'text-ink-subtle'
                          }`}
                        >
                          {traveler.online ? '● Live' : '○ Offline'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <p className="mt-3 flex items-center gap-1.5 border-t border-white/[0.06] pt-3 text-[11px] text-ink-subtle">
              <Radio className="h-3 w-3 shrink-0" />
              Positions update from the traveler app's GPS signal.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
