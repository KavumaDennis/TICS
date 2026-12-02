/**
 * OperatorGalleryViewer — full-screen, swipeable gallery viewer.
 * ─────────────────────────────────────────────────────────────────────────────
 * Upgraded with:
 *  - Expand the Same Element (Principle 2): expands from tapped thumbnail rect
 *    via `ExpandableOverlay` + interactive swipe-down shrink back to origin.
 *  - Stage the Focus (Principle 6): background viewport scale + blurred scrim.
 *  - Rubber Band (Principle 4): natural bounce at gallery horizontal edges.
 *  - Fitts's Law (Principle 8): ≥48×48dp controls + thumb-zone "Done" button.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SafeText } from '@/src/components/responsive/SafeText';
import { ExpandableOverlay } from '@/src/components/ui/ExpandableOverlay';
import type { OperatorGalleryImage } from '@/src/firebase/lastMileTypes';
import type { HeroOriginRect } from '@/src/motion/heroOriginStore';
import { haptics } from '@/src/motion/haptics';

type Props = {
  visible: boolean;
  images: OperatorGalleryImage[];
  initialIndex?: number;
  operatorName?: string;
  originRect?: HeroOriginRect | null;
  onClose: () => void;
};

function GallerySlide({
  image,
  width,
}: {
  image: OperatorGalleryImage;
  width: number;
}) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  return (
    <View style={{ width, flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      {failed ? (
        <View style={{ alignItems: 'center', gap: 8, paddingHorizontal: 32 }}>
          <Ionicons name="image-outline" size={40} color="rgba(226,232,240,0.35)" />
          <SafeText
            allowUnlimited
            style={{
              fontFamily: 'ShareTech_400Regular',
              color: 'rgba(226,232,240,0.6)',
              fontSize: 13,
              textAlign: 'center',
            }}
          >
            This photo is unavailable right now.
          </SafeText>
        </View>
      ) : (
        <>
          {loading && (
            <ActivityIndicator
              size="large"
              color="#60A5FA"
              style={{ position: 'absolute', zIndex: 1 }}
            />
          )}
          <Image
            source={{ uri: image.url }}
            style={{ width, height: '100%' }}
            contentFit="contain"
            onLoad={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setFailed(true);
            }}
            accessibilityLabel="Operator gallery photo"
          />
        </>
      )}
    </View>
  );
}

export default function OperatorGalleryViewer({
  visible,
  images,
  initialIndex = 0,
  operatorName,
  originRect,
  onClose,
}: Props) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<OperatorGalleryImage>>(null);
  const safeIndex = Math.max(0, Math.min(initialIndex, Math.max(0, images.length - 1)));
  const [index, setIndex] = useState(safeIndex);

  useEffect(() => {
    if (visible) setIndex(safeIndex);
  }, [visible, safeIndex]);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / Math.max(1, width));
    setIndex(Math.max(0, Math.min(next, images.length - 1)));
  };

  const goTo = (next: number) => {
    if (next < 0 || next >= images.length) return;
    haptics.selection();
    listRef.current?.scrollToOffset({ offset: next * width, animated: true });
    setIndex(next);
  };

  return (
    <ExpandableOverlay
      visible={visible}
      originRect={originRect}
      onClose={onClose}
      swipeToDismiss
      blurBackdrop
    >
      <View style={{ flex: 1, backgroundColor: 'rgba(4,5,14,0.96)' }}>
        {/* Header info (drag down anywhere to dismiss) */}
        <View
          style={{
            paddingTop: insets.top + 10,
            paddingHorizontal: 16,
            paddingBottom: 8,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <View style={{ flex: 1 }}>
            {operatorName ? (
              <SafeText
                style={{
                  fontFamily: 'ShareTech_400Regular',
                  color: '#F8FAFC',
                  fontSize: 15,
                }}
              >
                {operatorName}
              </SafeText>
            ) : null}
            <SafeText
              style={{
                fontFamily: 'ShareTech_400Regular',
                color: 'rgba(226,232,240,0.65)',
                fontSize: 11,
              }}
            >
              {images.length > 0 ? `${index + 1} of ${images.length} · Swipe down to close` : 'Gallery'}
            </SafeText>
          </View>
        </View>

        {images.length === 0 ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
            <Ionicons name="images-outline" size={48} color="rgba(226,232,240,0.3)" />
            <SafeText
              allowUnlimited
              style={{
                fontFamily: 'ShareTech_400Regular',
                color: 'rgba(226,232,240,0.6)',
                fontSize: 13,
                textAlign: 'center',
                paddingHorizontal: 32,
              }}
            >
              This operator has not added photos yet.
            </SafeText>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            key={`gallery-${visible}-${images.length}`}
            style={{ flex: 1 }}
            data={images}
            keyExtractor={(item, itemIndex) => item.id || String(itemIndex)}
            horizontal
            pagingEnabled
            bounces
            overScrollMode="always"
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={safeIndex}
            getItemLayout={(_, itemIndex) => ({
              length: width,
              offset: width * itemIndex,
              index: itemIndex,
            })}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            renderItem={({ item }) => <GallerySlide image={item} width={width} />}
          />
        )}

        {/* Thumb-zone navigation + primary "Done" dismiss control (Fitts's Law) */}
        <View
          style={{
            paddingBottom: Math.max(insets.bottom + 14, 20),
            paddingTop: 12,
            paddingHorizontal: 16,
            gap: 14,
          }}
        >
          {images.length > 1 && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 24,
              }}
            >
              <Pressable
                onPress={() => goTo(index - 1)}
                disabled={index <= 0}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Previous photo"
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'rgba(255,255,255,0.10)',
                  opacity: index <= 0 ? 0.35 : 1,
                }}
              >
                <Ionicons name="chevron-back" size={22} color="#F8FAFC" />
              </Pressable>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {images.slice(0, 10).map((item, dotIndex) => (
                  <View
                    key={item.id || dotIndex}
                    style={{
                      width: dotIndex === index ? 20 : 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor:
                        dotIndex === index ? '#60A5FA' : 'rgba(226,232,240,0.3)',
                    }}
                  />
                ))}
              </View>

              <Pressable
                onPress={() => goTo(index + 1)}
                disabled={index >= images.length - 1}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="Next photo"
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'rgba(255,255,255,0.10)',
                  opacity: index >= images.length - 1 ? 0.35 : 1,
                }}
              >
                <Ionicons name="chevron-forward" size={22} color="#F8FAFC" />
              </Pressable>
            </View>
          )}

          <Pressable
            onPress={() => {
              haptics.light();
              onClose();
            }}
            accessibilityRole="button"
            accessibilityLabel="Close gallery"
            style={{
              minHeight: 48,
              borderRadius: 99,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(255,255,255,0.12)',
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.18)',
            }}
          >
            <SafeText
              style={{
                fontFamily: 'ShareTech_400Regular',
                color: '#F8FAFC',
                fontSize: 14,
              }}
            >
              Done
            </SafeText>
          </Pressable>
        </View>
      </View>
    </ExpandableOverlay>
  );
}
