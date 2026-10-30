/**
 * AlertModal — reusable alert/confirmation sheet matching the TICS UI.
 * Replaces native Alert.alert() with a consistent styled bottom sheet.
 * The public API (visible/title/message/buttons + useAlertModal) is unchanged.
 */
import { useCallback, useState } from 'react';

import BottomSheet, { type BottomSheetAction } from './ui/BottomSheet';

export type AlertModalButton = {
  text: string;
  onPress?: () => void;
  style?: 'primary' | 'cancel' | 'default' | 'destructive';
};

type Props = {
  visible: boolean;
  title: string;
  message: string;
  buttons?: AlertModalButton[];
  onDismiss?: () => void;
};

type AlertModalConfig = {
  title: string;
  message: string;
  buttons?: AlertModalButton[];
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
    label: button.text,
    variant,
    onPress: () => {
      button.onPress?.();
      onDismiss?.();
    },
  };
}

export default function AlertModal({ visible, title, message, buttons = [], onDismiss }: Props) {
  const actions = buttons.map((button) => toSheetAction(button, onDismiss));

  // A lone unstyled button is the acknowledgement action.
  const resolved =
    actions.length === 1 && buttons[0]?.style === undefined
      ? [{ ...actions[0], variant: 'primary' as const }]
      : actions;

  return (
    <BottomSheet
      visible={visible}
      onClose={() => onDismiss?.()}
      title={title}
      description={message}
      actions={resolved}
      actionsLayout="stack"
      maxHeightRatio={0.7}
      showCloseButton={false}
      contentContainerStyle={{ paddingBottom: 8 }}
    />
  );
}

/**
 * Hook to manage AlertModal state easily.
 */
export function useAlertModal() {
  const [visible, setVisible] = useState(false);
  const [config, setConfig] = useState<AlertModalConfig>({ title: '', message: '' });

  const showAlert = useCallback(
    (title: string, message: string, buttons?: AlertModalButton[]) => {
      setConfig({ title, message, buttons });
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
      onDismiss={hideAlert}
    />
  );

  return { modal, showAlert, hideAlert };
}
