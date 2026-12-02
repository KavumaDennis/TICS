/**
 * motion/heroOriginStore.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Principle 2: Expand the Same Element (Spatial Continuity).
 *
 * Captures the window-relative bounding rect of a tapped card/thumbnail right
 * before navigating or opening a detail modal, allowing the destination view
 * to expand smoothly from the exact origin element at 60/120fps.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { View } from 'react-native';

export interface HeroOriginRect {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius?: number;
  imageUri?: string | null;
  key?: string;
  capturedAt: number;
}

const STALE_MS = 2500;
let lastOrigin: HeroOriginRect | null = null;

export const heroOriginStore = {
  set(rect: Omit<HeroOriginRect, 'capturedAt'>) {
    lastOrigin = { ...rect, capturedAt: Date.now() };
  },

  /** Reads and clears the origin rect if it matches `key` (or any fresh rect). */
  consume(key?: string): HeroOriginRect | null {
    if (!lastOrigin) return null;
    const isFresh = Date.now() - lastOrigin.capturedAt <= STALE_MS;
    const keyMatches = !key || !lastOrigin.key || lastOrigin.key === key;
    if (!isFresh || !keyMatches) {
      if (!isFresh) lastOrigin = null;
      return null;
    }
    const found = lastOrigin;
    lastOrigin = null;
    return found;
  },

  peek(key?: string): HeroOriginRect | null {
    if (!lastOrigin) return null;
    if (Date.now() - lastOrigin.capturedAt > STALE_MS) {
      lastOrigin = null;
      return null;
    }
    if (key && lastOrigin.key && lastOrigin.key !== key) return null;
    return lastOrigin;
  },

  clear() {
    lastOrigin = null;
  },
};

/**
 * Measures a ref'd native View in window coordinates and stores it before
 * running `onMeasured`. Falls back immediately if measurement isn't available.
 */
export function captureViewOrigin(
  ref: React.RefObject<View | null>,
  meta: { borderRadius?: number; imageUri?: string | null; key?: string },
  onMeasured: (rect: HeroOriginRect | null) => void,
) {
  const node = ref.current;
  if (!node || typeof node.measureInWindow !== 'function') {
    onMeasured(null);
    return;
  }
  node.measureInWindow((x, y, width, height) => {
    if (width > 0 && height > 0) {
      const rect: HeroOriginRect = {
        x,
        y,
        width,
        height,
        borderRadius: meta.borderRadius,
        imageUri: meta.imageUri,
        key: meta.key,
        capturedAt: Date.now(),
      };
      heroOriginStore.set(rect);
      onMeasured(rect);
    } else {
      onMeasured(null);
    }
  });
}
