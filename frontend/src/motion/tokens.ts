/**
 * motion/tokens.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Centralized motion physics, tight timing curves, Fitts's Law hit-target
 * helpers, and UI-thread rubber-band math for the TICS mobile app.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { Insets } from 'react-native';
import { Easing, type WithSpringConfig, type WithTimingConfig } from 'react-native-reanimated';

/* ── Spring Physics Presets ────────────────────────────────────────────────── */

/** Crisp, zero-slop spring for buttons, morphs, and spatial card expansions. */
export const SPRING_SNAPPY: WithSpringConfig = {
  damping: 24,
  stiffness: 340,
  mass: 0.75,
};

/** Tactile confirmation spring with subtle bounce (1.0 -> 1.08 -> 1.0). */
export const SPRING_PULSE: WithSpringConfig = {
  damping: 12,
  stiffness: 320,
  mass: 0.6,
};

/** Sheet & modal spring — decisive entrance with zero sluggish tail. */
export const SPRING_SHEET: WithSpringConfig = {
  damping: 26,
  stiffness: 290,
  mass: 0.72,
};

/** Natural boundary snap-back after overscroll / rubber-band pull. */
export const SPRING_RUBBER: WithSpringConfig = {
  damping: 20,
  stiffness: 260,
  mass: 0.75,
};

/* ── Tight Durations (ms) ──────────────────────────────────────────────────── */

export const DURATION = {
  /** Repeat/high-frequency actions (tabs, focus rings, filter chips). */
  INSTANT: 0,
  FAST: 65,
  /** Icon morphs, backdrop fades, state switches. */
  MICRO: 160,
  /** Sheet dismissal, compact transitions. */
  STANDARD: 210,
  /** Clipped mask entrances for hero cards, banners, toasts. */
  REVEAL: 260,
} as const;

export const EASE_OUT_CUBIC = Easing.out(Easing.cubic);
export const EASE_IN_OUT = Easing.inOut(Easing.quad);

export const TIMING_FAST: WithTimingConfig = {
  duration: DURATION.FAST,
  easing: EASE_OUT_CUBIC,
};

export const TIMING_MICRO: WithTimingConfig = {
  duration: DURATION.MICRO,
  easing: EASE_OUT_CUBIC,
};

export const TIMING_REVEAL: WithTimingConfig = {
  duration: DURATION.REVEAL,
  easing: EASE_OUT_CUBIC,
};

/* ── Fitts's Law Touch Target Helpers ──────────────────────────────────────── */

export const MIN_TOUCH_TARGET = 44;

/**
 * Computes the minimal symmetric `hitSlop` needed so a visually compact
 * control still provides at least a 44×44pt thumb-friendly hit area.
 */
export function makeHitSlop(width: number, height: number = width): Insets {
  const horiz = Math.max(0, Math.ceil((MIN_TOUCH_TARGET - width) / 2));
  const vert = Math.max(0, Math.ceil((MIN_TOUCH_TARGET - height) / 2));
  return { top: vert, bottom: vert, left: horiz, right: horiz };
}

/* ── Rubber-Band Physics (UI-thread Worklet) ───────────────────────────────── */

/**
 * Classic iOS-inspired hyperbolic rubber-band resistance:
 *   f(x) = (x * d * c) / (d + c * x)
 * Keeps past-the-edge drags responsive at first, then progressively stiffer.
 */
export function rubberBandClamp(
  distance: number,
  dimension: number = 140,
  coefficient: number = 0.55,
): number {
  'worklet';
  const sign = distance < 0 ? -1 : 1;
  const abs = Math.abs(distance);
  if (abs === 0) return 0;
  const damped = (abs * dimension * coefficient) / (dimension + coefficient * abs);
  return sign * damped;
}
