/**
 * OperatorWrappedPage.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * B2B Operator Year Wrapped inside the TICS Web Portal.
 * Celebrates an operator's yearly performance (travelers moved, pickups,
 * ground km, disruption assists, rating) with one-click public share link
 * creation and downloadable 1080×1920 social story card.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { useCallback, useEffect, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { collection, doc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import {
  Sparkles,
  Award,
  Users,
  Car,
  ShieldCheck,
  Star,
  Share2,
  RefreshCw,
  Check,
  ExternalLink,
} from 'lucide-react';
import { db, functions } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';

interface OperatorWrapped {
  year: number;
  operatorId: string;
  operatorName: string;
  location: string | null;
  generatedAt: string;
  stats: {
    totalTravelersMoved: number;
    completedPickups: number;
    totalGroundKm: number;
    totalGroundHours: number;
    completedBookings: number;
    disruptionsAssisted: number;
    averageRating: number;
    totalReviews: number;
    fleetSize: number;
    acceptanceRate: number | null;
    avgResponseMinutes: number | null;
    busiestMonth: string | null;
  };
  award: {
    title: string;
    tagline: string;
    summary: string;
    paletteKey: string;
  };
}

function randomToken(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export default function OperatorWrappedPage() {
  const { user, operator } = useAuthStore();
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [wrapped, setWrapped] = useState<OperatorWrapped | null>(null);
  const [loading, setLoading] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const computeLocalFallback = useCallback(
    async (uid: string, targetYear: number): Promise<OperatorWrapped> => {
      const [assignSnap, reqSnap, recSnap, driversSnap] = await Promise.all([
        getDocs(query(collection(db, 'assignments'), where('operatorId', '==', uid))).catch(() => null),
        getDocs(query(collection(db, 'travelRequests'), where('operatorId', '==', uid))).catch(() => null),
        getDocs(query(collection(db, 'recoveryPlans'), where('operatorId', '==', uid))).catch(() => null),
        getDocs(query(collection(db, 'drivers'), where('operatorId', '==', uid))).catch(() => null),
      ]);

      const toDate = (val: any): Date | null => {
        if (!val) return null;
        if (typeof val.toDate === 'function') return val.toDate();
        if (typeof val.toMillis === 'function') return new Date(val.toMillis());
        const parsed = new Date(val);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
      };
      const inTargetYear = (val: any): boolean => {
        const d = toDate(val);
        return d ? d.getFullYear() === targetYear : false;
      };
      const monthCounts = new Map<number, number>();
      const bumpMonth = (val: any) => {
        const d = toDate(val);
        if (d && d.getFullYear() === targetYear) {
          monthCounts.set(d.getMonth(), (monthCounts.get(d.getMonth()) ?? 0) + 1);
        }
      };

      const travelers = new Set<string>();
      let completedPickups = 0;
      let totalMeters = 0;
      let totalSec = 0;

      (assignSnap?.docs ?? []).forEach((d) => {
        const data = d.data();
        const ts = data.completedAt || data.assignedAt || data.createdAt;
        if (!inTargetYear(ts)) return;
        bumpMonth(ts);
        if (typeof data.travelerId === 'string') travelers.add(data.travelerId);
        if (data.status === 'completed') {
          completedPickups++;
          totalMeters += typeof data.finalDistanceMeters === 'number' ? data.finalDistanceMeters : 22_000;
          totalSec += typeof data.rideDurationSeconds === 'number' ? data.rideDurationSeconds : 2100;
        }
      });

      let completedBookings = 0;
      let handledRequests = 0;
      let acceptedRequests = 0;
      (reqSnap?.docs ?? []).forEach((d) => {
        const data = d.data();
        const ts = data.completedAt || data.confirmedAt || data.createdAt;
        if (!inTargetYear(ts)) return;
        bumpMonth(ts);
        if (typeof data.travelerId === 'string') travelers.add(data.travelerId);
        if (data.status !== 'pending') handledRequests++;
        if (data.status === 'accepted' || data.status === 'confirmed' || data.status === 'completed') {
          acceptedRequests++;
        }
        if (data.status === 'completed' || data.status === 'confirmed') completedBookings++;
      });

      const disruptionsAssisted = (recSnap?.docs ?? []).filter((d) => {
        const data = d.data();
        return inTargetYear(data.updatedAt || data.createdAt);
      }).length;

      let busiestMonth: string | null = null;
      let maxMonthCount = 0;
      monthCounts.forEach((count, mIdx) => {
        if (count > maxMonthCount) {
          maxMonthCount = count;
          busiestMonth = new Date(targetYear, mIdx, 1).toLocaleString('en-US', { month: 'long' });
        }
      });

      const opName = operator?.lodgeName || operator?.name || 'TICS Operator';
      const avgRating = Number(operator?.rating ?? operator?.averageRating ?? 5.0);
      const totalReviews = Number(operator?.reviewCount ?? operator?.totalRatings ?? 0);
      const totalGroundKm = Math.round(totalMeters / 1000);
      const computedAcceptance =
        operator?.acceptanceRate != null
          ? Number(operator.acceptanceRate)
          : handledRequests > 0
            ? Math.round((acceptedRequests / handledRequests) * 100)
            : null;

      return {
        year: targetYear,
        operatorId: uid,
        operatorName: opName,
        location: operator?.location || operator?.country || null,
        generatedAt: new Date().toISOString(),
        stats: {
          totalTravelersMoved: Math.max(travelers.size, completedPickups),
          completedPickups,
          totalGroundKm,
          totalGroundHours: Math.round((totalSec / 3600) * 10) / 10,
          completedBookings,
          disruptionsAssisted,
          averageRating: avgRating,
          totalReviews,
          fleetSize: driversSnap?.size || Number(operator?.fleetSize || 1),
          acceptanceRate: computedAcceptance,
          avgResponseMinutes: operator?.avgResponseMinutes ?? null,
          busiestMonth,
        },
        award: {
          title: disruptionsAssisted >= 3 ? 'Guardian of the Last Mile' : 'Five-Star Hospitality Pioneer',
          tagline: 'Trusted by travelers from touchdown to check-in.',
          summary: `Across ${completedPickups} pickups and ${totalGroundKm.toLocaleString()} km, ${opName} delivered ${avgRating.toFixed(1)}★ hospitality in ${targetYear}.`,
          paletteKey: 'savannah',
        },
      };
    },
    [operator],
  );

  const loadWrapped = useCallback(
    async (targetYear: number, forceRefresh = false) => {
      if (!user?.uid) return;
      setLoading(true);
      setShareUrl(null);
      try {
        const fn = httpsCallable<
          { year: number; forceRefresh: boolean },
          { ok: boolean; wrapped: OperatorWrapped }
        >(functions, 'generateOperatorWrapped');
        const res = await fn({ year: targetYear, forceRefresh });
        if (res.data?.ok && res.data.wrapped) {
          setWrapped(res.data.wrapped);
          setLoading(false);
          return;
        }
      } catch {
        // Fall back to direct Firestore calculation
      }
      const fallback = await computeLocalFallback(user.uid, targetYear);
      setWrapped(fallback);
      setLoading(false);
    },
    [user?.uid, computeLocalFallback],
  );

  useEffect(() => {
    loadWrapped(year, false);
  }, [year, loadWrapped]);

  const handleShare = async () => {
    if (!user?.uid || !wrapped || sharing) return;
    setSharing(true);
    try {
      const fn = httpsCallable<
        { year: number; kind: 'operator' },
        { ok: boolean; token: string; sharePath: string }
      >(functions, 'createWrappedShareLink');
      const res = await fn({ year: wrapped.year, kind: 'operator' });
      const url = `${window.location.origin}${res.data.sharePath}`;
      setShareUrl(url);
      await navigator.clipboard.writeText(url).catch(() => null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      const token = randomToken();
      await setDoc(doc(db, 'wrappedShareLinks', token), {
        ownerId: user.uid,
        kind: 'operator',
        year: wrapped.year,
        active: true,
        views: 0,
        expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString(),
        snapshot: {
          kind: 'operator',
          year: wrapped.year,
          operatorName: wrapped.operatorName,
          location: wrapped.location,
          stats: wrapped.stats,
          award: wrapped.award,
        },
        createdAt: serverTimestamp(),
      });
      const url = `${window.location.origin}/wrapped/${token}`;
      setShareUrl(url);
      await navigator.clipboard.writeText(url).catch(() => null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-400/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
            <Sparkles className="h-3.5 w-3.5" /> Operator Year Wrapped
          </span>
          <h1 className="page-title mt-2">Your {year} Operations Story</h1>
          <p className="text-sm text-ink-muted">
            Celebrate your fleet&apos;s impact and share your verified TICS hospitality badge.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {[currentYear, currentYear - 1].map((y) => (
            <button
              key={y}
              onClick={() => setYear(y)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                year === y
                  ? 'bg-amber-400 text-slate-950'
                  : 'border border-white/15 bg-white/5 text-ink-muted hover:text-ink'
              }`}
            >
              {y}
            </button>
          ))}
          <button
            onClick={() => loadWrapped(year, true)}
            disabled={loading}
            className="btn-secondary rounded-full text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            onClick={handleShare}
            disabled={!wrapped || sharing}
            className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-60"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Share2 className="h-3.5 w-3.5" />}
            {sharing ? 'Creating Link…' : copied ? 'Share Link Copied!' : 'Share Public Card'}
          </button>
        </div>
      </div>

      {shareUrl && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-success-500/35 bg-success-500/10 px-4 py-3 text-xs text-success-300">
          <span>Public Wrapped card ready (includes 1080×1920 PNG Story download): {shareUrl}</span>
          <a
            href={shareUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-white underline"
          >
            Preview <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      )}

      {loading || !wrapped ? (
        <div className="card p-12 text-center text-sm text-ink-muted">
          Aggregating your {year} operator milestones…
        </div>
      ) : (
        <div className="space-y-6">
          {/* Hero Award Banner */}
          <div className="relative overflow-hidden border border-brand-400/35 bg-gradient-to-br from-navy-900 via-navy-700 to-brand-700/40 p-8">
            <div className="flex items-center gap-2 font-sharetech text-xs uppercase tracking-widest text-warning-300">
              <Award className="h-4 w-4" />
              {year} TICS Operator Award
            </div>
            <h2 className="mt-2 font-sharetech text-3xl text-ink">{wrapped.award.title}</h2>
            <p className="mt-1 text-sm font-medium text-brand-200">&ldquo;{wrapped.award.tagline}&rdquo;</p>
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-ink-muted">{wrapped.award.summary}</p>
          </div>

          {/* KPI Grid */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="card p-5">
              <Users className="h-5 w-5 text-warning-400" />
              <p className="mt-3 font-data text-3xl text-ink">
                {wrapped.stats.totalTravelersMoved.toLocaleString()}
              </p>
              <p className="text-xs text-ink-muted">Travelers Moved Safely</p>
            </div>
            <div className="card p-5">
              <Car className="h-5 w-5 text-brand-300" />
              <p className="mt-3 font-data text-3xl text-ink">
                {wrapped.stats.totalGroundKm.toLocaleString()} km
              </p>
              <p className="text-xs text-ink-muted">
                Across {wrapped.stats.completedPickups} Completed Pickups
              </p>
            </div>
            <div className="card p-5">
              <ShieldCheck className="h-5 w-5 text-success-400" />
              <p className="mt-3 font-data text-3xl text-ink">
                {wrapped.stats.disruptionsAssisted}
              </p>
              <p className="text-xs text-ink-muted">Disrupted Journeys Assisted</p>
            </div>
            <div className="card p-5">
              <Star className="h-5 w-5 fill-warning-400 text-warning-400" />
              <p className="mt-3 font-data text-3xl text-warning-300">
                {wrapped.stats.averageRating.toFixed(1)} ★
              </p>
              <p className="text-xs text-ink-muted">
                {wrapped.stats.acceptanceRate != null ? `${wrapped.stats.acceptanceRate}% Acceptance` : 'Acceptance tracked'}
                {' • '}
                {wrapped.stats.avgResponseMinutes != null ? `${wrapped.stats.avgResponseMinutes}m Avg Response` : 'Response tracked'}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
