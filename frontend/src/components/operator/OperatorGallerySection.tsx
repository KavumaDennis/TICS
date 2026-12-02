/**
 * OperatorGallerySection — hero cover + thumbnail strip for operator details.
 * Opens the shared full-screen viewer. Renders nothing when the operator has
 * no gallery, so legacy profiles keep their existing layout untouched.
 */

import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { SafeText } from '@/src/components/responsive/SafeText';
import type { OperatorGalleryImage } from '@/src/firebase/lastMileTypes';
import { getCoverIndex } from '@/src/utils/operatorGallery';
import { captureViewOrigin, type HeroOriginRect } from '@/src/motion/heroOriginStore';
import { haptics } from '@/src/motion/haptics';
import OperatorGalleryViewer from './OperatorGalleryViewer';

type Props = {
  images: OperatorGalleryImage[];
  operatorName?: string;
  title?: string;
  style?: StyleProp<ViewStyle>;
};

function HeroImage({
  image,
  onPress,
  total,
}: {
  image: OperatorGalleryImage;
  onPress: (rect: HeroOriginRect | null) => void;
  total: number;
}) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const heroRef = useRef<View | null>(null);

  return (
    <View ref={heroRef} collapsable={false}>
      <Pressable
        onPress={() => {
          haptics.light();
          captureViewOrigin(heroRef, { borderRadius: 20, imageUri: image.url }, onPress);
        }}
        accessibilityRole="imagebutton"
        accessibilityLabel={`View gallery, ${total} photos`}
        style={styles.hero}
      >
      {!failed && (
        <Image
          source={{ uri: image.url }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={200}
          onLoad={() => setLoading(false)}
          onError={() => {
            setLoading(false);
            setFailed(true);
          }}
        />
      )}
      {failed && (
        <View style={[StyleSheet.absoluteFill, styles.heroFallback]}>
          <Ionicons name="image-outline" size={30} color="rgba(226,232,240,0.4)" />
        </View>
      )}
      {loading && !failed && (
        <View style={[StyleSheet.absoluteFill, styles.heroFallback]}>
          <ActivityIndicator color="#60A5FA" />
        </View>
      )}

      <LinearGradient
        colors={['rgba(4,7,20,0)', 'rgba(4,7,20,0.82)']}
        locations={[0.35, 1]}
        style={StyleSheet.absoluteFill}
      />

      <View style={styles.heroFooter}>
        <View style={styles.viewAllPill}>
          <Ionicons name="images" size={13} color="#F8FAFC" />
          <SafeText style={styles.viewAllText}>
            {total === 1 ? 'View photo' : `View all ${total}`}
          </SafeText>
        </View>
        <View style={styles.expandPill}>
          <Ionicons name="expand" size={16} color="#F8FAFC" />
        </View>
      </View>
      </Pressable>
    </View>
  );
}

function GalleryThumb({
  item,
  index,
  total,
  isCover,
  onOpen,
}: {
  item: OperatorGalleryImage;
  index: number;
  total: number;
  isCover: boolean;
  onOpen: (index: number, rect: HeroOriginRect | null) => void;
}) {
  const thumbRef = useRef<View | null>(null);
  return (
    <View ref={thumbRef} collapsable={false}>
      <Pressable
        onPress={() => {
          haptics.light();
          captureViewOrigin(thumbRef, { borderRadius: 12, imageUri: item.url }, (rect) =>
            onOpen(index, rect),
          );
        }}
        accessibilityRole="imagebutton"
        accessibilityLabel={`Open photo ${index + 1} of ${total}`}
        style={[styles.thumb, isCover && { borderColor: 'rgba(96,165,250,0.75)' }]}
      >
        <Image
          source={{ uri: item.url }}
          style={{ width: '100%', height: '100%' }}
          contentFit="cover"
          transition={150}
        />
        {isCover && (
          <View style={styles.coverTag}>
            <Ionicons name="star" size={8} color="#0a0b1e" />
          </View>
        )}
      </Pressable>
    </View>
  );
}

export default function OperatorGallerySection({
  images,
  operatorName,
  title = 'Gallery',
  style,
}: Props) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [originRect, setOriginRect] = useState<HeroOriginRect | null>(null);

  if (images.length === 0) return null;

  const coverIndex = getCoverIndex(images);
  const cover = images[coverIndex] ?? images[0];

  const openViewer = (idx: number, rect: HeroOriginRect | null = null) => {
    setOriginRect(rect);
    setViewerIndex(idx);
  };

  return (
    <View style={[styles.container, style]}>
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="images-outline" size={16} color="#A78BFA" />
          <SafeText style={styles.title}>{title}</SafeText>
          <View style={styles.countBadge}>
            <SafeText style={styles.countText}>{images.length}</SafeText>
          </View>
        </View>
        {images.length > 1 && (
          <Pressable
            onPress={() => openViewer(coverIndex, null)}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Open full-screen gallery"
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36 }}
          >
            <SafeText style={styles.viewAllLink}>View all</SafeText>
            <Ionicons name="chevron-forward" size={12} color="#60A5FA" />
          </Pressable>
        )}
      </View>

      <HeroImage
        image={cover}
        total={images.length}
        onPress={(rect) => openViewer(coverIndex, rect)}
      />

      {images.length > 1 && (
        <FlatList
          data={images}
          keyExtractor={(item, index) => item.id || String(index)}
          horizontal
          bounces
          overScrollMode="always"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingTop: 8 }}
          renderItem={({ item, index }) => (
            <GalleryThumb
              item={item}
              index={index}
              total={images.length}
              isCover={item.id === cover.id}
              onOpen={openViewer}
            />
          )}
        />
      )}

      <OperatorGalleryViewer
        visible={viewerIndex !== null}
        images={images}
        initialIndex={viewerIndex ?? 0}
        operatorName={operatorName}
        originRect={originRect}
        onClose={() => {
          setViewerIndex(null);
          setOriginRect(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  title: {
    fontFamily: 'ShareTech_400Regular',
    color: '#F8FAFC',
    fontSize: 13,
    letterSpacing: 0.4,
  },
  countBadge: {
    borderRadius: 99,
    paddingHorizontal: 7,
    paddingVertical: 1,
    backgroundColor: 'rgba(139,92,246,0.18)',
    borderWidth: 1,
    borderColor: 'rgba(139,92,246,0.28)',
  },
  countText: {
    fontFamily: 'ShareTech_400Regular',
    color: '#A78BFA',
    fontSize: 10,
  },
  viewAllLink: {
    fontFamily: 'ShareTech_400Regular',
    color: '#60A5FA',
    fontSize: 11,
  },
  hero: {
    height: 176,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: 'rgba(15,23,42,0.9)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  heroFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15,23,42,0.9)',
  },
  heroFooter: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  viewAllPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 99,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: 'rgba(4,7,20,0.6)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  viewAllText: {
    fontFamily: 'ShareTech_400Regular',
    color: '#F8FAFC',
    fontSize: 11,
  },
  expandPill: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(4,7,20,0.6)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  thumb: {
    width: 76,
    height: 56,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: 'rgba(15,23,42,0.9)',
  },
  coverTag: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(96,165,250,0.9)',
  },
});
