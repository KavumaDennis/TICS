/**
 * FallbackImage.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Unified cascading, non-blank image renderer for all TICS Explore cards and
 * detail screens. Powered by `expo-image` (memory+disk cache, smooth fade-in,
 * custom Wikimedia User-Agent header so Android never receives HTTP 403).
 *
 * Runtime cascading algorithm:
 *   1. Starts with `uri` followed by any valid `fallbackUris` (e.g. gallery URLs).
 *   2. On load error, immediately advances to the next candidate URL in the queue.
 *   3. When initial URLs are missing OR all fail — and `subject` is provided —
 *      triggers `resolveImageCandidates(subject)` (the zero-cost 8-tier waterfall:
 *      OSM tags → Unsplash → Wikipedia/Wikidata → Website og:image → Commons →
 *      Pexels exact → Mapillary/Panoramax street-level → Openverse → Pexels category)
 *      and cascades through every newly discovered URL.
 *   4. Only after every remote candidate fails (or offline) does it settle onto
 *      a category-aware local bundled asset (never blank, never retry-loops).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ImageResizeMode, ImageStyle, StyleProp } from 'react-native';
import { Image as ExpoImage, type ImageContentFit } from 'expo-image';
import { cssInterop } from 'nativewind';
import {
  isValidImageUrl,
  toImageSource,
} from '@/src/modules/explore/utils';
import {
  resolveImageCandidates,
  type ImageSubject,
} from '@/src/modules/explore/services/discovery/DestinationImageService';

// Enable NativeWind `className` support on expo-image across iOS, Android, Web.
cssInterop(ExpoImage, { className: 'style' });

function mapResizeModeToContentFit(mode?: ImageResizeMode): ImageContentFit {
  switch (mode) {
    case 'contain':
      return 'contain';
    case 'stretch':
      return 'fill';
    case 'center':
      return 'none';
    case 'repeat':
    case 'cover':
    default:
      return 'cover';
  }
}

export interface FallbackImageProps {
  /** Primary remote image URL. */
  uri?: string | null;
  /** Ordered backup remote URLs tried automatically if `uri` fails to load. */
  fallbackUris?: Array<string | null | undefined>;
  /**
   * Optional place metadata. When provided, if initial URLs are missing or fail
   * at render time, `FallbackImage` lazily runs the zero-cost multi-source
   * cascading resolver and tries each discovered candidate before falling back
   * to the bundled local asset.
   */
  subject?: ImageSubject;
  /** Category hint for the final offline/local bundled asset. */
  category?: string | null;
  /** Deterministic seed (e.g. place name/id) so local fallbacks stay varied. */
  seed?: string | null;
  /** NativeWind classes for sizing + rounding. */
  className?: string;
  /** Inline style (wins over `className` on conflicts). */
  style?: StyleProp<ImageStyle>;
  resizeMode?: ImageResizeMode;
  onLoad?: () => void;
  /** Fired once when all remote candidates have failed and local fallback is shown. */
  onError?: () => void;
}

export function FallbackImage({
  uri,
  fallbackUris,
  subject,
  category,
  seed,
  className,
  style,
  resizeMode = 'cover',
  onLoad,
  onError,
}: FallbackImageProps) {
  // Normalize & dedupe initial candidate list.
  const initialCandidates = useMemo(() => {
    const rawList = [uri, ...(fallbackUris || [])];
    const out: string[] = [];
    for (const raw of rawList) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!isValidImageUrl(trimmed)) continue;
      if (!out.includes(trimmed)) out.push(trimmed);
    }
    return out;
  }, [uri, fallbackUris]);

  // Stable identity key for the incoming prop combination.
  const identityKey = useMemo(() => {
    const subjKey = subject
      ? `${subject.name || ''}|${subject.city || ''}|${subject.country || ''}|${
          subject.coordinates?.lat?.toFixed?.(3) ?? ''
        },${subject.coordinates?.lng?.toFixed?.(3) ?? ''}`
      : '';
    return `${initialCandidates.join('||')}##${subjKey}`;
  }, [initialCandidates, subject]);

  const [candidates, setCandidates] = useState<string[]>(initialCandidates);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [hasResolvedRemote, setHasResolvedRemote] = useState<boolean>(false);

  const failedUrlsRef = useRef<Set<string>>(new Set());
  const exhaustedNotifiedRef = useRef<boolean>(false);
  const resolvingRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const subjectRef = useRef<ImageSubject | undefined>(subject);
  subjectRef.current = subject;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset state whenever the target place or initial candidate list changes.
  useEffect(() => {
    failedUrlsRef.current = new Set();
    exhaustedNotifiedRef.current = false;
    resolvingRef.current = false;
    setCandidates(initialCandidates);
    setActiveIndex(0);
    setHasResolvedRemote(false);
  }, [identityKey, initialCandidates]);

  // Lazy cascading resolution when there are no initial remote candidates OR
  // all initial remote candidates have failed at render time.
  const triggerLazyCascade = useCallback(async () => {
    const subj = subjectRef.current;
    if (!subj || (!subj.name && !subj.coordinates)) return;
    if (resolvingRef.current || hasResolvedRemote) return;

    resolvingRef.current = true;
    try {
      const discovered = await resolveImageCandidates(subj);
      if (!mountedRef.current) return;
      setHasResolvedRemote(true);

      const fresh = discovered.filter((u) => !failedUrlsRef.current.has(u));
      if (fresh.length > 0) {
        setCandidates((prev) => {
          const merged = [...prev];
          for (const u of fresh) {
            if (!merged.includes(u)) merged.push(u);
          }
          // Point activeIndex to the first non-failed URL.
          const nextIdx = merged.findIndex((u) => !failedUrlsRef.current.has(u));
          if (nextIdx >= 0) {
            setActiveIndex(nextIdx);
          }
          return merged;
        });
      }
    } catch {
      if (mountedRef.current) setHasResolvedRemote(true);
    } finally {
      resolvingRef.current = false;
    }
  }, [hasResolvedRemote]);

  // If no initial remote URLs exist at all, immediately run the cascading resolver.
  useEffect(() => {
    if (initialCandidates.length === 0 && subject && !hasResolvedRemote) {
      void triggerLazyCascade();
    }
  }, [initialCandidates.length, subject, hasResolvedRemote, triggerLazyCascade]);

  const activeRemoteUrl =
    activeIndex >= 0 && activeIndex < candidates.length
      ? candidates[activeIndex]
      : null;

  const fallbackCategory =
    category ?? subject?.category ?? subject?.type ?? subject?.categories?.[0] ?? null;
  const fallbackSeed = seed ?? subject?.name ?? uri ?? 'tics';

  const source = useMemo(
    () => toImageSource(activeRemoteUrl, fallbackCategory, fallbackSeed),
    [activeRemoteUrl, fallbackCategory, fallbackSeed]
  );

  const handleError = useCallback(() => {
    // Local bundled asset itself should never trigger remote cascade loops.
    if (!activeRemoteUrl) return;

    failedUrlsRef.current.add(activeRemoteUrl);

    // 1) Try the next untested candidate already in our queue.
    const nextIdx = candidates.findIndex(
      (u, idx) => idx > activeIndex && !failedUrlsRef.current.has(u)
    );
    if (nextIdx >= 0) {
      setActiveIndex(nextIdx);
      return;
    }

    // 2) All known URLs failed — try the cascading resolver if we haven't yet.
    if (subjectRef.current && !hasResolvedRemote && !resolvingRef.current) {
      setActiveIndex(candidates.length); // temporarily show local asset while resolving
      void triggerLazyCascade();
      return;
    }

    // 3) Every remote source failed — settle on local category-aware asset.
    setActiveIndex(candidates.length);
    if (!exhaustedNotifiedRef.current) {
      exhaustedNotifiedRef.current = true;
      onError?.();
    }
  }, [activeRemoteUrl, activeIndex, candidates, hasResolvedRemote, triggerLazyCascade, onError]);

  return (
    <ExpoImage
      source={source as any}
      className={className}
      style={style as any}
      contentFit={mapResizeModeToContentFit(resizeMode)}
      cachePolicy="memory-disk"
      transition={200}
      onLoad={onLoad}
      onError={handleError}
    />
  );
}

export default FallbackImage;
