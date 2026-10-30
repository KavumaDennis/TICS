/**
 * FallbackImage.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Shared NON-BLANK image used across detail screens and cards (destination
 * details, event details, near-me place details, journey feed, AI discovery).
 *
 * Mirrors the proven DestinationCard contract:
 *   - `toImageSource()` maps null/invalid → the LOCAL bundled asset, so a
 *     frame ALWAYS has a real source even before any network request.
 *   - On remote load error, swaps to the local asset ONCE (no retry loops).
 *   - Sizing (className / style) lives on the <Image> itself, exactly like
 *     CardImage — no absolute-fill wrapper collapsing to zero height.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useState } from 'react';
import { Image, type ImageResizeMode, type ImageStyle, type StyleProp } from 'react-native';
import { isValidImageUrl, toImageSource } from '@/src/modules/explore/utils';

interface FallbackImageProps {
  /** Remote image URL. Missing/invalid/failed URLs render the local fallback. */
  uri?: string | null;
  /** NativeWind classes for sizing + rounding (passed straight to <Image>). */
  className?: string;
  /** Inline style for the <Image> (wins over `className` on conflicts). */
  style?: StyleProp<ImageStyle>;
  resizeMode?: ImageResizeMode;
  onLoad?: () => void;
  /** Fired only on the FIRST remote failure. */
  onError?: () => void;
}

export function FallbackImage({
  uri,
  className,
  style,
  resizeMode = 'cover',
  onLoad,
  onError,
}: FallbackImageProps) {
  const remoteUri =
    typeof uri === 'string' && isValidImageUrl(uri)
      ? uri.trim()
      : null;

  const [failed, setFailed] = useState(false);

  // Reset when the caller's URL changes (new card / refreshed data).
  useEffect(() => {
    setFailed(false);
  }, [remoteUri]);

  return (
    <Image
      source={toImageSource(failed ? null : remoteUri)}
      className={className}
      style={style}
      resizeMode={resizeMode}
      onLoad={onLoad}
      onError={() => {
        if (failed) return; // already on local fallback — never retry-loop
        setFailed(true);
        onError?.();
      }}
    />
  );
}

export default FallbackImage;