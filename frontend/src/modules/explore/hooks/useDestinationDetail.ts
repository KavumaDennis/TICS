/**
 * useDestinationDetail.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Hook for loading full destination details including weather, nearby places,
 * events, reviews, travel requirements, and emergency contacts.
 * Falls back to sample data when Firestore returns empty.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuthStore } from '@/src/store/useAuthStore';
import { toast } from '@/src/components/ui/ToastProvider';
import { haptics } from '@/src/motion/haptics';
import { ExploreService } from '@/src/modules/explore/services';
import { DestinationCache } from '@/src/modules/explore/services/discovery/DestinationCache';
import { FirestoreExploreRepository } from '@/src/modules/explore/services/firestore/FirestoreExploreRepository';
import { isExploreFirestoreMode, isOpenStreetMapEnabled } from '@/src/modules/explore/config/exploreConfig';
import { OpenStreetMapProvider } from '@/src/modules/explore/services/discovery/providers/OpenStreetMapProvider';
import { toDestination } from '@/src/modules/explore/services/discovery/DestinationAggregator';
import {
  enrichDestinations,
} from '@/src/modules/explore/services/discovery/DestinationImageService';
import {
  DestinationDetailEnricher,
  type EnrichedDestination,
} from '@/src/modules/explore/services/ai/DestinationDetailEnricher';
import {
  DESTINATION_FALLBACK_IMAGE,
  resolveDestinationImage,
} from '@/src/modules/explore/utils';
import type {
  Destination,
  DestinationReview,
  Event,
  ServiceResponse,
} from '@/src/modules/explore/types';

/* ── Types ──────────────────────────────────────────────────────────────────── */

interface UseDestinationDetailReturn {
  destination: EnrichedDestination | null;
  events: Event[];
  relatedDestinations: Destination[];
  reviews: DestinationReview[];
  loading: boolean;
  refreshing: boolean;
  enriching: boolean;
  error: string | null;
  saving: boolean;
  isSaved: boolean;
  refresh: (forceAI?: boolean) => Promise<void>;
  saveDestination: () => Promise<boolean>;
  unsaveDestination: () => Promise<boolean>;
  submitReview: (input: { rating: number; text: string }) => Promise<boolean>;
}

/* ── Hook ───────────────────────────────────────────────────────────────────── */

export function useDestinationDetail(
  destinationId: string
): UseDestinationDetailReturn {
  const [destination, setDestination] = useState<EnrichedDestination | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [relatedDestinations, setRelatedDestinations] = useState<Destination[]>([]);
  const [reviews, setReviews] = useState<DestinationReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saving = false;
  const [isSaved, setIsSaved] = useState(false);
  const requestIdRef = useRef(0);

  const user = useAuthStore((s: any) => s.user);
  const userId = user?.uid ?? '';

  /* ── Load saved state ─────────────────────────────────────────────────────── */

  useEffect(() => {
    if (!userId || !destinationId) {
      setIsSaved(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { collection, getDocs, query, where } = await import('firebase/firestore');
        const { getFirebaseFirestore } = await import('@/src/firebase/firebaseApp');
        const db = getFirebaseFirestore();
        const q = query(
          collection(db, 'savedPlaces'),
          where('userId', '==', userId),
          where('destinationId', '==', destinationId)
        );
        const snap = await getDocs(q);
        if (!cancelled) {
          setIsSaved(!snap.empty);
        }
      } catch {
        // Non-fatal — keep default false
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, destinationId]);

  /* ── Load destination ─────────────────────────────────────────────────────── */

  /**
   * IMAGE PERSISTENCE GUARANTEE — card → detail.
   * A destination without a usable image is enriched live (Wikipedia →
   * Wikimedia Commons → Pexels → Openverse, cached 30 days). If even that
   * fails, the deterministic remote fallback is installed so the detail
   * gallery ALWAYS has an image, exactly like the card did.
   */
  const ensureImage = useCallback(async (dest: Destination): Promise<Destination> => {
    if (resolveDestinationImage(dest as any)) return dest;
    try {
      await enrichDestinations([dest]);
    } catch {
      // fall through to deterministic fallback
    }
    if (!resolveDestinationImage(dest as any)) {
      dest.images = [{ url: DESTINATION_FALLBACK_IMAGE, caption: '', credit: '' }];
    }
    // Keep the cache in sync so a reopen shows the same image instantly.
    DestinationCache.set(dest);
    return dest;
  }, []);

  const loadDestination = useCallback(async (options?: { forceAI?: boolean; isRefresh?: boolean }) => {
    if (!destinationId) return;
    const requestId = ++requestIdRef.current;
    if (options?.isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      let resolved: Destination | null = null;

      // 1. Check in-memory cache first for instant paint, but STILL load
      //    events, related destinations, analytics, and AI enrichment below.
      const cached = DestinationCache.get(destinationId);
      if (cached) {
        resolved = await ensureImage(cached);
        if (requestId !== requestIdRef.current) return;
        setDestination({ ...resolved, enrichmentSource: 'firestore' });
        setLoading(false);
      }

      // 2. If not cached, try Firestore
      if (!resolved) {
        const destResult = await ExploreService.getDestinationById(destinationId);
        if (requestId !== requestIdRef.current) return;
        if (destResult.data) {
          resolved = await ensureImage(destResult.data);
          if (requestId !== requestIdRef.current) return;
          setDestination({ ...resolved, enrichmentSource: 'firestore' });
          setLoading(false);
        }
      }

      // 3. If still not found, try live OSM lookup (only when enabled)
      if (!resolved) {
        let liveDest: Destination | null = null;
        try {
          if (
            isOpenStreetMapEnabled() &&
            /^tics:openstreetmap:|^escape_tics:openstreetmap:/.test(destinationId)
          ) {
            const osmId = destinationId.replace(/^escape_/, '');
            const ticsDest = await OpenStreetMapProvider.getById?.(osmId);
            if (ticsDest) {
              liveDest = toDestination(ticsDest);
            }
          }
        } catch (osmErr) {
          console.warn('[useDestinationDetail] live OSM lookup failed:', osmErr);
        }

        if (requestId !== requestIdRef.current) return;

        if (liveDest) {
          resolved = await ensureImage(liveDest);
          if (requestId !== requestIdRef.current) return;
          DestinationCache.set(resolved);
          setDestination({ ...resolved, enrichmentSource: 'firestore' });
          setLoading(false);
        } else {
          setError('Destination not found');
          setLoading(false);
          return;
        }
      }

      // 4. Fire non-blocking parallel loads: AI enrichment + live weather,
      //    upcoming events, related destinations, and traveler reviews.
      const target = resolved;
      setEnriching(true);

      const enrichPromise = DestinationDetailEnricher.enrich(target, {
        forceRefresh: Boolean(options?.forceAI),
      })
        .then((enriched) => {
          if (requestId !== requestIdRef.current) return;
          setDestination(enriched);
          DestinationCache.set(enriched);
        })
        .catch((err) => {
          console.warn('[useDestinationDetail] Enrichment failed:', err);
        })
        .finally(() => {
          if (requestId === requestIdRef.current) {
            setEnriching(false);
          }
        });

      const reviewsPromise = (async () => {
        const baseReviews: DestinationReview[] = Array.isArray(target.reviews) ? target.reviews : [];
        try {
          const { collection, getDocs, query, where, limit } = await import('firebase/firestore');
          const { getFirebaseFirestore } = await import('@/src/firebase/firebaseApp');
          const db = getFirebaseFirestore();
          const q = query(
            collection(db, 'destinationReviews'),
            where('destinationId', '==', destinationId),
            limit(20)
          );
          const snap = await getDocs(q);
          const firestoreReviews: DestinationReview[] = snap.docs.map((docSnap) => {
            const d = docSnap.data() as any;
            const dateVal =
              d.createdAt && typeof d.createdAt.toDate === 'function'
                ? d.createdAt.toDate()
                : d.date
                  ? new Date(d.date)
                  : new Date();
            return {
              id: docSnap.id,
              userId: String(d.userId || ''),
              userName: String(d.userName || 'TICS Traveler'),
              userAvatar: String(d.userAvatar || ''),
              rating: Number(d.rating) || 5,
              text: String(d.text || ''),
              date: dateVal,
              images: Array.isArray(d.images) ? d.images : [],
              helpful: Number(d.helpful) || 0,
            };
          });
          const merged = [...firestoreReviews, ...baseReviews].sort(
            (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
          );
          if (requestId === requestIdRef.current) {
            setReviews(merged);
          }
        } catch {
          if (requestId === requestIdRef.current) {
            setReviews(baseReviews);
          }
        }
      })();

      const eventsPromise = ExploreService.loadEvents({
        destinationId,
        pageSize: 5,
      })
        .then((eventsResult) => {
          if (requestId !== requestIdRef.current) return;
          setEvents(eventsResult.data ?? []);
        })
        .catch(() => {
          if (requestId === requestIdRef.current) setEvents([]);
        });

      const relatedPromise = (async () => {
        try {
          if (isExploreFirestoreMode()) {
            const related = await FirestoreExploreRepository.getRelatedDestinations(
              destinationId,
              6
            );
            if (requestId === requestIdRef.current) {
              setRelatedDestinations(related);
            }
          } else if (target.relatedDestinationIds?.length) {
            const relatedPromises = target.relatedDestinationIds.map(
              (id) => ExploreService.getDestinationById(id)
            );
            const relatedResults = await Promise.all(relatedPromises);
            if (requestId === requestIdRef.current) {
              setRelatedDestinations(
                relatedResults
                  .filter((r): r is ServiceResponse<Destination> => r.data !== null)
                  .map((r) => r.data!)
              );
            }
          }
        } catch {
          if (requestId === requestIdRef.current) setRelatedDestinations([]);
        }
      })();

      // Track recently viewed with the resolved destination's actual name
      if (userId) {
        ExploreService.trackRecentlyViewed(userId, destinationId);
        ExploreService.trackAnalyticsEvent(userId, 'destination_viewed', {
          destinationId,
          destinationName: target.name || '',
        });
      }

      await Promise.allSettled([enrichPromise, eventsPromise, relatedPromise, reviewsPromise]);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      console.error('[useDestinationDetail] Error:', err);
      setError('Failed to load destination');
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [destinationId, userId, ensureImage]);

  /* ── Load on mount ────────────────────────────────────────────────────────── */

  useEffect(() => {
    loadDestination();
  }, [loadDestination]);

  /* ── Refresh ──────────────────────────────────────────────────────────────── */

  const refresh = useCallback(
    async (forceAI = false) => {
      await loadDestination({ forceAI, isRefresh: true });
    },
    [loadDestination]
  );

  /* ── Submit Destination Review ────────────────────────────────────────────── */

  const submitReview = useCallback(
    async (input: { rating: number; text: string }): Promise<boolean> => {
      const trimmed = input.text.trim();
      if (!userId) {
        toast.error('Please sign in to post a traveler review.');
        return false;
      }
      if (!trimmed) {
        toast.error('Please share a short note about your visit.');
        return false;
      }

      const displayName =
        user?.displayName ||
        (typeof user?.email === 'string' ? user.email.split('@')[0] : '') ||
        'TICS Traveler';

      const optimistic: DestinationReview = {
        id: `local_${Date.now()}`,
        userId,
        userName: displayName,
        userAvatar: user?.photoURL || '',
        rating: Math.max(1, Math.min(5, Math.round(input.rating))),
        text: trimmed,
        date: new Date(),
        images: [],
        helpful: 0,
      };

      setReviews((prev) => [optimistic, ...prev]);
      haptics.success();

      try {
        const { addDoc, collection, serverTimestamp } = await import('firebase/firestore');
        const { getFirebaseFirestore } = await import('@/src/firebase/firebaseApp');
        const db = getFirebaseFirestore();
        const docRef = await addDoc(collection(db, 'destinationReviews'), {
          destinationId,
          destinationName: destination?.name || '',
          userId,
          userName: displayName,
          userAvatar: user?.photoURL || '',
          rating: optimistic.rating,
          text: trimmed,
          createdAt: serverTimestamp(),
          helpful: 0,
        });
        setReviews((prev) =>
          prev.map((r) => (r.id === optimistic.id ? { ...r, id: docRef.id } : r))
        );
        toast.success('Review published!');
        return true;
      } catch (err) {
        console.warn('[useDestinationDetail] Review submit failed:', err);
        setReviews((prev) => prev.filter((r) => r.id !== optimistic.id));
        toast.error('Could not publish review. Please try again.');
        return false;
      }
    },
    [userId, user, destinationId, destination?.name]
  );

  /* ── Save / Unsave (Doherty Threshold: Optimistic UI + Clean Rollback) ────── */

  const saveDestination = useCallback(async (): Promise<boolean> => {
    if (!userId) return false;
    haptics.success();
    setIsSaved(true);
    try {
      const success = await ExploreService.saveDestination(userId, destinationId, destination);
      if (success) {
        ExploreService.trackAnalyticsEvent(userId, 'destination_saved', { destinationId });
        return true;
      }
      setIsSaved(false);
      toast.error('Could not save destination. Please try again.');
      return false;
    } catch {
      setIsSaved(false);
      toast.error('Could not save destination. Please try again.');
      return false;
    }
  }, [userId, destinationId, destination]);

  const unsaveDestination = useCallback(async (): Promise<boolean> => {
    if (!userId) return false;
    haptics.light();
    setIsSaved(false);
    try {
      const success = await ExploreService.unsaveDestination(userId, destinationId);
      if (success) return true;
      setIsSaved(true);
      toast.error('Could not remove saved destination. Restored.');
      return false;
    } catch {
      setIsSaved(true);
      toast.error('Could not remove saved destination. Restored.');
      return false;
    }
  }, [userId, destinationId]);

  return {
    destination,
    events,
    relatedDestinations,
    reviews,
    loading,
    refreshing,
    enriching,
    error,
    saving,
    isSaved,
    refresh,
    saveDestination,
    unsaveDestination,
    submitReview,
  };
}