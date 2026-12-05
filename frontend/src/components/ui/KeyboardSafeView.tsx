/**
 * KeyboardSafeView
 * ─────────────────────────────────────────────────────────────────────────────
 * Cross-platform keyboard avoidance that works reliably on:
 *  - iOS (native KeyboardAvoidingView with behavior="padding")
 *  - Android 15+ edge-to-edge (where adjustResize is ignored)
 *  - Android inside <Modal> / <BottomSheet> (where adjustResize never resizes)
 *  - Android <= 14 with adjustResize (measures actual overlap so there is zero
 *    double-padding when the OS already resized the window)
 *
 * Uses a bottom spacer view on Android so it never clobbers NativeWind padding
 * classes or inline paddingBottom styles on the container.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  View,
  type KeyboardEvent,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';

export interface KeyboardSafeViewProps extends ViewProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  className?: string;
  /** iOS KeyboardAvoidingView vertical offset (default 0). */
  iosVerticalOffset?: number;
  /** Extra breathing room (dp) above the Android keyboard when overlap > 0. */
  androidExtraOffset?: number;
  /** Disable keyboard avoidance when false (e.g. hidden modal). */
  enabled?: boolean;
  /** Optional callback fired when the keyboard opens (e.g. to scroll chat to bottom). */
  onKeyboardShow?: (keyboardHeight: number) => void;
  /** Optional callback fired when the keyboard hides. */
  onKeyboardHide?: () => void;
}

export function KeyboardSafeView({
  children,
  style,
  className,
  iosVerticalOffset = 0,
  androidExtraOffset = 6,
  enabled = true,
  onKeyboardShow,
  onKeyboardHide,
  ...rest
}: KeyboardSafeViewProps) {
  const containerRef = useRef<View>(null);
  const [androidInset, setAndroidInset] = useState(0);

  const onShowRef = useRef(onKeyboardShow);
  const onHideRef = useRef(onKeyboardHide);
  onShowRef.current = onKeyboardShow;
  onHideRef.current = onKeyboardHide;

  useEffect(() => {
    if (!enabled) {
      setAndroidInset(0);
      return;
    }

    if (Platform.OS === 'ios') {
      const showSub = Keyboard.addListener('keyboardWillShow', (e: KeyboardEvent) => {
        onShowRef.current?.(e.endCoordinates?.height ?? 0);
      });
      const hideSub = Keyboard.addListener('keyboardWillHide', () => {
        onHideRef.current?.();
      });
      return () => {
        showSub.remove();
        hideSub.remove();
      };
    }

    if (Platform.OS !== 'android') {
      return;
    }

    let rafId: number | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    const clearPending = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const measureAndApply = (e: KeyboardEvent) => {
      const kbHeight = e.endCoordinates?.height ?? 0;
      const kbTop = e.endCoordinates?.screenY ?? 0;

      if (kbHeight <= 0) {
        setAndroidInset(0);
        return;
      }

      const node = containerRef.current;
      if (!node || typeof node.measureInWindow !== 'function' || kbTop <= 0) {
        setAndroidInset(Math.round(kbHeight) + androidExtraOffset);
        return;
      }

      node.measureInWindow((_x, y, _w, h) => {
        if (h <= 0) {
          setAndroidInset(Math.round(kbHeight) + androidExtraOffset);
          return;
        }
        const containerBottom = y + h;
        const overlap = Math.max(0, Math.round(containerBottom - kbTop));
        setAndroidInset(overlap > 0 ? overlap + androidExtraOffset : 0);
      });
    };

    const showSub = Keyboard.addListener('keyboardDidShow', (e: KeyboardEvent) => {
      clearPending();
      // Measure on next frame and re-check shortly after in case adjustResize finishes asynchronously
      rafId = requestAnimationFrame(() => {
        measureAndApply(e);
        settleTimer = setTimeout(() => {
          measureAndApply(e);
          onShowRef.current?.(e.endCoordinates?.height ?? 0);
        }, 80);
      });
    });

    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      clearPending();
      setAndroidInset(0);
      onHideRef.current?.();
    });

    return () => {
      clearPending();
      showSub.remove();
      hideSub.remove();
    };
  }, [enabled, androidExtraOffset]);

  if (Platform.OS === 'ios') {
    return (
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={iosVerticalOffset}
        enabled={enabled}
        style={style}
        className={className}
        {...rest}
      >
        {children}
      </KeyboardAvoidingView>
    );
  }

  return (
    <View ref={containerRef} style={style} className={className} {...rest}>
      {children}
      {androidInset > 0 ? <View style={{ height: androidInset }} pointerEvents="none" /> : null}
    </View>
  );
}

export default KeyboardSafeView;
