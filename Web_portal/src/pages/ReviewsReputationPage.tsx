import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Star,
  Award,
  ShieldCheck,
  MessageSquareQuote,
  Tag,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import FilterTabs from '../components/ui/FilterTabs';
import EmptyState from '../components/ui/EmptyState';
import { CardGridSkeleton } from '../components/ui/Skeleton';

interface VerifiedReviewDoc {
  id: string;
  entityType?: 'travelRequest' | 'assignment';
  entityId?: string;
  operatorId?: string;
  travelerId?: string;
  travelerName?: string;
  rating: number;
  comment?: string;
  tags?: string[];
  verified?: boolean;
  createdAt?: any;
}

type RatingFilter = 'all' | '5' | '4' | '3_or_less';

function toMillis(val: any): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDate(val: any): string {
  const ms = toMillis(val);
  if (!ms) return 'Recent';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function ReviewsReputationPage() {
  const { operator } = useAuthStore();
  const [reviews, setReviews] = useState<VerifiedReviewDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RatingFilter>('all');

  useEffect(() => {
    if (!operator?.uid) {
      setLoading(false);
      return;
    }
    const db = getFirebaseFirestore();
    const q = query(collection(db, 'reviews'), where('operatorId', '==', operator.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VerifiedReviewDoc, 'id'>) }));
        rows.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        setReviews(rows);
        setError(null);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load verified reviews:', err);
        setError(err?.message || 'Unable to load verified reviews.');
        setLoading(false);
      },
    );
    return () => unsub();
  }, [operator?.uid]);

  const stats = useMemo(() => {
    const count = reviews.length;
    const sum = reviews.reduce((acc, r) => acc + (Number(r.rating) || 0), 0);
    const computedAvg = count > 0 ? sum / count : Number(operator?.rating ?? operator?.averageRating ?? 0);
    const totalReviews = count || Number(operator?.reviewCount ?? operator?.totalRatings ?? 0);

    const distribution: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    const tagCounts = new Map<string, number>();

    reviews.forEach((r) => {
      const star = Math.max(1, Math.min(5, Math.round(Number(r.rating) || 5)));
      distribution[star] = (distribution[star] || 0) + 1;
      if (Array.isArray(r.tags)) {
        r.tags.forEach((tag) => {
          const clean = String(tag).trim();
          if (clean) tagCounts.set(clean, (tagCounts.get(clean) || 0) + 1);
        });
      }
    });

    const topTags = Array.from(tagCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);

    const isPremier =
      operator?.verifiedTier === 'premier' || (computedAvg >= 4.7 && totalReviews >= 5);

    return {
      average: computedAvg,
      totalReviews,
      fiveStarCount: distribution[5],
      distribution,
      topTags,
      tier: isPremier ? 'Premier Partner' : 'Verified Operator',
      isPremier,
      reviewsNeededForPremier: Math.max(0, 5 - totalReviews),
    };
  }, [reviews, operator]);

  const visibleReviews = useMemo(() => {
    if (filter === 'all') return reviews;
    if (filter === '5') return reviews.filter((r) => Math.round(r.rating) === 5);
    if (filter === '4') return reviews.filter((r) => Math.round(r.rating) === 4);
    return reviews.filter((r) => Math.round(r.rating) <= 3);
  }, [reviews, filter]);

  const filterOptions = [
    { value: 'all' as const, label: 'All Reviews', count: reviews.length },
    { value: '5' as const, label: '5 Stars', count: stats.distribution[5] },
    { value: '4' as const, label: '4 Stars', count: stats.distribution[4] },
    {
      value: '3_or_less' as const,
      label: '3 Stars & Below',
      count: stats.distribution[3] + stats.distribution[2] + stats.distribution[1],
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Star}
        eyebrow="Verified Marketplace Trust"
        title="Reviews & Reputation"
        description="Post-trip ratings submitted by verified travelers after completing pickups or bookings inside TICS."
        actions={
          <Link to="/wrapped" className="btn-secondary">
            <Sparkles className="h-4 w-4" />
            Year Wrapped
          </Link>
        }
      />

      {error && (
        <div className="card border-danger-500/35 bg-danger-500/10 px-4 py-3 text-xs text-danger-300" role="alert">
          {error}
        </div>
      )}

      <section className="grid grid-cols-2 gap-3 lg:gap-4 xl:grid-cols-4" aria-label="Reputation summary">
        <StatCard
          index={0}
          label="Verified Rating"
          value={stats.totalReviews > 0 ? `${stats.average.toFixed(1)} ★` : '—'}
          icon={Star}
          tone="warning"
          hint={stats.totalReviews > 0 ? `From ${stats.totalReviews} verified reviews` : 'Awaiting first review'}
        />
        <StatCard
          index={1}
          label="Trust Tier"
          value={stats.tier}
          icon={Award}
          tone={stats.isPremier ? 'success' : 'brand'}
          hint={
            stats.isPremier
              ? 'Top ranking in traveler discovery'
              : `${stats.reviewsNeededForPremier} more 4.7★+ reviews for Premier`
          }
        />
        <StatCard
          index={2}
          label="5-Star Reviews"
          value={stats.fiveStarCount}
          icon={ShieldCheck}
          tone="success"
          hint={
            reviews.length > 0
              ? `${Math.round((stats.fiveStarCount / reviews.length) * 100)}% of all feedback`
              : 'No reviews yet'
          }
        />
        <StatCard
          index={3}
          label="Acceptance Rate"
          value={operator?.acceptanceRate != null ? `${operator.acceptanceRate}%` : '—'}
          icon={MessageSquareQuote}
          tone="brand"
          hint={
            operator?.avgResponseMinutes != null
              ? `Avg reply ${operator.avgResponseMinutes}m`
              : 'Tracked automatically'
          }
        />
      </section>

      {/* Rating Breakdown + Top Tags */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="section-title mb-3 text-sm">Rating Distribution</h2>
          <div className="space-y-2.5">
            {[5, 4, 3, 2, 1].map((star) => {
              const count = stats.distribution[star] || 0;
              const pct = reviews.length > 0 ? Math.round((count / reviews.length) * 100) : 0;
              return (
                <div key={star} className="flex items-center gap-3 text-xs">
                  <span className="w-12 shrink-0 font-data text-ink-muted">{star} ★</span>
                  <div className="h-2 flex-1 overflow-hidden bg-white/10">
                    <div
                      className={`h-full transition-all duration-500 ${
                        star >= 4 ? 'bg-brand-500' : star === 3 ? 'bg-warning-400' : 'bg-danger-400'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="w-12 shrink-0 text-right font-data text-ink-subtle">
                    {count} ({pct}%)
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card p-5">
          <h2 className="section-title mb-3 flex items-center gap-2 text-sm">
            <Tag className="h-4 w-4 text-brand-300" />
            Most Praised Highlights
          </h2>
          {stats.topTags.length === 0 ? (
            <p className="text-xs text-ink-muted">
              Traveler highlight tags (e.g., Punctual, Clean Vehicle, Great Communication) will appear here as verified reviews come in.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {stats.topTags.map(([tag, count]) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1.5 border border-brand-500/30 bg-brand-600/15 px-3 py-1.5 text-xs text-brand-200"
                >
                  <span>{tag}</span>
                  <span className="font-data text-2xs text-brand-300">×{count}</span>
                </span>
              ))}
            </div>
          )}
        </section>
      </div>

      <FilterTabs
        options={filterOptions}
        value={filter}
        onChange={setFilter}
        label="Filter reviews by star rating"
      />

      {loading ? (
        <CardGridSkeleton count={4} columns="xl:grid-cols-2" />
      ) : visibleReviews.length === 0 ? (
        <EmptyState
          icon={Star}
          title={filter === 'all' ? 'No verified reviews yet' : 'No reviews match this rating'}
          description="Travelers earn +50 Explorer XP when they submit a verified review right after completing a pickup or booking with you."
          action={
            <Link to="/profile" className="btn-secondary">
              Polish Operator Profile
              <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {visibleReviews.map((review) => (
            <article key={review.id} className="card flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1 text-warning-400" aria-label={`${review.rating} out of 5 stars`}>
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Star
                        key={i}
                        className={`h-3.5 w-3.5 ${
                          i <= Math.round(review.rating) ? 'fill-warning-400 text-warning-400' : 'text-white/20'
                        }`}
                      />
                    ))}
                    <span className="ml-1.5 font-data text-xs text-ink">{Number(review.rating).toFixed(1)}</span>
                  </div>
                  <p className="mt-1 text-2xs text-ink-subtle">
                    {review.travelerName || 'Verified Traveler'} · {formatDate(review.createdAt)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {review.entityType && (
                    <span className="badge-blue">
                      {review.entityType === 'assignment' ? 'Pickup' : 'Booking'}
                    </span>
                  )}
                  <span className="badge-green">
                    <ShieldCheck className="h-3 w-3" /> Verified
                  </span>
                </div>
              </div>

              {review.comment ? (
                <p className="text-sm leading-relaxed text-ink">“{review.comment}”</p>
              ) : (
                <p className="text-xs italic text-ink-subtle">Rated without written comment.</p>
              )}

              {Array.isArray(review.tags) && review.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {review.tags.map((tag) => (
                    <span
                      key={tag}
                      className="border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-2xs text-ink-muted"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
