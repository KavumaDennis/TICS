/**
 * DestinationPhotoLightbox.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Full-screen swipeable photo lightbox for DestinationDetailScreen.
 * Matches TICS ExpandableOverlay + OperatorGalleryViewer patterns:
 *  - Swipe down to dismiss with blurred dark scrim
 *  - Horizontal paged gallery with captions & photo attribution credits
 *  - Thumb-zone "Done" button + prev/next navigation
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeText } from '@/src/components/responsive/SafeText';
import { ExpandableOverlay } from '@/src/components/ui/ExpandableOverlay';
import { haptics } from '@/src/motion/haptics';

export interface LightboxPhoto {
  url: string;
  caption?: string;
  credit?: string;
}

interface DestinationPhotoLightboxProps {
  visible: boolean;
  photos: LightboxPhoto[];
  initialIndex?: number;
  title?: string;
  onClose: () => void;
}

function LightboxSlide({ photo, width }: { photo: LightboxPhoto; width: number }) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  return (
    <View style={{ width, flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      {failed ? (
        <View className="items-center gap-2 px-8">
          <Ionicons name="image-outline" size={40} color="rgba(226,232,240,0.35)" />
          <SafeText className="text-xs font-sharetech text-tics-muted text-center">
            Photo unavailable right now.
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
            source={{ uri: photo.url }}
            style={{ width, height: '100%' }}
            contentFit="contain"
            onLoad={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setFailed(true);
            }}
            accessibilityLabel={photo.caption || 'Destination photo'}
          />
        </>
      )}
    </View>
  );
}

export function DestinationPhotoLightbox({
  visible,
  photos,
  initialIndex = 0,
  title,
  onClose,
}: DestinationPhotoLightboxProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<LightboxPhoto>>(null);
  const safeIndex = Math.max(0, Math.min(initialIndex, Math.max(0, photos.length - 1)));
  const [index, setIndex] = useState(safeIndex);

  useEffect(() => {
    if (visible) {
      setIndex(safeIndex);
      setTimeout(() => {
        listRef.current?.scrollToOffset({ offset: safeIndex * width, animated: false });
      }, 20);
    }
  }, [visible, safeIndex, width]);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / Math.max(1, width));
    setIndex(Math.max(0, Math.min(next, photos.length - 1)));
  };

  const goTo = (next: number) => {
    if (next < 0 || next >= photos.length) return;
    haptics.selection();
    listRef.current?.scrollToOffset({ offset: next * width, animated: true });
    setIndex(next);
  };

  const activePhoto = photos[index];

  return (
    <ExpandableOverlay
      visible={visible}
      onClose={onClose}
      swipeToDismiss
      blurBackdrop
    >
      <View style={{ flex: 1, backgroundColor: 'rgba(4,5,14,0.96)' }}>
        {/* Header */}
        <View
          style={{ paddingTop: Math.max(insets.top, 12) + 6 }}
          className="px-4 pb-3 flex-row items-center justify-between"
        >
          <View className="flex-1 pr-3">
            {title ? (
              <SafeText className="text-base font-sharetech text-tics-text" numberOfLines={1}>
                {title}
              </SafeText>
            ) : null}
            <SafeText className="text-xs font-sharetech text-tics-muted mt-0.5">
              {photos.length > 0 ? `${index + 1} of ${photos.length} · Swipe down to close` : ''}
            </SafeText>
          </View>
          <Pressable
            onPress={() => {
              haptics.light();
              onClose();
            }}
            accessibilityLabel="Close photo viewer"
            className="w-11 h-11 rounded-full bg-white/10 border border-white/15 items-center justify-center"
          >
            <Ionicons name="close" size={20} color="#F8FAFC" />
          </Pressable>
        </View>

        {/* Swipeable Gallery */}
        <View className="flex-1">
          <FlatList
            ref={listRef}
            data={photos}
            horizontal
            pagingEnabled
            bounces
            showsHorizontalScrollIndicator={false}
            keyExtractor={(item, idx) => `${item.url}_${idx}`}
            onMomentumScrollEnd={handleScroll}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            renderItem={({ item }) => <LightboxSlide photo={item} width={width} />}
          />
        </View>

        {/* Caption, Credit & Thumb-Zone Controls */}
        <View
          style={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
          className="px-4 pt-3 gap-3 bg-[#0a0b1e]/90 border-t border-white/10"
        >
          {(activePhoto?.caption || activePhoto?.credit) && (
            <View className="gap-0.5">
              {activePhoto.caption ? (
                <SafeText className="text-sm font-sharetech text-tics-text">
                  {activePhoto.caption}
                </SafeText>
              ) : null}
              {activePhoto.credit ? (
                <SafeText className="text-xs font-sharetech text-slate-400">
                  Photo credit: {activePhoto.credit}
                </SafeText>
              ) : null}
            </View>
          )}

          <View className="flex-row items-center justify-between gap-3">
            {photos.length > 1 ? (
              <View className="flex-row items-center gap-2">
                <Pressable
                  onPress={() => goTo(index - 1)}
                  disabled={index === 0}
                  className={`w-11 h-11 rounded-full border items-center justify-center ${
                    index === 0
                      ? 'bg-white/[0.03] border-white/5 opacity-40'
                      : 'bg-white/10 border-white/15'
                  }`}
                >
                  <Ionicons name="chevron-back" size={20} color="#F8FAFC" />
                </Pressable>
                <Pressable
                  onPress={() => goTo(index + 1)}
                  disabled={index >= photos.length - 1}
                  className={`w-11 h-11 rounded-full border items-center justify-center ${
                    index >= photos.length - 1
                      ? 'bg-white/[0.03] border-white/5 opacity-40'
                      : 'bg-white/10 border-white/15'
                  }`}
                >
                  <Ionicons name="chevron-forward" size={20} color="#F8FAFC" />
                </Pressable>
              </View>
            ) : (
              <View />
            )}

            <Pressable
              onPress={() => {
                haptics.light();
                onClose();
              }}
              className="px-6 py-3 rounded-full bg-tics-amber/40 border border-tics-amber/45"
            >
              <SafeText className="text-sm font-sharetech text-tics-text">Done</SafeText>
            </Pressable>
          </View>
        </View>
      </View>
    </ExpandableOverlay>
  );
}
