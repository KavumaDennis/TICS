/**
 * AlertModal — reusable alert/confirmation sheet matching the TICS UI.
 * Replaces native Alert.alert() with a consistent styled BottomSheet.
 *
 * Supports both:
 *  - Hook usage: `const { modal, showAlert } = useAlertModal();`
 *  - Imperative global usage anywhere (screens, components, services):
 *    `showAppAlert(title, message?, buttons?, options?)`
 *    rendered by `<GlobalAlertHost />` mounted in `app/_layout.tsx`.
 */
import { useCallback, useEffect, useState } from 'react';

import BottomSheet, { type BottomSheetAction } from './ui/BottomSheet';

export type AlertModalButton = {
  text?: string;
  onPress?: () => void;
  style?: 'primary' | 'cancel' | 'default' | 'destructive';
};

export type AlertModalOptions = {
  cancelable?: boolean;
};

type Props = {
  visible: boolean;
  title: string;
  message?: string;
  buttons?: AlertModalButton[];
  cancelable?: boolean;
  onDismiss?: () => void;
};

type AlertModalConfig = {
  id: number;
  title: string;
  message?: string;
  buttons?: AlertModalButton[];
  cancelable?: boolean;
};

function toSheetAction(
  button: AlertModalButton,
  onDismiss?: () => void,
): BottomSheetAction {
  const variant =
    button.style === 'primary'
      ? 'primary'
      : button.style === 'destructive'
        ? 'destructive'
        : button.style === 'cancel'
          ? 'ghost'
          : 'secondary';

  return {
    label: button.text || 'OK',
    variant,
    onPress: () => {
      // Dismiss before invoking callback so a chained alert opened inside onPress stays visible.
      onDismiss?.();
      button.onPress?.();
    },
  };
}

export default function AlertModal({
  visible,
  title,
  message,
  buttons,
  cancelable = true,
  onDismiss,
}: Props) {
  const effectiveButtons: AlertModalButton[] =
    buttons && buttons.length > 0 ? buttons : [{ text: 'OK', style: 'primary' }];

  const actions = effectiveButtons.map((button) => toSheetAction(button, onDismiss));

  // A lone unstyled button is the acknowledgement action.
  const resolved =
    actions.length === 1 && effectiveButtons[0]?.style === undefined
      ? [{ ...actions[0], variant: 'primary' as const }]
      : actions;

  return (
    <BottomSheet
      visible={visible}
      onClose={() => onDismiss?.()}
      title={title}
      description={message || undefined}
      actions={resolved}
      actionsLayout="stack"
      maxHeightRatio={0.7}
      dismissible={cancelable}
      showCloseButton={false}
      zIndex={10050}
      contentContainerStyle={{ paddingBottom: 8 }}
    />
  );
}

/* ── Global imperative alert controller ────────────────────────────────────── */

type GlobalAlertState = {
  visible: boolean;
  config: AlertModalConfig;
};

type Listener = (state: GlobalAlertState) => void;

let nextAlertId = 1;
let currentState: GlobalAlertState = {
  visible: false,
  config: { id: 0, title: '', message: '' },
};
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) {
    listener(currentState);
  }
}

/**
 * Drop-in replacement for React Native's `Alert.alert(...)` that presents a
 * TICS `BottomSheet` anywhere in the app (screens, components, and services).
 */
export function showAppAlert(
  title: string,
  message?: string,
  buttons?: AlertModalButton[],
  options?: AlertModalOptions,
) {
  const id = nextAlertId++;
  currentState = {
    visible: true,
    config: {
      id,
      title,
      message,
      buttons,
      cancelable: options?.cancelable ?? true,
    },
  };
  emit();
}

export function hideAppAlert(expectedId?: number) {
  if (expectedId !== undefined && currentState.config.id !== expectedId) {
    return;
  }
  if (!currentState.visible) return;
  currentState = { ...currentState, visible: false };
  emit();
}

/**
 * Mount once at the root layout (`app/_layout.tsx`) to host all `showAppAlert` sheets.
 */
export function GlobalAlertHost() {
  const [state, setState] = useState<GlobalAlertState>(currentState);

  useEffect(() => {
    listeners.add(setState);
    setState(currentState);
    return () => {
      listeners.delete(setState);
    };
  }, []);

  const handleDismiss = useCallback(() => {
    hideAppAlert(state.config.id);
  }, [state.config.id]);

  return (
    <AlertModal
      visible={state.visible}
      title={state.config.title}
      message={state.config.message}
      buttons={state.config.buttons}
      cancelable={state.config.cancelable}
      onDismiss={handleDismiss}
    />
  );
}

/**
 * Hook to manage a local AlertModal instance.
 */
export function useAlertModal() {
  const [visible, setVisible] = useState(false);
  const [config, setConfig] = useState<AlertModalConfig>({ id: 0, title: '', message: '' });

  const showAlert = useCallback(
    (title: string, message?: string, buttons?: AlertModalButton[], options?: AlertModalOptions) => {
      setConfig({
        id: nextAlertId++,
        title,
        message,
        buttons,
        cancelable: options?.cancelable ?? true,
      });
      setVisible(true);
    },
    [],
  );

  const hideAlert = useCallback(() => {
    setVisible(false);
  }, []);

  const modal = (
    <AlertModal
      visible={visible}
      title={config.title}
      message={config.message}
      buttons={config.buttons}
      cancelable={config.cancelable}
      onDismiss={hideAlert}
    />
  );

  return { modal, showAlert, hideAlert };
}
