import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Plane,
  Clock,
  AlertTriangle,
  Users,
  ArrowRight,
  Car,
  Radio,
  CheckCircle,
  MapPin,
  Navigation,
  Activity,
  ChevronDown,
  Check,
  Download,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import { collection, getDocs, query, where, onSnapshot } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { computeOperatorDemandInsights } from '../lib/operatorCopilot';
import type { TripDoc, AlertDoc, TravelRequest } from '../types';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import SectionHeader from '../components/ui/SectionHeader';
import EmptyState from '../components/ui/EmptyState';
import FilterTabs from '../components/ui/FilterTabs';
import {
  AnimatedNumber,
  FloatingActionDock,
  SegmentedMeter,
  SpringSwitch,
} from '../components/ui/MotionPrimitives';
import { useToast } from '../components/ui/Toast';

interface TripWithAlerts extends TripDoc {
  id: string;
  alerts?: AlertDoc[];
}

interface LastMileStats {
  activeTravelers: number;
  driversTotal: number;
  ridesToday: number;
  completedRides: number;
  avgResponseTime: number;
  pendingRequests: number;
  pendingTravelRequests: number;
}

function getStatusBadge(status?: string): { label: string; color: string } {
  switch (status) {
    case 'delayed': return { label: 'Delayed', color: 'badge-red' };
    case 'boarding': return { label: 'Boarding', color: 'badge-blue' };
    case 'active':
    case 'airborne': return { label: 'En route', color: 'badge-yellow' };
    case 'arriving': return { label: 'Arriving', color: 'badge-green' };
    case 'completed': return { label: 'Completed', color: 'badge-gray' };
    case 'canceled': return { label: 'Canceled', color: 'badge-red' };
    default: return { label: 'Upcoming', color: 'badge-blue' };
  }
}

function formatTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  } catch {
    return isoString;
  }
}

function formatDate(isoString: string): string {
  try {
    return new Date(isoString).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

const TRIP_VIEWS = [
  { value: 'active', label: 'Active' },
  { value: 'risk', label: 'At risk' },
] as const;

type TripView = (typeof TRIP_VIEWS)[number]['value'];

export default function DashboardPage() {
  const { operator } = useAuthStore();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [trips, setTrips] = useState<TripWithAlerts[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCompleted, setShowCompleted] = useState(false);
  const [view, setView] = useState<TripView>('active');
  const [selectedTripIds, setSelectedTripIds] = useState<string[]>([]);
  const [allTravelRequests, setAllTravelRequests] = useState<TravelRequest[]>([]);
  const [stats, setStats] = useState({ today: 0, atRisk: 0, inProgress: 0, completed: 0 });
  const [lastMileStats, setLastMileStats] = useState<LastMileStats>({
    activeTravelers: 0,
    driversTotal: 0,
    ridesToday: 0,
    completedRides: 0,
    avgResponseTime: 0,
    pendingRequests: 0,
    pendingTravelRequests: 0,
  });

  useEffect(() => {
    const db = getFirebaseFirestore();
    if (!operator?.uid) {
      setLoading(false);
      return;
    }

    const computeTripBoard = (items: TripWithAlerts[]) => {
      let riskCount = 0;
      let progressCount = 0;
      let todayCount = 0;
      let completedCount = 0;
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayEnd = new Date(todayStart);
      todayEnd.setDate(todayEnd.getDate() + 1);

      items.forEach((data) => {
        const isClosed = data.status === 'completed' || data.status === 'canceled';
        if (!isClosed && data.monitoringStatus === 'at_risk') riskCount++;
        if (!isClosed && (data.lastMileStatus === 'in_progress' || data.lastMileStatus === 'scheduled' || data.lastMileStatus === 'assigned')) progressCount++;
        if (isClosed) completedCount++;
        const arrival = new Date(data.arrivalTime);
        if (arrival >= todayStart && arrival < todayEnd) todayCount++;
      });

      items.sort((a, b) => new Date(b.arrivalTime).getTime() - new Date(a.arrivalTime).getTime());
      setTrips(items);
      setStats({ today: todayCount, atRisk: riskCount, inProgress: progressCount, completed: completedCount });
      setLoading(false);
    };

    // Strict tenant scoping: load ONLY trips for travelers actively linked to this operator
    const travelerUnsub = onSnapshot(
      query(
        collection(db, 'travelerOperators'),
        where('operatorId', '==', operator.uid),
        where('active', '==', true),
      ),
      async (snap) => {
        setLastMileStats((prev) => ({ ...prev, activeTravelers: snap.size }));
        const travelerIds = Array.from(
          new Set(snap.docs.map((d) => String(d.data().travelerId ?? '')).filter(Boolean)),
        );
        if (travelerIds.length === 0) {
          computeTripBoard([]);
          return;
        }
        try {
          const items: TripWithAlerts[] = [];
          // Query trips in chunks of 10 (Firestore `in` limit) scoped to linked travelers
          for (let i = 0; i < travelerIds.length; i += 10) {
            const chunk = travelerIds.slice(i, i + 10);
            const tripSnap = await getDocs(
              query(collection(db, 'trips'), where('userId', 'in', chunk)),
            );
            tripSnap.forEach((docSnap) => {
              items.push({ ...(docSnap.data() as TripDoc), id: docSnap.id });
            });
          }
          computeTripBoard(items);
        } catch (e: any) {
          console.error('Dashboard trip load error:', e?.message);
          setLoading(false);
        }
      },
      (err) => {
        console.error('Dashboard traveler link error:', err);
        setLoading(false);
      },
    );

    // Driver total (prefer live active drivers collection over static profile field)
    const driverUnsub = onSnapshot(
      query(collection(db, 'drivers'), where('operatorId', '==', operator.uid), where('active', '==', true)),
      (snap) => {
        const declared = operator.availableDrivers ?? 0;
        setLastMileStats((prev) => ({ ...prev, driversTotal: snap.size > 0 ? snap.size : declared }));
      },
      (err) => {
        console.error('Dashboard driver count error:', err);
      },
    );

    // Pending ride requests (scoped to this operator)
    const requestsUnsub = onSnapshot(
      query(
        collection(db, 'rideRequests'),
        where('operatorId', '==', operator.uid),
        where('status', '==', 'pending'),
      ),
      (snap) => {
        setLastMileStats((prev) => ({ ...prev, pendingRequests: snap.size }));
      },
      (err) => {
        console.error('Dashboard ride requests error:', err);
      },
    );

    // All travel requests for this operator (powers pending badge + Ecosystem Intelligence)
    const travelRequestsUnsub = onSnapshot(
      query(
        collection(db, 'travelRequests'),
        where('operatorId', '==', operator.uid),
      ),
      (snap) => {
        const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() } as TravelRequest));
        setAllTravelRequests(docs);
        const pendingCount = docs.filter((r) => r.status === 'pending').length;
        setLastMileStats((prev) => ({ ...prev, pendingTravelRequests: pendingCount }));
      },
      (err) => {
        console.error('Dashboard travel requests error:', err);
      },
    );

    // Rides today (STRICTLY scoped to operatorId == operator.uid)
    const ridesUnsub = onSnapshot(
      query(collection(db, 'rides'), where('operatorId', '==', operator.uid)),
      (snap) => {
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        let todayCount = 0;
        let completedCount = 0;
        let totalResponseTime = 0;
        let responseCount = 0;

        snap.forEach((d) => {
          const data = d.data();
          const createdAt = data.createdAt?.toMillis?.() || 0;
          if (createdAt >= todayStart.getTime()) {
            todayCount++;
            if (data.status === 'completed') completedCount++;
          }
          if (data.requestedAt && data.assignedAt) {
            const reqTime = data.requestedAt?.toMillis?.() || 0;
            const assignTime = data.assignedAt?.toMillis?.() || 0;
            if (reqTime > 0 && assignTime > 0) {
              totalResponseTime += (assignTime - reqTime) / 1000;
              responseCount++;
            }
          }
        });

        setLastMileStats((prev) => ({
            ...prev,
            ridesToday: todayCount,
            completedRides: completedCount,
            avgResponseTime: responseCount > 0 ? Math.round(totalResponseTime / responseCount / 60) : 0,
          }));
        }
      );

      return () => {
        travelerUnsub();
        driverUnsub();
        requestsUnsub();
        travelRequestsUnsub();
        ridesUnsub();
      };
  }, [operator?.uid, operator?.availableDrivers]);

  const activeTrips = trips.filter((t) => t.status !== 'completed' && t.status !== 'canceled');
  const completedTrips = trips.filter((t) => t.status === 'completed' || t.status === 'canceled');
  const atRiskTrips = activeTrips.filter((t) => t.monitoringStatus === 'at_risk');
  const onTrackTrips = activeTrips.filter((t) => t.monitoringStatus !== 'at_risk');
  const boardTrips = view === 'risk' ? atRiskTrips : activeTrips;
  const demandInsights = computeOperatorDemandInsights(allTravelRequests, operator);

  const toggleSelectTrip = (id: string) => {
    setSelectedTripIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleExportSelectedCsv = () => {
    const picked = trips.filter((t) => selectedTripIds.includes(t.id));
    if (picked.length === 0) return;
    const header = 'Trip ID,Title,Flight,From,To,Arrival,Status,Risk';
    const rows = picked.map((t) =>
      [
        t.id,
        `"${(t.title || '').replace(/"/g, '""')}"`,
        t.flightNumber || '',
        t.from || '',
        t.to || '',
        t.arrivalTime || '',
        t.status || '',
        t.monitoringStatus || '',
      ].join(','),
    );
    const csv = [header, ...rows].join('\n');
    try {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tics-arrivals-${picked.length}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast({
        title: 'Arrivals exported',
        description: `Downloaded ${picked.length} selected trip${picked.length === 1 ? '' : 's'} as CSV.`,
        tone: 'success',
      });
    } catch {
      toast({ title: 'Export unavailable', description: 'Could not download CSV in this browser.', tone: 'danger' });
    }
  };

  const firstName = operator?.name?.split(' ')[0] || 'Operator';
  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const metrics: Array<{ label: string; numericValue?: number; display?: string; suffix?: string; icon: typeof Users }> = [
    { label: 'Active travelers', numericValue: lastMileStats.activeTravelers, icon: Users },
    { label: 'Drivers', numericValue: lastMileStats.driversTotal, icon: Car },
    { label: 'Rides today', numericValue: lastMileStats.ridesToday, icon: Navigation },
    { label: 'Completed rides', numericValue: lastMileStats.completedRides, icon: CheckCircle },
    {
      label: 'Avg response',
      numericValue: lastMileStats.avgResponseTime > 0 ? lastMileStats.avgResponseTime : undefined,
      suffix: 'm',
      display: '—',
      icon: Clock,
    },
    { label: 'Pending requests', numericValue: lastMileStats.pendingRequests + lastMileStats.pendingTravelRequests, icon: AlertTriangle },
  ];

  const quickActions = [
    { to: '/travelers', label: 'Travelers', detail: 'Manage assigned travelers', icon: Users },
    { to: '/live-map', label: 'Live Map', detail: 'Real-time traveler locations', icon: MapPin },
    { to: '/travel-requests', label: 'Requests', detail: `${lastMileStats.pendingTravelRequests} awaiting response`, icon: Radio },
    { to: '/ride-requests', label: 'Ride Requests', detail: `${lastMileStats.pendingRequests} pending`, icon: Radio },
    { to: '/live', label: 'Live Operations', detail: 'Monitor active pickups', icon: Activity },
    { to: '/drivers', label: 'Drivers', detail: 'View and assign drivers', icon: Car },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={todayLabel}
        title={`Good ${(() => {
          const h = new Date().getHours();
          return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
        })()}, ${firstName}`}
        description="Arrivals, transfers and last-mile activity across your operation."
        actions={
          <>
            <Link to="/live" className="btn-secondary">
              <Activity className="h-4 w-4" />
              Live operations
            </Link>
            <Link to="/ride-requests" className="btn-primary">
              <Radio className="h-4 w-4" />
              Ride requests
              {lastMileStats.pendingRequests > 0 && (
                <span className="ml-0.5 rounded bg-white/20 px-1.5 py-0.5 text-2xs font-semibold leading-none">
                  {lastMileStats.pendingRequests}
                </span>
              )}
            </Link>
          </>
        }
      />

      <section className="grid grid-cols-2 gap-3 lg:gap-4 xl:grid-cols-4" aria-label="Trip summary">
        <StatCard index={0} label="Today's arrivals" value={stats.today} icon={Plane} tone="brand" hint={todayLabel} />
        <StatCard
          index={1}
          label="At risk"
          value={stats.atRisk}
          icon={AlertTriangle}
          tone={stats.atRisk > 0 ? 'danger' : 'neutral'}
          hint={stats.atRisk > 0 ? 'Trips with a delay risk' : 'No delay risks detected'}
        />
        <StatCard
          index={2}
          label="Active pickups"
          value={stats.inProgress}
          icon={Car}
          tone="warning"
          hint="Scheduled, assigned or in progress"
        />
        <StatCard
          index={3}
          label="Completed trips"
          value={stats.completed}
          icon={CheckCircle}
          tone="success"
          hint="Closed or canceled records"
        />
      </section>

      {/* Signature animated multi-segment operations pulse (Video 1 & 2) */}
      <SegmentedMeter
        eyebrow="Arrival risk"
        headline={
          atRiskTrips.length > 0 ? (
            <>
              <AnimatedNumber value={atRiskTrips.length} className="font-data text-danger-400" />{' '}
              trip{atRiskTrips.length === 1 ? '' : 's'} need attention
            </>
          ) : (
            <>All monitored arrivals on track</>
          )
        }
        activeSegmentId={view === 'risk' ? 'at_risk' : null}
        segments={[
          {
            id: 'at_risk',
            label: 'At risk',
            count: atRiskTrips.length,
            color: 'bg-danger-400',
            onClick: () => setView('risk'),
          },
          {
            id: 'in_progress',
            label: 'Active pickups',
            count: onTrackTrips.filter(
              (t) => t.lastMileStatus === 'in_progress' || t.lastMileStatus === 'scheduled' || t.lastMileStatus === 'assigned',
            ).length,
            color: 'bg-warning-400',
            onClick: () => setView('active'),
          },
          {
            id: 'on_track',
            label: 'On track',
            count: onTrackTrips.filter(
              (t) => t.lastMileStatus !== 'in_progress' && t.lastMileStatus !== 'scheduled' && t.lastMileStatus !== 'assigned',
            ).length,
            color: 'bg-brand-400',
            onClick: () => setView('active'),
          },
          {
            id: 'completed',
            label: 'Completed',
            count: completedTrips.length,
            color: 'bg-success-400',
            onClick: () => setShowCompleted(true),
          },
        ]}
        actionLabel={view === 'risk' ? 'Show all active' : 'Review at risk first'}
        onAction={() => setView(view === 'risk' ? 'active' : 'risk')}
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* Signature arrivals board */}
        <section className="xl:col-span-2" aria-label="Arrivals board">
          <div className="card overflow-hidden p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2.5">
                <h2 className="text-[15px] font-semibold text-ink">Arrivals board</h2>
                <span className="badge-green">
                  <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-success-400" />
                  Live
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <SpringSwitch
                  checked={view === 'risk'}
                  onChange={(checked) => setView(checked ? 'risk' : 'active')}
                  label="Focus risk"
                  activeLabel="Risk focus on"
                />
                <FilterTabs
                  options={TRIP_VIEWS.map((option) => ({
                    ...option,
                    count: option.value === 'risk' ? atRiskTrips.length : activeTrips.length,
                  }))}
                  value={view}
                  onChange={setView}
                  label="Filter arrivals"
                />
                <Link
                  to="/live-map"
                  className="hidden items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-brand-300 transition-colors hover:bg-brand-500/10 hover:text-brand-200 sm:inline-flex"
                >
                  Live map
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            <div className="hidden grid-cols-[28px_92px_minmax(0,1fr)_140px] gap-4 border-b border-white/[0.06] bg-navy-800/60 px-5 py-2 text-2xs font-semibold uppercase tracking-[0.08em] text-ink-subtle sm:grid">
              <span className="sr-only">Select</span>
              <span>Arrival</span>
              <span>Traveler · flight</span>
              <span className="text-right">Status</span>
            </div>

            {loading ? (
              <div className="divide-y divide-white/[0.05]" aria-busy="true" aria-label="Loading arrivals">
                {Array.from({ length: 5 }).map((_, index) => (
                  <div key={index} className="grid grid-cols-[72px_minmax(0,1fr)_100px] items-center gap-4 px-4 py-4 sm:grid-cols-[28px_92px_minmax(0,1fr)_140px] sm:px-5">
                    <div className="skeleton hidden h-4 w-4 rounded sm:block" />
                    <div className="space-y-1.5">
                      <div className="skeleton h-4 w-14" />
                      <div className="skeleton h-2.5 w-10" />
                    </div>
                    <div className="space-y-2">
                      <div className="skeleton h-3.5 w-2/3" />
                      <div className="skeleton h-2.5 w-1/3" />
                    </div>
                    <div className="skeleton ml-auto h-5 w-16 rounded-full" />
                  </div>
                ))}
              </div>
            ) : boardTrips.length === 0 ? (
              <div className="p-4 sm:p-5">
                <EmptyState
                  icon={Plane}
                  title={view === 'risk' ? 'No trips at risk' : 'No active trips'}
                  description={
                    view === 'risk'
                      ? 'Every monitored arrival is currently on track.'
                      : 'Arrivals you monitor will appear here as soon as they are created.'
                  }
                  action={
                    view === 'risk' ? (
                      <button type="button" onClick={() => setView('active')} className="btn-secondary">
                        Show active trips
                      </button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05]">
                {boardTrips.slice(0, 40).map((trip, rowIndex) => {
                  const statusBadge = getStatusBadge(trip.status);
                  const atRisk = trip.monitoringStatus === 'at_risk';
                  const checked = selectedTripIds.includes(trip.id);
                  return (
                    <div
                      key={trip.id}
                      style={{ animationDelay: `${Math.min(rowIndex, 12) * 32}ms` }}
                      className={`group grid grid-cols-[28px_72px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5 transition-colors duration-150 animate-cascade-in sm:grid-cols-[28px_92px_minmax(0,1fr)_140px] sm:gap-4 sm:px-5 ${
                        checked
                          ? 'bg-brand-500/[0.08] shadow-[inset_2px_0_0_0_#60a5fa]'
                          : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        aria-label={`Select ${trip.title}`}
                        onClick={() => toggleSelectTrip(trip.id)}
                        className={`tics-checkbox ${checked ? 'tics-checkbox-checked' : ''}`}
                      >
                        {checked && <Check className="h-3 w-3" strokeWidth={2.75} />}
                      </button>

                      <Link to={`/travelers/${trip.id}`} className="contents">
                        <div className="min-w-0">
                          <p className="font-data text-[15px] leading-tight text-ink">{formatTime(trip.arrivalTime)}</p>
                          <p className="mt-0.5 text-2xs text-ink-subtle">{formatDate(trip.arrivalTime)}</p>
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink transition-colors group-hover:text-white">{trip.title}</p>
                          <p className="mt-0.5 truncate text-xs text-ink-subtle">
                            {trip.flightNumber || 'No flight number'}
                            {trip.from && trip.to ? ` · ${trip.from} → ${trip.to}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          {atRisk && (
                            <span
                              className="hidden h-1.5 w-1.5 shrink-0 animate-pulse-dot rounded-full bg-danger-400 sm:block"
                              title="Delay risk"
                            />
                          )}
                          <span className={statusBadge.color}>
                            <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" />
                            {statusBadge.label}
                          </span>
                          <ArrowRight className="hidden h-3.5 w-3.5 shrink-0 text-ink-subtle transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink sm:block" />
                        </div>
                      </Link>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Operations rail */}
        <aside className="space-y-4">
          {operator?.uid && (
            <section className="card" aria-label="Last mile operations">
              <div className="mb-3.5 flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-ink">Last mile</h2>
                <Link
                  to="/live-map"
                  className="rounded-full px-2.5 py-0.5 text-xs font-medium text-brand-300 transition-colors hover:bg-brand-500/10 hover:text-brand-200"
                >
                  Open map
                </Link>
              </div>
              <dl className="grid grid-cols-2 gap-px overflow-hidden border border-white/[0.06] bg-white/[0.06]">
                {metrics.map(({ label, numericValue, suffix, display, icon: Icon }) => (
                  <div key={label} className="bg-navy-700/95 px-3 py-3 transition-colors hover:bg-navy-600/40">
                    <dt className="flex items-center gap-1.5 text-2xs text-ink-subtle">
                      <Icon className="h-3 w-3 shrink-0" strokeWidth={1.85} />
                      <span className="truncate">{label}</span>
                    </dt>
                    <dd className="mt-1.5 font-data text-xl leading-none text-ink">
                      {typeof numericValue === 'number' ? (
                        <AnimatedNumber value={numericValue} suffix={suffix} />
                      ) : (
                        display
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <section className="card" aria-label="Quick actions">
            <h2 className="mb-1 text-[15px] font-semibold text-ink">Quick actions</h2>
            <div className="-mx-2">
              {quickActions.map(({ to, label, detail, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  className="group flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-white/[0.04]"
                >
                  <Icon className="h-4 w-4 shrink-0 text-ink-subtle" strokeWidth={1.85} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-ink">{label}</span>
                    <span className="block truncate text-2xs text-ink-subtle">{detail}</span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5" />
                </Link>
              ))}
            </div>
          </section>

          <section className="card" aria-label="Ecosystem intelligence">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-brand-300" />
                <h2 className="text-[14px] font-semibold text-ink">Ecosystem intelligence</h2>
              </div>
              <span className="badge-blue">
                {demandInsights.totalRequests} req{demandInsights.totalRequests === 1 ? '' : 's'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className=" border border-white/[0.06] bg-navy-900/50 p-2.5">
                <p className="micro-label">Conversion</p>
                <p className="mt-1 font-data text-base text-ink">
                  {demandInsights.conversionRate != null ? `${demandInsights.conversionRate}%` : '—'}
                </p>
              </div>
              <div className=" border border-white/[0.06] bg-navy-900/50 p-2.5">
                <p className="micro-label">Avg reply</p>
                <p className="mt-1 font-data text-base text-ink">
                  {demandInsights.avgResponseMinutes != null ? `${demandInsights.avgResponseMinutes}m` : '—'}
                </p>
              </div>
            </div>

            {demandInsights.topServices.length > 0 && (
              <div className="mt-3">
                <p className="micro-label mb-1.5">Top requested services</p>
                <div className="flex flex-wrap gap-1.5">
                  {demandInsights.topServices.map((svc) => (
                    <span
                      key={svc.key}
                      className=" border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] text-ink-muted"
                    >
                      {svc.label} · {svc.count}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {demandInsights.recommendations.length > 0 && (
              <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-3">
                {demandInsights.recommendations.map((rec) => (
                  <div key={rec.id} className=" border border-white/[0.06] bg-navy-900/40 p-2.5">
                    <p className="text-xs font-medium text-ink">{rec.title}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-ink-subtle">{rec.detail}</p>
                    <Link
                      to={rec.route}
                      className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-brand-300 hover:text-brand-200"
                    >
                      {rec.cta}
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </section>

          {atRiskTrips.length > 0 && (
            <section className="card border-danger-500/20" aria-label="Attention needed">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger-400" />
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-ink">
                    {atRiskTrips.length} arrival{atRiskTrips.length === 1 ? '' : 's'} at risk
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                    Review delay signals and notify the traveler or driver.
                  </p>
                  <button
                    type="button"
                    onClick={() => setView('risk')}
                    className="mt-2 text-xs font-medium text-danger-400 transition-colors hover:text-danger-300"
                  >
                    Review at-risk trips
                  </button>
                </div>
              </div>
            </section>
          )}
        </aside>
      </div>

      {completedTrips.length > 0 && (
        <section className="card" aria-label="Completed trips">
          <SectionHeader
            title="Completed trips"
            caption={`${completedTrips.length} archived`}
            action={
              <button
                type="button"
                onClick={() => setShowCompleted(!showCompleted)}
                className="btn-ghost text-xs"
                aria-expanded={showCompleted}
              >
                {showCompleted ? 'Hide' : 'Show all'}
                <ChevronDown className={`h-4 w-4 transition-transform ${showCompleted ? 'rotate-180' : ''}`} />
              </button>
            }
            className="mb-0"
          />

          {showCompleted ? (
            <div className="mt-3 divide-y divide-white/[0.05]">
              {completedTrips.slice(0, 50).map((trip) => {
                const statusBadge = getStatusBadge(trip.status);
                return (
                  <Link
                    key={trip.id}
                    to={`/travelers/${trip.id}`}
                    className="group flex items-center justify-between gap-4 py-3 transition-colors"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <CheckCircle className="h-4 w-4 shrink-0 text-ink-subtle" strokeWidth={1.85} />
                      <div className="min-w-0">
                        <h3 className="truncate text-[13px] font-medium text-ink-muted">{trip.title}</h3>
                        <p className="mt-0.5 truncate text-2xs text-ink-subtle">
                          {trip.flightNumber || 'No flight number'} · {formatTime(trip.arrivalTime)} · {formatDate(trip.arrivalTime)}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className={statusBadge.color}>{statusBadge.label}</span>
                      <ArrowRight className="h-3.5 w-3.5 text-ink-subtle transition-transform group-hover:translate-x-0.5" />
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <p className="mt-3 text-sm text-ink-subtle">
              Show all to browse {completedTrips.length} completed trip{completedTrips.length === 1 ? '' : 's'}.
            </p>
          )}
        </section>
      )}
      {/* Floating frosted bulk-action dock (Video 1) */}
      <FloatingActionDock
        selectedCount={selectedTripIds.length}
        onClear={() => setSelectedTripIds([])}
        actions={[
          ...(selectedTripIds.length === 1
            ? [
                {
                  id: 'open',
                  label: 'Open trip',
                  icon: ExternalLink,
                  tone: 'primary' as const,
                  onClick: () => navigate(`/travelers/${selectedTripIds[0]}`),
                },
              ]
            : []),
          {
            id: 'map',
            label: 'Live map',
            icon: MapPin,
            onClick: () => navigate('/live-map'),
          },
          {
            id: 'export',
            label: 'Export CSV',
            icon: Download,
            onClick: handleExportSelectedCsv,
          },
        ]}
      />
    </div>
  );
}
