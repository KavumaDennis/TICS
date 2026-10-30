import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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
} from 'lucide-react';
import { collection, getDocs, query, where, onSnapshot } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import type { TripDoc, AlertDoc } from '../types';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import SectionHeader from '../components/ui/SectionHeader';
import EmptyState from '../components/ui/EmptyState';
import FilterTabs from '../components/ui/FilterTabs';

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
  const [trips, setTrips] = useState<TripWithAlerts[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCompleted, setShowCompleted] = useState(false);
  const [view, setView] = useState<TripView>('active');
  const [stats, setStats] = useState({ today: 0, atRisk: 0, inProgress: 0, completed: 0 });
  const [lastMileStats, setLastMileStats] = useState<LastMileStats>({
    activeTravelers: 0,
    driversTotal: 0,
    ridesToday: 0,
    completedRides: 0,
    avgResponseTime: 0,
    pendingRequests: 0,
  });

  useEffect(() => {
    const db = getFirebaseFirestore();

    async function loadTrips() {
      try {
        const snap = await getDocs(collection(db, 'trips'));
        const items: TripWithAlerts[] = [];
        let riskCount = 0;
        let progressCount = 0;
        let todayCount = 0;
        let completedCount = 0;

        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date(todayStart);
        todayEnd.setDate(todayEnd.getDate() + 1);

        snap.forEach((docSnap) => {
          const data = docSnap.data() as TripDoc;
          items.push({ ...data, id: docSnap.id });
          if (data.monitoringStatus === 'at_risk') riskCount++;
          if (data.lastMileStatus === 'in_progress' || data.lastMileStatus === 'scheduled' || data.lastMileStatus === 'assigned') progressCount++;
          if (data.status === 'completed' || data.status === 'canceled') completedCount++;
          const arrival = new Date(data.arrivalTime);
          if (arrival >= todayStart && arrival < todayEnd) todayCount++;
        });

        items.sort((a, b) => new Date(b.arrivalTime).getTime() - new Date(a.arrivalTime).getTime());
        setTrips(items);
        setStats({ today: todayCount, atRisk: riskCount, inProgress: progressCount, completed: completedCount });
        setLoading(false);
      } catch (e: any) {
        console.error('Dashboard load error:', e.message);
        setLoading(false);
      }
    }

    loadTrips();

    // Load Last Mile stats in real time if operator is logged in
    if (operator?.uid) {
      // Active travelers count
      const travelerUnsub = onSnapshot(
        query(
          collection(db, 'travelerOperators'),
          where('operatorId', '==', operator.uid),
          where('active', '==', true)
        ),
        (snap) => {
          setLastMileStats((prev) => ({ ...prev, activeTravelers: snap.size }));
        }
      );

      // Driver total: the operator's declared fleet size from their profile is
      // authoritative (two drivers entered = total of two). Only fall back to
      // driver records when the profile count has not been set yet.
      const driverUnsub = onSnapshot(
        query(collection(db, 'drivers'), where('operatorId', '==', operator.uid), where('active', '==', true)),
        (snap) => {
          const declared = operator.availableDrivers ?? 0;
          setLastMileStats((prev) => ({ ...prev, driversTotal: declared > 0 ? declared : snap.size }));
        }
      );

      // Pending ride requests
      const requestsUnsub = onSnapshot(
        query(
          collection(db, 'rideRequests'),
          where('operatorId', '==', operator.uid),
          where('status', '==', 'pending')
        ),
        (snap) => {
          setLastMileStats((prev) => ({ ...prev, pendingRequests: snap.size }));
        }
      );

      // Rides today
      const ridesUnsub = onSnapshot(
        query(collection(db, 'rides')),
        (snap) => {
          const todayStart = new Date();
          todayStart.setHours(0, 0, 0, 0);
          let todayCount = 0;
          let completedCount = 0;
          let totalResponseTime = 0;
          let responseCount = 0;

          snap.forEach((d) => {
            const data = d.data();
            if (data.operatorId === operator.uid) {
              const createdAt = data.createdAt?.toMillis?.() || 0;
              if (createdAt >= todayStart.getTime()) {
                todayCount++;
                if (data.status === 'completed') completedCount++;
              }
              // Average response time (time between ride request and driver assignment)
              if (data.requestedAt && data.assignedAt) {
                const reqTime = data.requestedAt?.toMillis?.() || 0;
                const assignTime = data.assignedAt?.toMillis?.() || 0;
                if (reqTime > 0 && assignTime > 0) {
                  totalResponseTime += (assignTime - reqTime) / 1000; // seconds
                  responseCount++;
                }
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
        ridesUnsub();
      };
    }
  }, [operator?.uid, operator?.availableDrivers]);

  const activeTrips = trips.filter((t) => t.status !== 'completed' && t.status !== 'canceled');
  const completedTrips = trips.filter((t) => t.status === 'completed' || t.status === 'canceled');
  const atRiskTrips = activeTrips.filter((t) => t.monitoringStatus === 'at_risk');
  const boardTrips = view === 'risk' ? atRiskTrips : activeTrips;

  const firstName = operator?.name?.split(' ')[0] || 'Operator';
  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const metrics = [
    { label: 'Active travelers', value: String(lastMileStats.activeTravelers), icon: Users },
    { label: 'Drivers', value: String(lastMileStats.driversTotal), icon: Car },
    { label: 'Rides today', value: String(lastMileStats.ridesToday), icon: Navigation },
    { label: 'Completed rides', value: String(lastMileStats.completedRides), icon: CheckCircle },
    {
      label: 'Avg response',
      value: lastMileStats.avgResponseTime > 0 ? `${lastMileStats.avgResponseTime}m` : '—',
      icon: Clock,
    },
    { label: 'Pending requests', value: String(lastMileStats.pendingRequests), icon: AlertTriangle },
  ];

  const quickActions = [
    { to: '/travelers', label: 'Travelers', detail: 'Manage assigned travelers', icon: Users },
    { to: '/live-map', label: 'Live Map', detail: 'Real-time traveler locations', icon: MapPin },
    { to: '/ride-requests', label: 'Ride Requests', detail: `${lastMileStats.pendingRequests} pending`, icon: Radio },
    { to: '/live', label: 'Live Operations', detail: 'Monitor active pickups', icon: Activity },
    { to: '/drivers', label: 'Drivers', detail: 'View and assign drivers', icon: Car },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={todayLabel}
        title={`Good ${new Date().getHours() < 12 ? 'morning' : 'afternoon'}, ${firstName}`}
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
        <StatCard label="Today's arrivals" value={stats.today} icon={Plane} tone="brand" hint={todayLabel} />
        <StatCard
          label="At risk"
          value={stats.atRisk}
          icon={AlertTriangle}
          tone={stats.atRisk > 0 ? 'danger' : 'neutral'}
          hint={stats.atRisk > 0 ? 'Trips with a delay risk' : 'No delay risks detected'}
        />
        <StatCard
          label="Active pickups"
          value={stats.inProgress}
          icon={Car}
          tone="warning"
          hint="Scheduled, assigned or in progress"
        />
        <StatCard
          label="Completed trips"
          value={stats.completed}
          icon={CheckCircle}
          tone="success"
          hint="Closed or canceled records"
        />
      </section>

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
              <div className="flex items-center gap-2">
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
                  className="hidden items-center gap-1 text-xs font-medium text-brand-300 transition-colors hover:text-brand-200 sm:inline-flex"
                >
                  Live map
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            <div className="hidden grid-cols-[92px_minmax(0,1fr)_140px] gap-4 border-b border-white/[0.06] bg-navy-800/60 px-5 py-2 text-2xs font-semibold uppercase tracking-[0.08em] text-ink-subtle sm:grid">
              <span>Arrival</span>
              <span>Traveler · flight</span>
              <span className="text-right">Status</span>
            </div>

            {loading ? (
              <div className="divide-y divide-white/[0.05]" aria-busy="true" aria-label="Loading arrivals">
                {Array.from({ length: 5 }).map((_, index) => (
                  <div key={index} className="grid grid-cols-[72px_minmax(0,1fr)_100px] items-center gap-4 px-4 py-4 sm:grid-cols-[92px_minmax(0,1fr)_140px] sm:px-5">
                    <div className="space-y-1.5">
                      <div className="skeleton h-4 w-14" />
                      <div className="skeleton h-2.5 w-10" />
                    </div>
                    <div className="space-y-2">
                      <div className="skeleton h-3.5 w-2/3" />
                      <div className="skeleton h-2.5 w-1/3" />
                    </div>
                    <div className="skeleton ml-auto h-5 w-16" />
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
                {boardTrips.slice(0, 40).map((trip) => {
                  const statusBadge = getStatusBadge(trip.status);
                  const atRisk = trip.monitoringStatus === 'at_risk';
                  return (
                    <Link
                      key={trip.id}
                      to={`/travelers/${trip.id}`}
                      className="group grid grid-cols-[72px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5 transition-colors hover:bg-white/[0.025] sm:grid-cols-[92px_minmax(0,1fr)_140px] sm:gap-4 sm:px-5"
                    >
                      <div className="min-w-0">
                        <p className="font-data text-[15px] leading-tight text-ink">{formatTime(trip.arrivalTime)}</p>
                        <p className="mt-0.5 text-2xs text-ink-subtle">{formatDate(trip.arrivalTime)}</p>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{trip.title}</p>
                        <p className="mt-0.5 truncate text-xs text-ink-subtle">
                          {trip.flightNumber || 'No flight number'}
                          {trip.from && trip.to ? ` · ${trip.from} → ${trip.to}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        {atRisk && (
                          <span
                            className="hidden h-1.5 w-1.5 shrink-0 rounded-full bg-danger-400 sm:block"
                            title="Delay risk"
                          />
                        )}
                        <span className={statusBadge.color}>{statusBadge.label}</span>
                        <ArrowRight className="hidden h-3.5 w-3.5 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5 sm:block" />
                      </div>
                    </Link>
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
                  className="text-xs font-medium text-brand-300 transition-colors hover:text-brand-200"
                >
                  Open map
                </Link>
              </div>
              <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-white/[0.06] bg-white/[0.06]">
                {metrics.map(({ label, value, icon: Icon }) => (
                  <div key={label} className="bg-navy-700 px-3 py-3">
                    <dt className="flex items-center gap-1.5 text-2xs text-ink-subtle">
                      <Icon className="h-3 w-3 shrink-0" strokeWidth={1.85} />
                      <span className="truncate">{label}</span>
                    </dt>
                    <dd className="mt-1.5 font-data text-xl leading-none text-ink">{value}</dd>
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
    </div>
  );
}
