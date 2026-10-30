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
  Loader2,
  XCircle,
} from 'lucide-react';
import { collection, query, where, onSnapshot, doc, getDoc, getDocs } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import L from 'leaflet';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';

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

export default function LiveMapPage() {
  const { operator } = useAuthStore();
  const [travelers, setTravelers] = useState<LiveTraveler[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTraveler, setSelectedTraveler] = useState<LiveTraveler | null>(null);
  const [stats, setStats] = useState({ active: 0, online: 0, inRide: 0 });
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const mapContainerRef = useRef<HTMLDivElement>(null);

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

  // Store polylines for tracking routes
  const polylinesRef = useRef<Map<string, L.Polyline>>(new Map());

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
            traveler.online = (Date.now() - ts) < 300000; // 5 min threshold
            traveler.lastUpdate = ts ? new Date(ts).toLocaleTimeString() : 'N/A';
          }
        } catch {}

        // If no live GPS location, try to get trip destination as fallback location
        if (!traveler.currentLat && tripId) {
          try {
            const tripSnap = await getDoc(doc(db, 'trips', tripId));
            if (tripSnap.exists()) {
              const trip = tripSnap.data();
              // Try destination airport coordinates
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
        if (traveler.rideStatus && traveler.rideStatus !== 'none' && traveler.rideStatus !== 'completed') inRideCount++;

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

  function updateMapMarkers(travelersList: LiveTraveler[]) {
    const map = mapRef.current;
    if (!map) return;

    // Remove markers that are no longer present
    const currentIds = new Set(travelersList.map(t => t.travelerId));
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
    const travelersWithLoc = travelersList.filter(t => t.currentLat && t.currentLng);
    travelersWithLoc.forEach((traveler) => {
      const id = traveler.travelerId;
      const lat = traveler.currentLat!;
      const lng = traveler.currentLng!;

      const statusColor = traveler.rideStatus === 'ride_started' || traveler.rideStatus === 'en_route'
        ? '#22C55E'
        : traveler.rideStatus === 'near_destination'
          ? '#F59E0B'
          : traveler.rideStatus === 'arrived'
            ? '#3B82F6'
            : '#8B5CF6';

      const markerHtml = `<div style="
        width: 24px; height: 24px;
        background: ${statusColor};
        border: 3px solid white;
        border-radius: 50%;
        cursor: pointer;
      "></div>`;

      const icon = L.divIcon({
        html: markerHtml,
        className: 'custom-marker',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      if (markersRef.current.has(id)) {
        const existing = markersRef.current.get(id)!;
        existing.setLatLng([lat, lng]);
        existing.setIcon(icon);
        existing.setPopupContent(`
          <div style="font-family: sans-serif; min-width: 180px;">
            <strong>${traveler.travelerName || 'Traveler'}</strong><br/>
            ${traveler.driverName ? `Driver: ${traveler.driverName}<br/>` : ''}
            ${traveler.destination ? `Destination: ${traveler.destination}<br/>` : ''}
            ${traveler.speed != null ? `Speed: ${(traveler.speed * 3.6).toFixed(0)} km/h<br/>` : ''}
            <span style="color:${traveler.online ? '#22C55E' : '#94A3B8'}">${traveler.online ? '● Live' : '○ Offline'}</span>
          </div>
        `);
      } else {
        const marker = L.marker([lat, lng], { icon })
          .addTo(map)
          .bindPopup(`
            <div style="font-family: sans-serif; min-width: 180px;">
              <strong>${traveler.travelerName || 'Traveler'}</strong><br/>
              ${traveler.driverName ? `Driver: ${traveler.driverName}<br/>` : ''}
              ${traveler.destination ? `Destination: ${traveler.destination}<br/>` : ''}
              ${traveler.speed != null ? `Speed: ${(traveler.speed * 3.6).toFixed(0)} km/h<br/>` : ''}
              <span style="color:${traveler.online ? '#22C55E' : '#94A3B8'}">${traveler.online ? '● Live' : '○ Offline'}</span>
            </div>
          `);
        markersRef.current.set(id, marker);

        marker.on('click', () => {
          const match = travelersList.find((t) => t.travelerId === traveler.travelerId);
          if (match) setSelectedTraveler(match);
        });
      }

      // Draw tracking polyline from traveler to destination if both exist
      if (traveler.currentLat && traveler.currentLng) {
        const polylineCoords: [number, number][] = [[traveler.currentLat, traveler.currentLng]];

        if (polylinesRef.current.has(id)) {
          // Update existing polyline
          const existingPoly = polylinesRef.current.get(id)!;
          existingPoly.setLatLngs(polylineCoords);
        }
      }
    });

    // Fit map bounds to show all markers
    if (travelersWithLoc.length > 0) {
      const group = L.featureGroup(Array.from(markersRef.current.values()));
      map.fitBounds(group.getBounds().pad(0.2));
    }
  }

  const statusBadge = (rideStatus?: string) => {
    if (!rideStatus || rideStatus === 'none') return null;
    if (['ride_started', 'en_route'].includes(rideStatus)) return 'badge-green';
    if (rideStatus === 'near_destination') return 'badge-yellow';
    if (rideStatus === 'arrived' || rideStatus === 'driver_arrived') return 'badge-blue';
    return 'badge-gray';
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={MapIcon}
        eyebrow="Live tracking"
        title="Live Map"
        description="Real-time positions of travelers assigned to your operation."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className={stats.online > 0 ? 'badge-green' : 'badge-gray'}>{stats.online} online</span>
            <span className="badge-blue">{stats.inRide} in ride</span>
            <span className="badge-gray">{stats.active} active</span>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* Map */}
        <div className="relative overflow-hidden rounded-4xl border border-white/[0.07] bg-navy-800/60">
          <div
            ref={mapContainerRef}
            className="h-[420px] w-full sm:h-[480px] xl:h-[calc(100vh-250px)] xl:min-h-[540px]"
          />
          <div className="pointer-events-none absolute right-3 top-3 z-[400] flex max-w-[calc(100%-4.5rem)] flex-wrap items-center justify-end gap-x-3 gap-y-1 rounded-2xl border border-white/10 bg-navy-900/85 px-3 py-1.5 backdrop-blur">
            {LEGEND.map(({ label, color }) => (
              <span key={label} className="flex items-center gap-1.5 font-display text-[10px] uppercase tracking-[0.1em] text-ink-muted">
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
                  <h3 className="truncate font-display text-lg text-ink">{selectedTraveler.travelerName}</h3>
                </div>
                <button
                  onClick={() => setSelectedTraveler(null)}
                  aria-label="Clear selection"
                  className="rounded-full p-1.5 text-ink-subtle transition-colors hover:bg-white/5 hover:text-ink"
                >
                  <XCircle className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-2 text-sm">
                {selectedTraveler.driverName && (
                  <p className="flex items-center gap-2 text-ink-muted">
                    <Car className="h-4 w-4 text-brand-300" />
                    {selectedTraveler.driverName}
                  </p>
                )}
                {selectedTraveler.destination && (
                  <p className="flex items-center gap-2 text-ink-muted">
                    <MapPin className="h-4 w-4 text-accent-400" />
                    {selectedTraveler.destination}
                  </p>
                )}
                {selectedTraveler.currentLat != null && (
                  <p className="flex items-center gap-2 font-display text-xs text-ink-subtle">
                    <Navigation className="h-4 w-4" />
                    {selectedTraveler.currentLat.toFixed(4)}, {selectedTraveler.currentLng?.toFixed(4)}
                  </p>
                )}
                {selectedTraveler.speed != null && (
                  <p className="flex items-center gap-2 text-ink-muted">
                    <RefreshCw className="h-4 w-4 text-ink-subtle" />
                    {(selectedTraveler.speed * 3.6).toFixed(1)} km/h
                  </p>
                )}
                {selectedTraveler.lastUpdate && (
                  <p className="flex items-center gap-2 text-xs text-ink-subtle">
                    <Clock className="h-4 w-4" />
                    Updated {selectedTraveler.lastUpdate}
                  </p>
                )}
              </div>
              <div className="mt-4 flex flex-wrap gap-2 border-t border-white/[0.06] pt-4">
                <Link to={`/travelers/${selectedTraveler.tripId}`} className="btn-secondary flex-1 px-3 py-2 text-xs">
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
                    className="inline-flex items-center gap-1.5 rounded-full border border-success-500/25 bg-success-500/10 px-3 py-2 text-xs font-medium text-success-400 transition-colors hover:bg-success-500/20"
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
              <span className="text-xs text-ink-subtle">{travelers.length}</span>
            </div>

            {loading ? (
              <div className="flex flex-1 items-center justify-center py-10">
                <Loader2 className="h-6 w-6 animate-spin text-brand-400" />
              </div>
            ) : travelers.length === 0 ? (
              <EmptyState
                icon={Users}
                title="No travelers assigned"
                description="Travelers assigned to your operation will appear here."
                className="border-0 bg-transparent px-2 py-8"
              />
            ) : (
              <div className="-mr-1 max-h-[420px] space-y-1.5 overflow-y-auto pr-1 xl:max-h-[calc(100vh-430px)]">
                {travelers.map((traveler) => {
                  const isSelected = selectedTraveler?.travelerId === traveler.travelerId;
                  const badge = statusBadge(traveler.rideStatus);
                  return (
                    <button
                      key={traveler.travelerId}
                      onClick={() =>
                        setSelectedTraveler(isSelected ? null : traveler)
                      }
                      aria-pressed={isSelected}
                      className={`flex w-full items-center justify-between gap-2 rounded-2xl border p-2.5 text-left transition-all ${
                        isSelected
                          ? 'border-brand-500/40 bg-brand-500/10'
                          : 'border-transparent hover:border-white/10 hover:bg-white/[0.03]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-navy-800/80">
                          <Users className="h-4 w-4 text-ink-subtle" />
                          {traveler.online && (
                            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-navy-700 bg-success-500" />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-ink">{traveler.travelerName}</span>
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
                        <span className={`font-display text-[9px] uppercase tracking-[0.12em] ${traveler.online ? 'text-success-400' : 'text-ink-subtle'}`}>
                          {traveler.online ? '● Live' : '○ Offline'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
