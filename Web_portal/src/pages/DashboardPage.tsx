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
  Loader2,
  Activity,
} from 'lucide-react';
import { collection, getDocs, query, where, onSnapshot } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import type { TripDoc, AlertDoc } from '../types';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import SectionHeader from '../components/ui/SectionHeader';
import EmptyState from '../components/ui/EmptyState';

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

function getRiskColor(monitoringStatus?: string): string {
  switch (monitoringStatus) {
    case 'at_risk': return 'badge-red';
    case 'on_track': return 'badge-green';
    default: return 'badge-gray';
  }
}

function getStatusBadge(status?: string): { label: string; color: string } {
  switch (status) {
    case 'delayed': return { label: 'Delayed', color: 'badge-red' };
    case 'boarding': return { label: 'Boarding', color: 'badge-blue' };
    case 'active':
    case 'airborne': return { label: 'En Route', color: 'badge-yellow' };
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

export default function DashboardPage() {
  const { operator } = useAuthStore();
  const [trips, setTrips] = useState<TripWithAlerts[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCompleted, setShowCompleted] = useState(false);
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
          setLastMileStats(prev => ({ ...prev, activeTravelers: snap.size }));
        }
      );

      // Driver total: the operator's declared fleet size from their profile is
      // authoritative (two drivers entered = total of two). Only fall back to
      // driver records when the profile count has not been set yet.
      const driverUnsub = onSnapshot(
        query(collection(db, 'drivers'), where('operatorId', '==', operator.uid), where('active', '==', true)),
        (snap) => {
          const declared = operator.availableDrivers ?? 0;
          setLastMileStats(prev => ({ ...prev, driversTotal: declared > 0 ? declared : snap.size }));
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
          setLastMileStats(prev => ({ ...prev, pendingRequests: snap.size }));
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

          setLastMileStats(prev => ({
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

  const activeTrips = trips.filter(t => t.status !== 'completed' && t.status !== 'canceled');
  const completedTrips = trips.filter(t => t.status === 'completed' || t.status === 'canceled');

  const firstName = operator?.name?.split(' ')[0] || 'Operator';
  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  const metrics = [
    { label: 'Active Travelers', value: String(lastMileStats.activeTravelers), icon: Users, tone: 'text-brand-300' },
    { label: 'Drivers', value: String(lastMileStats.driversTotal), icon: Car, tone: 'text-success-400' },
    { label: 'Rides Today', value: String(lastMileStats.ridesToday), icon: Navigation, tone: 'text-ember-400' },
    { label: 'Completed Rides', value: String(lastMileStats.completedRides), icon: CheckCircle, tone: 'text-accent-400' },
    {
      label: 'Avg Response',
      value: lastMileStats.avgResponseTime > 0 ? `${lastMileStats.avgResponseTime}m` : '—',
      icon: Clock,
      tone: 'text-warning-400',
    },
    { label: 'Pending Requests', value: String(lastMileStats.pendingRequests), icon: AlertTriangle, tone: 'text-warning-400' },
  ];

  const quickActions = [
    { to: '/travelers', label: 'Travelers', detail: 'Manage assigned travelers', icon: Users, tone: 'text-brand-300' },
    { to: '/live-map', label: 'Live Map', detail: 'Real-time traveler locations', icon: MapPin, tone: 'text-accent-400' },
    { to: '/ride-requests', label: 'Ride Requests', detail: `${lastMileStats.pendingRequests} pending`, icon: Radio, tone: 'text-brand-400' },
    { to: '/live', label: 'Live Operations', detail: 'Monitor active pickups', icon: Activity, tone: 'text-success-400' },
    { to: '/drivers', label: 'Drivers', detail: 'View and assign drivers', icon: Car, tone: 'text-warning-400' },
  ];

  return (
    <div className="space-y-8">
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
                <span className="ml-0.5 rounded-full bg-white/20 px-1.5 py-0.5 font-display text-[10px] leading-none">
                  {lastMileStats.pendingRequests}
                </span>
              )}
            </Link>
          </>
        }
      />

      {/* Trip stats */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Today's Arrivals" value={stats.today} icon={Plane} tone="brand" hint={todayLabel} />
        <StatCard
          label="At Risk"
          value={stats.atRisk}
          icon={AlertTriangle}
          tone={stats.atRisk > 0 ? 'danger' : 'neutral'}
          hint={stats.atRisk > 0 ? 'Trips with a delay risk' : 'No delay risks detected'}
        />
        <StatCard
          label="Active Pickups"
          value={stats.inProgress}
          icon={Car}
          tone="warning"
          hint="Scheduled, assigned or in progress"
        />
        <StatCard
          label="Completed Trips"
          value={stats.completed}
          icon={CheckCircle}
          tone="success"
          hint="Closed or canceled records"
        />
      </section>

      {/* Last Mile analytics */}
      {operator?.uid && (
        <section className="panel">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h2 className="section-title">Last mile operations</h2>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-success-500/25 bg-success-500/10 px-2.5 py-1 font-display text-[10px] uppercase tracking-[0.12em] text-success-400">
                <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-success-400" />
                Real-time
              </span>
            </div>
            <Link to="/live-map" className="text-sm font-medium text-brand-300 transition-colors hover:text-brand-400">
              Open live map
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            {metrics.map(({ label, value, icon: Icon, tone }) => (
              <div key={label} className="rounded-2xl border border-white/[0.06] bg-navy-800/60 p-3.5">
                <div className="flex items-center gap-2">
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${tone}`} />
                  <span className="truncate font-display text-[10px] uppercase tracking-[0.12em] text-ink-subtle">
                    {label}
                  </span>
                </div>
                <p className="mt-2 font-display text-2xl leading-none text-ink">{value}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Active trips */}
      <section>
        <SectionHeader
          title="Active trips"
          caption={`${activeTrips.length} in the pipeline`}
          action={
            <Link to="/travelers" className="btn-secondary">
              All travelers
              <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />

        {loading ? (
          <div className="flex items-center justify-center rounded-3xl border border-white/[0.07] bg-navy-800/40 py-16">
            <Loader2 className="h-7 w-7 animate-spin text-brand-400" />
          </div>
        ) : activeTrips.length === 0 ? (
          <EmptyState
            icon={Plane}
            title="No active trips"
            description="Arrivals you monitor will appear here as soon as they are created."
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {activeTrips.slice(0, 50).map((trip) => {
              const statusBadge = getStatusBadge(trip.status);
              const atRisk = trip.monitoringStatus === 'at_risk';
              return (
                <Link
                  key={trip.id}
                  to={`/travelers/${trip.id}`}
                  className={`group card-hover flex flex-col gap-3 p-4 ${
                    atRisk ? 'border-danger-500/25' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-navy-800/80 text-brand-300">
                        <Plane className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-ink">{trip.title}</h3>
                        <p className="mt-0.5 truncate text-xs text-ink-subtle">
                          {trip.flightNumber || 'No flight number'} · {formatDate(trip.arrivalTime)}
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-brand-300" />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-1 text-xs text-ink-muted">
                      <Clock className="h-3.5 w-3.5" />
                      {formatTime(trip.arrivalTime)}
                    </span>
                    <span className={statusBadge.color}>{statusBadge.label}</span>
                    {trip.monitoringStatus && (
                      <span className={getRiskColor(trip.monitoringStatus)}>
                        {atRisk ? 'Delay risk' : 'On time'}
                      </span>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* Completed trips */}
      {completedTrips.length > 0 && (
        <section className="card">
          <SectionHeader
            title="Completed trips"
            caption={`${completedTrips.length} archived`}
            action={
              <button
                onClick={() => setShowCompleted(!showCompleted)}
                className="rounded-full border border-white/10 bg-white/5 px-3.5 py-1.5 text-xs font-medium text-ink-muted transition-colors hover:border-white/20 hover:text-ink"
                aria-expanded={showCompleted}
              >
                {showCompleted ? 'Hide' : 'Show all'}
              </button>
            }
            className="mb-0"
          />

          {showCompleted ? (
            <div className="mt-4 divide-y divide-white/[0.06]">
              {completedTrips.slice(0, 50).map((trip) => {
                const statusBadge = getStatusBadge(trip.status);
                return (
                  <Link
                    key={trip.id}
                    to={`/travelers/${trip.id}`}
                    className="group flex items-center justify-between gap-4 py-3 transition-colors hover:bg-white/[0.02]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-navy-800/80 text-success-400">
                        <CheckCircle className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-medium text-ink-muted">{trip.title}</h3>
                        <p className="mt-0.5 truncate text-xs text-ink-subtle">
                          {trip.flightNumber || 'No flight number'} · {formatTime(trip.arrivalTime)} · {formatDate(trip.arrivalTime)}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className={statusBadge.color}>{statusBadge.label}</span>
                      <ArrowRight className="h-4 w-4 text-ink-subtle transition-transform group-hover:translate-x-0.5" />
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

      {/* Quick actions */}
      <section>
        <SectionHeader title="Quick actions" caption="Jump straight into daily tasks" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {quickActions.map(({ to, label, detail, icon: Icon, tone }) => (
            <Link
              key={to}
              to={to}
              className="group flex items-center gap-3 rounded-3xl border border-white/[0.07] bg-navy-700/50 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-500/30 hover:bg-navy-600/60"
            >
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-navy-800/70 ${tone}`}>
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-ink">{label}</span>
                <span className="block truncate text-xs text-ink-subtle">{detail}</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-brand-300" />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
