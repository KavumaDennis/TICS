import React from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { SafeText } from '@/src/components/responsive/SafeText';

interface Props {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

interface State {
  failed: boolean;
}

/**
 * Contains a native map render failure so a broken map degrades to a
 * placeholder instead of crashing the whole screen (and the app).
 */
export class MapErrorBoundary extends React.Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn('[Map] render failed, showing placeholder:', error);
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }

    return (
      <View
        style={[
          {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#121332',
            paddingHorizontal: 24,
          },
          this.props.style,
        ]}
      >
        <Ionicons name="map-outline" size={44} color="rgba(150,199,179,0.7)" />
        <SafeText
          style={{ fontFamily: 'ShareTech_400Regular' }}
          className="text-tics-text text-[15px] text-center mt-3"
        >
          Map unavailable
        </SafeText>
        <SafeText
          style={{ fontFamily: 'ShareTech_400Regular' }}
          className="text-tics-muted text-[11px] text-center leading-4 mt-1"
        >
          Trip details are still available on this screen.
        </SafeText>
      </View>
    );
  }
}
