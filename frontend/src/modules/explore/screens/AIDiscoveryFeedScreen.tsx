/**
 * AIDiscoveryFeedScreen - AI Discovery feed.
 * Shows personalized discovery sections from the AI engine.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { View, ScrollView, TouchableOpacity, Pressable, RefreshControl, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useAIDiscoveryFeed } from '@/src/modules/explore/hooks/useAIDiscoveryFeed';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import type { AIRecommendation, DiscoverySection } from '@/src/modules/explore/services/ai-discovery/types';
import { useSaveStore } from '@/src/store/saveStore';
import { useTripStore } from '@/src/store/tripStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useAlertModal } from '@/src/components/AlertModal';
import {
  HeaderIconButton,
  ScreenHeader,
  StateView,
} from '@/src/components/ui/TicsPrimitives';

interface Props { userLocation?: { lat: number; lng: number }; }

function RecCard({ rec, saved, onPress, onSave, onDismiss }: {
  rec: AIRecommendation; saved: boolean;
  onPress: () => void; onSave: () => void; onDismiss: () => void;
}) {
  return (
    <Pressable onPress={onPress} className="rounded-3xl border border-white/[0.08] bg-white/[0.04] overflow-hidden active:opacity-80 mb-3">
      <View className="flex-row">
        <FallbackImage
          uri={rec.imageUrl}
          style={{ width: 96, height: 118 }}
          resizeMode="cover"
        />
        <View className="flex-1 p-2.5">
          <View className="flex-row items-center gap-2 mb-1">
            <View className="bg-tics-blue/15 rounded-md px-2 py-0.5">
              <SafeText className="text-tics-blue text-[10px] font-sharetech">{rec.category}</SafeText>
            </View>
            {rec.distanceKm !== undefined && (
              <View className="flex-row items-center">
                <Ionicons name="location-outline" size={12} color="#94a3b8" />
                <SafeText className="text-gray-400 text-[11px] ml-0.5 font-sharetech">
                  {rec.distanceKm < 1 ? `${Math.round(rec.distanceKm * 1000)}m` : `${rec.distanceKm.toFixed(1)}km`}
                </SafeText>
              </View>
            )}
          </View>
          <SafeText className="text-tics-text text-sm font-semibold mb-1 font-sharetech" numberOfLines={1}>{rec.title}</SafeText>
          <SafeText className="text-gray-400 text-[11px] leading-4 mb-2 font-sharetech" numberOfLines={2}>{rec.description}</SafeText>
          {rec.reason ? (
            <View className="bg-tics-amber/15 self-start rounded-full px-2.5 py-1 flex-row items-center gap-1">
              <Ionicons name="bulb-outline" size={11} color="#60A5FA" />
              <SafeText className="text-blue-200 text-[10px] font-sharetech" numberOfLines={2}>{rec.reason}</SafeText>
            </View>
          ) : null}
          <View className="flex-row items-center gap-2 mt-2 p-1 bg-tics-amber/20 rounded-full">
            {rec.rating ? (
              <View className="flex-row items-center px-1.5 py-0.5 bg-tics-amber/25 rounded-full">
                <Ionicons name="star" size={12} color="#F59E0B" />
                <SafeText className="text-slate-100 text-[11px] ml-0.5 font-sharetech">{rec.rating.toFixed(1)}</SafeText>
              </View>
            ) : null}
            {rec.relevanceScore ? <SafeText className="text-slate-300 text-[10px] font-sharetech">{Math.min(100, Math.round(rec.relevanceScore))}% match</SafeText> : null}
            <View className="flex-1" />
            <TouchableOpacity onPress={onDismiss} hitSlop={6} className="p-1.5 bg-white/[0.06] rounded-full">
              <Ionicons name="close" size={14} color="#94a3b8" />
            </TouchableOpacity>
            <TouchableOpacity onPress={onSave} hitSlop={6} className="p-1.5 bg-white/[0.06] rounded-full">
              <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} size={14} color={saved ? '#60A5FA' : '#94a3b8'} />
            </TouchableOpacity>
            <TouchableOpacity onPress={onPress} hitSlop={6} className="p-1.5 bg-white/[0.06] rounded-full">
              <Ionicons name="arrow-forward" size={14} color="#60A5FA" />
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

export function AIDiscoveryFeedScreen({ userLocation }: Props) {
  const router = useRouter();
  const { feed, loading, refreshing, error, refresh, trackInteraction } = useAIDiscoveryFeed({ location: userLocation });
  const uid = useAuthStore((s) => s.token);
  const saveItemToLibrary = useSaveStore((s) => s.save);
  const savedItems = useSaveStore((s) => s.items);
  const { modal: alertModal, showAlert } = useAlertModal();
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());

  const visibleSections = useMemo(() => {
    if (!feed) return [];
    return feed.sections
      .map((section) => ({
        ...section,
        recommendations: section.recommendations.filter((r) => !dismissedIds.has(r.id)),
      }))
      .filter((section) => section.recommendations.length > 0);
  }, [feed, dismissedIds]);

  const handlePress = useCallback((rec: AIRecommendation, section: DiscoverySection) => {
    trackInteraction('discovery_clicked', rec, section.type);
    if (rec.destinationId) router.push(`/explore/destination/${rec.destinationId}`);
    else if (rec.eventId) router.push(`/explore/event/${rec.eventId}`);
    else if (rec.coordinates) router.push('/explore/nearby');
  }, [trackInteraction, router]);

  const handleSave = useCallback(async (rec: AIRecommendation, section: DiscoverySection) => {
    if (!uid) {
      showAlert('Sign in required', 'Sign in to save discoveries for later.', [
        { text: 'OK', style: 'primary' },
      ]);
      return;
    }
    try {
      await saveItemToLibrary({
        itemId: rec.id,
        itemType: 'recommendation',
        tripId: useTripStore.getState().activeTripId ?? 'explore',
        data: {
          title: rec.title,
          message: rec.description,
          kind: 'discovery',
          category: rec.category,
          destinationId: rec.destinationId ?? null,
          eventId: rec.eventId ?? null,
          coordinates: rec.coordinates ?? null,
        },
      });
      trackInteraction('discovery_saved', rec, section.type);
    } catch (e: any) {
      showAlert(
        'Could not save',
        e?.message ?? 'Your saved items were not updated. Please try again.',
        [{ text: 'OK', style: 'primary' }],
      );
    }
  }, [uid, saveItemToLibrary, trackInteraction, showAlert]);

  const handleDismiss = useCallback((rec: AIRecommendation, section: DiscoverySection) => {
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(rec.id);
      return next;
    });
    trackInteraction('discovery_dismissed', rec, section.type);
  }, [trackInteraction]);

  if (loading && !feed) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader title="AI Discovery" subtitle="Personalized feed" onBack={() => router.back()} />
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color="#3B82F6" />
          <SafeText className="text-slate-400 mt-4 font-sharetech">Discovering personalized experiences...</SafeText>
        </View>
      </View>
    );
  }

  if (!feed || visibleSections.length === 0) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader
          title="AI Discovery"
          subtitle="Personalized feed"
          onBack={() => router.back()}
          rightActions={<HeaderIconButton icon="refresh-outline" onPress={refresh} accessibilityLabel="Refresh feed" />}
        />
        <StateView
          icon="compass-outline"
          title="No discoveries to show"
          message={error || 'Refresh to load personalized recommendations based on your travel profile.'}
          actionLabel={dismissedIds.size > 0 ? 'Restore Dismissed' : 'Refresh'}
          onAction={dismissedIds.size > 0 ? () => setDismissedIds(new Set()) : refresh}
        />
        {alertModal}
      </View>
    );
  }

  return (
    <View className="flex-1 bg-[#0a0b1e]">
      <ScreenHeader
        title="AI Discovery"
        subtitle="Personalized travel experiences"
        onBack={() => router.back()}
        rightActions={<HeaderIconButton icon="refresh-outline" onPress={refresh} accessibilityLabel="Refresh discoveries" />}
      />
      <ScrollView
        className="flex-1 px-3"
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor="#3B82F6" />}
      >
        {feed.source === 'ranked' && (
          <View className="mb-3 bg-tics-blue/15 border border-tics-blue/25 rounded-full px-3 py-1 self-start">
            <SafeText className="text-blue-200 text-[11px] font-sharetech">Smart Suggestions (AI unavailable)</SafeText>
          </View>
        )}

        {visibleSections.map((section) => (
          <View key={section.id} className="mb-6">
            <SafeText className="text-tics-text text-lg font-semibold mb-0.5 font-sharetech">{section.title}</SafeText>
            <SafeText className="text-slate-400 text-xs mb-3 font-sharetech">{section.subtitle}</SafeText>
            {section.recommendations.map((rec) => (
              <RecCard
                key={rec.id}
                rec={rec}
                saved={savedItems.some((s) => s.itemId === rec.id)}
                onPress={() => handlePress(rec, section)}
                onSave={() => handleSave(rec, section)}
                onDismiss={() => handleDismiss(rec, section)}
              />
            ))}
          </View>
        ))}

        <View className="px-4 pb-10 items-center">
          <SafeText className="text-slate-500 text-xs text-center font-sharetech">
            Recommendations are based on your preferences, location, trips, and behavior.
          </SafeText>
        </View>
      </ScrollView>
      {alertModal}
    </View>
  );
}