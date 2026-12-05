import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';

const BG_IMAGE = require('../../assets/images/bg-img.jpg');

/**
 * Global background layer: renders assets/images/bg-img.jpg underneath a
 * translucent #0a0b1e solid overlay (default 80% opacity; pass `overlayOpacity`
 * e.g. 0.9 for darker surfaces like bottom sheets).
 *
 * Uses expo-image with `cachePolicy="memory"` and `transition={0}` so the
 * decoded bitmap is shared in RAM across all screens and sheets with zero
 * re-decoding lag during navigation.
 */
function AppBackgroundLayerComponent({ overlayOpacity = 0.8 }: { overlayOpacity?: number }) {
  return (
    <View pointerEvents="none" style={styles.container}>
      <Image
        source={BG_IMAGE}
        contentFit="cover"
        cachePolicy="memory"
        priority="high"
        transition={0}
        recyclingKey="app-bg"
        style={styles.image}
      />
      <View
        style={[
          styles.overlay,
          { backgroundColor: `rgba(10, 11, 30, ${overlayOpacity})` },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#0a0b1e',
  },
  image: {
    ...StyleSheet.absoluteFillObject,
    width: '100%',
    height: '100%',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
  },
});

export const AppBackgroundLayer = memo(AppBackgroundLayerComponent);
export default AppBackgroundLayer;
