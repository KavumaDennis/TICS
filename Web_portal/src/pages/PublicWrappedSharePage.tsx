/**
 * PublicWrappedSharePage.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Public `/wrapped/:token` page for viral sharing of TICS Travel Wrapped
 * (both Traveler and Operator editions) with one-click 1080×1920 PNG Story Card
 * download powered by HTML5 Canvas.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { useCallback, useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { doc, getDoc } from 'firebase/firestore';
import {
  Sparkles,
  Download,
  Plane,
  ShieldCheck,
  Car,
  Globe,
  Award,
  Star,
  Copy,
  Check,
  AlertTriangle,
} from 'lucide-react';
import { db, functions } from '../lib/firebase';

interface PublicWrappedSnapshot {
  kind: 'traveler' | 'operator';
  year: number;
  displayName?: string;
  operatorName?: string;
  location?: string | null;
  mode?: 'traveler' | 'dreamer';
  stats?: any;
  highlights?: any;
  archetype?: {
    title: string;
    tagline: string;
    summary: string;
    paletteKey?: string;
  };
  award?: {
    title: string;
    tagline: string;
    summary: string;
  };
  resilience?: {
    disruptionsSurvived: number;
    estimatedMinutesSaved: number;
  };
  lastMile?: {
    ridesCompleted: number;
    groundDistanceKm: number;
    favoriteOperatorName?: string | null;
  };
  wanderlust?: {
    savedPlacesCount: number;
    topDreamDestination?: string | null;
  };
  rank?: {
    level: number;
    levelTitle: string;
    percentileTop: number;
  };
  nextYear?: {
    year: number;
    destination?: string | null;
  };
}

function downloadStoryCardPng(snapshot: PublicWrappedSnapshot) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Gradient background
  const grad = ctx.createLinearGradient(0, 0, 1080, 1920);
  grad.addColorStop(0, '#090D1F');
  grad.addColorStop(0.5, '#1E1B4B');
  grad.addColorStop(1, '#7C2D12');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1080, 1920);

  // Ambient glow circles
  ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
  ctx.beginPath();
  ctx.arc(920, 260, 320, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
  ctx.beginPath();
  ctx.arc(160, 1650, 340, 0, Math.PI * 2);
  ctx.fill();

  // Header badge
  ctx.fillStyle = '#FBBF24';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    snapshot.kind === 'operator'
      ? `TICS OPERATOR WRAPPED • ${snapshot.year}`
      : `TICS TRAVEL WRAPPED • ${snapshot.year}`,
    96,
    180,
  );

  const title =
    snapshot.kind === 'operator'
      ? snapshot.award?.title || 'TICS Verified Operator'
      : snapshot.archetype?.title || 'TICS Explorer';

  const subtitle =
    snapshot.kind === 'operator'
      ? snapshot.operatorName || 'TICS Partner'
      : `${snapshot.displayName || 'Explorer'} • Top ${snapshot.rank?.percentileTop ?? 15}% of TICS Explorers`;

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 84px system-ui, -apple-system, sans-serif';
  wrapText(ctx, title, 96, 330, 888, 96);

  ctx.fillStyle = '#FDE68A';
  ctx.font = '600 38px system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle, 96, 560);

  // Glass stats panel
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  roundRect(ctx, 84, 650, 912, 640, 44);
  ctx.fill();
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.38)';
  ctx.lineWidth = 3;
  ctx.stroke();

  const metrics: Array<[string, string]> =
    snapshot.kind === 'operator'
      ? [
          ['TRAVELERS MOVED', String(snapshot.stats?.totalTravelersMoved ?? 0)],
          ['COMPLETED PICKUPS', String(snapshot.stats?.completedPickups ?? 0)],
          ['GROUND DISTANCE', `${Number(snapshot.stats?.totalGroundKm ?? 0).toLocaleString()} km`],
          ['AVERAGE RATING', `${Number(snapshot.stats?.averageRating ?? 5).toFixed(1)} ★`],
        ]
      : [
          ['DISTANCE COVERED', `${Number(snapshot.stats?.totalDistanceKm ?? 0).toLocaleString()} km`],
          ['JOURNEYS LOGGED', String(snapshot.stats?.totalTrips ?? 0)],
          ['COUNTRIES VISITED', String(Math.max(1, Number(snapshot.stats?.countriesCount ?? 0)))],
          ['DISRUPTIONS SURVIVED', String(snapshot.resilience?.disruptionsSurvived ?? 0)],
        ];

  metrics.forEach(([label, val], idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = 140 + col * 430;
    const y = 760 + row * 260;

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 26px system-ui, -apple-system, sans-serif';
    ctx.fillText(label, x, y);

    ctx.fillStyle = idx === 0 ? '#FBBF24' : '#FFFFFF';
    ctx.font = '800 72px system-ui, -apple-system, sans-serif';
    ctx.fillText(val, x, y + 86);
  });

  // Summary quote
  const summary =
    snapshot.kind === 'operator'
      ? snapshot.award?.summary || ''
      : snapshot.archetype?.summary || '';

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 36px system-ui, -apple-system, sans-serif';
  wrapText(ctx, `"${summary}"`, 96, 1410, 888, 52);

  // Footer
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.font = '600 30px system-ui, -apple-system, sans-serif';
  ctx.fillText('Unwrap your year in travel with TICS', 96, 1790);

  const link = document.createElement('a');
  link.download = `TICS-${snapshot.kind}-wrapped-${snapshot.year}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
) {
  const words = text.split(' ');
  let line = '';
  let curY = y;
  for (let i = 0; i < words.length; i++) {
    const test = line + words[i] + ' ';
    if (ctx.measureText(test).width > maxWidth && i > 0) {
      ctx.fillText(line.trim(), x, curY);
      line = words[i] + ' ';
      curY += lineHeight;
    } else {
      line = test;
    }
  }
  if (line.trim()) ctx.fillText(line.trim(), x, curY);
}

export default function PublicWrappedSharePage() {
  const { token } = useParams<{ token: string }>();
  const [wrapped, setWrapped] = useState<PublicWrappedSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const fn = httpsCallable<{ token: string }, { ok: boolean; wrapped: PublicWrappedSnapshot }>(
        functions,
        'getPublicWrappedShare',
      );
      const res = await fn({ token });
      setWrapped(res.data.wrapped);
    } catch {
      try {
        const snap = await getDoc(doc(db, 'wrappedShareLinks', token));
        if (!snap.exists()) throw new Error('This TICS Travel Wrapped link was not found.');
        const data = snap.data();
        if (!data.active || (data.expiresAt && Date.parse(data.expiresAt) < Date.now())) {
          throw new Error('This TICS Travel Wrapped link has expired.');
        }
        setWrapped(data.snapshot as PublicWrappedSnapshot);
      } catch (inner: any) {
        setError(inner?.message || 'Unable to load this Travel Wrapped.');
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#090D1F] via-[#1E1B4B] to-[#431407] px-4 py-10 text-ink">
      <div className="mx-auto max-w-2xl space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-400/35 bg-amber-400/15 px-3.5 py-1.5 text-xs font-semibold tracking-wider text-amber-300">
            <Sparkles className="h-3.5 w-3.5" />
            TICS {wrapped?.year ?? new Date().getFullYear()} WRAPPED
          </div>
          {wrapped && (
            <div className="flex items-center gap-2">
              <button
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs text-white hover:bg-white/15"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Link Copied' : 'Copy Link'}
              </button>
              <button
                onClick={() => downloadStoryCardPng(wrapped)}
                className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
              >
                <Download className="h-3.5 w-3.5" />
                Download Story Card
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="rounded-3xl border border-white/15 bg-white/5 p-12 text-center text-sm text-slate-300">
            Unwrapping travel passport…
          </div>
        ) : error || !wrapped ? (
          <div className="rounded-3xl border border-red-400/30 bg-red-500/10 p-10 text-center">
            <AlertTriangle className="mx-auto h-10 w-10 text-amber-300" />
            <h1 className="mt-3 text-xl font-bold text-white">Wrapped Link Unavailable</h1>
            <p className="mt-1 text-sm text-slate-300">{error || 'This link may have expired.'}</p>
            <Link
              to="/login"
              className="mt-5 inline-flex items-center rounded-full bg-amber-400 px-6 py-2.5 text-xs font-bold text-slate-950"
            >
              Open TICS Portal
            </Link>
          </div>
        ) : wrapped.kind === 'operator' ? (
          /* ── OPERATOR WRAPPED PUBLIC CARD ── */
          <div className="space-y-5">
            <div className="rounded-3xl border border-amber-400/35 bg-white/10 p-7 backdrop-blur-md">
              <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-amber-300">
                <Award className="h-4 w-4" />
                {wrapped.year} Operator Honor
              </div>
              <h1 className="mt-2 text-3xl font-extrabold text-white">{wrapped.award?.title}</h1>
              <p className="mt-1 text-sm font-medium text-amber-200">{wrapped.operatorName}</p>
              <p className="mt-3 text-sm leading-relaxed text-slate-200">{wrapped.award?.summary}</p>
            </div>

            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
              <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                <p className="text-[11px] uppercase text-slate-400">Travelers Moved</p>
                <p className="mt-1 text-2xl font-extrabold text-amber-300">
                  {Number(wrapped.stats?.totalTravelersMoved ?? 0).toLocaleString()}
                </p>
              </div>
              <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                <p className="text-[11px] uppercase text-slate-400">Pickups Done</p>
                <p className="mt-1 text-2xl font-extrabold text-white">
                  {Number(wrapped.stats?.completedPickups ?? 0).toLocaleString()}
                </p>
              </div>
              <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                <p className="text-[11px] uppercase text-slate-400">Ground Distance</p>
                <p className="mt-1 text-2xl font-extrabold text-emerald-300">
                  {Number(wrapped.stats?.totalGroundKm ?? 0).toLocaleString()} km
                </p>
              </div>
              <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                <p className="text-[11px] uppercase text-slate-400">Rating</p>
                <p className="mt-1 flex items-center gap-1 text-2xl font-extrabold text-amber-300">
                  {Number(wrapped.stats?.averageRating ?? 5).toFixed(1)}
                  <Star className="h-5 w-5 fill-amber-300 text-amber-300" />
                </p>
              </div>
            </div>
          </div>
        ) : (
          /* ── TRAVELER WRAPPED PUBLIC PASSPORT CARD ── */
          <div className="space-y-5">
            <div className="rounded-3xl border border-amber-400/40 bg-white/10 p-7 backdrop-blur-md">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs uppercase tracking-widest text-amber-300">
                  {wrapped.displayName}&apos;s {wrapped.year} Archetype
                </span>
                <span className="rounded-full bg-amber-400/20 px-3 py-0.5 text-xs font-semibold text-amber-200">
                  Top {wrapped.rank?.percentileTop ?? 15}% of TICS Explorers
                </span>
              </div>
              <h1 className="mt-2 text-3xl font-extrabold text-white sm:text-4xl">
                {wrapped.archetype?.title}
              </h1>
              <p className="mt-1 text-sm font-medium text-amber-200">
                &ldquo;{wrapped.archetype?.tagline}&rdquo;
              </p>
              <p className="mt-4 text-sm leading-relaxed text-slate-200">
                {wrapped.archetype?.summary}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
              <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                <Plane className="h-4 w-4 text-amber-300" />
                <p className="mt-2 text-2xl font-extrabold text-amber-300">
                  {Number(wrapped.stats?.totalDistanceKm ?? 0).toLocaleString()} km
                </p>
                <p className="text-[11px] text-slate-400">Distance Covered</p>
              </div>
              <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                <Globe className="h-4 w-4 text-sky-300" />
                <p className="mt-2 text-2xl font-extrabold text-white">
                  {Math.max(1, Number(wrapped.stats?.countriesCount ?? 0))}
                </p>
                <p className="text-[11px] text-slate-400">Countries</p>
              </div>
              <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                <ShieldCheck className="h-4 w-4 text-emerald-300" />
                <p className="mt-2 text-2xl font-extrabold text-white">
                  {Number(wrapped.resilience?.disruptionsSurvived ?? 0)}
                </p>
                <p className="text-[11px] text-slate-400">Disruptions Survived</p>
              </div>
              <div className="rounded-2xl border border-white/15 bg-white/5 p-4">
                <Car className="h-4 w-4 text-purple-300" />
                <p className="mt-2 text-2xl font-extrabold text-white">
                  {Number(wrapped.lastMile?.ridesCompleted ?? 0)}
                </p>
                <p className="text-[11px] text-slate-400">Last-Mile Pickups</p>
              </div>
            </div>

            {wrapped.nextYear?.destination && (
              <div className="rounded-2xl border border-white/15 bg-white/5 p-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-amber-300">
                    {wrapped.nextYear.year} Forecast
                  </p>
                  <p className="mt-0.5 text-lg font-bold text-white">
                    Next up: {wrapped.nextYear.destination}
                  </p>
                </div>
                <span className="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs text-slate-200">
                  Level {wrapped.rank?.level ?? 1} • {wrapped.rank?.levelTitle}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Viral App Acquisition Footer */}
        <div className="rounded-3xl border border-white/15 bg-black/30 p-6 text-center">
          <p className="text-sm font-semibold text-white">Want your own Year in Travel?</p>
          <p className="mt-1 text-xs text-slate-300">
            Track flights, survive disruptions, coordinate verified airport pickups, and unwrap your travel story on TICS.
          </p>
        </div>
      </div>
    </div>
  );
}
