/**
 * motion/haptics.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Safe, platform-guarded wrapper around `expo-haptics` so UI components can
 * trigger subtle tactile feedback without boilerplate or web/simulator throws.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

const IS_NATIVE = Platform.OS === 'ios' || Platform.OS === 'android';

function safeRun(fn: () => Promise<void>) {
  if (!IS_NATIVE) return;
  try {
    void fn().catch(() => undefined);
  } catch {
    // Ignore on unsupported devices/simulators
  }
}

export const haptics = {
  /** Subtle tick for repeat actions: tab switch, filter chip, toggle. */
  selection: () => safeRun(() => Haptics.selectionAsync()),

  /** Light tap for bookmarks, icon morphs, card press feedback. */
  light: () => safeRun(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),

  /** Medium tap for sheet snaps, drag thresholds, primary actions. */
  medium: () => safeRun(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),

  /** Crisp confirmation pulse ("Saved", "Done", "Applied"). */
  success: () => safeRun(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),

  /** Warning feedback for destructive prompts or limit boundaries. */
  warning: () => safeRun(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),

  /** Subtle error pulse on optimistic rollback or validation failure. */
  error: () => safeRun(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
} as const;
