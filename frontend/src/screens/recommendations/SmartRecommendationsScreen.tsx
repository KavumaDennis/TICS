/**
 * SmartRecommendationsScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Real-time trip-scoped recommendations from the TICS monitoring engine.
 * Features:
 *  - Trip switcher + category filter tabs + Priority/Confidence/Newest sort
 *  - Expired recommendation filtering + local dismiss/reset controls
 *  - Clear urgency, confidence, and freshness metadata
 *  - Consistent TICS dark design system & Ionicons (zero emojis)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Share, View } from 'react-native';
import { useRouter } from 'expo-router';

import type { Recommendation } from '@/src/store/recommendationStore';
import { useTripStore } from '@/src/store/tripStore';
import { useRecommendationStore } from '@/src/store/recommendationStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useSaveStore } from '@/src/store/saveStore';
import { useAssistantStore } from '@/src/store/assistantStore';
import { useTripStatus } from '@/src/hooks/useTripStatus';
import { useAlertModal } from '@/src/components/AlertModal';
import { generateShareUpdate, refreshTripMonitoring } from '@/src/firebase/callables';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import { collection, getDocs, query, where, writeBatch } from 'firebase/firestore';
import { SafeText } from '@/src/components/responsive/SafeText';
import BottomSheet from '@/src/components/ui/BottomSheet';
import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { haptics } from '@/src/motion/haptics';
import { makeHitSlop } from '@/src/motion/tokens';
import {
  FilterChip,
  HeaderIconButton,
  ScreenHeader,
  StateView,
  StatusBadge,
  type IoniconName,
  type SemanticTone,
} from '@/src/components/ui/TicsPrimitives';
import {
  countRecommendationsByTab,
  filterAndSortRecommendations,
  formatRelativeFreshness,
  type RecSortOption,
  type RecTabId,
} from '@/src/utils/moduleFilters';

const KIND_META: Record<string, { label: string; icon: IoniconName; color: string; bg: string; border: string }> = {
  action: { label: 'Action', icon: 'flash-outline', color: '#F59E0B', bg: 'rgba(245,158,11,0.10)', border: 'rgba(245,158,11,0.30)' },
  smart_tip: { label: 'Smart tip', icon: 'bulb-outline', color: '#22C55E', bg: 'rgba(34,197,94,0.10)', border: 'rgba(34,197,94,0.28)' },
  alternative_flight: { label: 'Alt. flight', icon: 'airplane-outline', color: '#60A5FA', bg: 'rgba(59,130,246,0.10)', border: 'rgba(59,130,246,0.30)' },
  alternative_route: { label: 'Alt. route', icon: 'map-outline', color: '#A78BFA', bg: 'rgba(139,92,246,0.10)', border: 'rgba(139,92,246,0.30)' },
  transport: { label: 'Transport', icon: 'car-outline', color: '#2DD4BF', bg: 'rgba(20,184,166,0.10)', border: 'rgba(20,184,166,0.30)' },
  weather_advisory: { label: 'Weather', icon: 'rainy-outline', color: '#FB923C', bg: 'rgba(249,115,22,0.10)', border: 'rgba(249,115,22,0.30)' },
  time_optimization: { label: 'Timing', icon: 'timer-outline', color: '#F472B6', bg: 'rgba(236,72,153,0.10)', border: 'rgba(236,72,153,0.30)' },
};

const URGENCY_TONE: Record<string, { label: string; tone: SemanticTone }> = {
  high: { label: 'URGENT', tone: 'critical' },
  medium: { label: 'SOON', tone: 'warning' },
  low: { label: 'INFO', tone: 'info' },
};

const TABS: Array<{ id: RecTabId; label: string; icon: IoniconName }> = [
  { id: 'all', label: 'All', icon: 'apps-outline' },
  { id: 'flight', label: 'Flight', icon: 'airplane-outline' },
  { id: 'weather', label: 'Weather', icon: 'cloud-outline' },
  { id: 'timing', label: 'Timing', icon: 'time-outline' },
  { id: 'tips', label: 'Tips', icon: 'bulb-outline' },
];

const SORT_LABELS: Record<RecSortOption, string> = {
  priority: 'Priority',
  confidence: 'Confidence',
  newest: 'Newest',
};

const NEXT_SORT: Record<RecSortOption, RecSortOption> = {
  priority: 'confidence',
  confidence: 'newest',
  newest: 'priority',
};

export default function SmartRecommendationsScreen() {
  const router = useRouter();
  const [tab, setTab] = useState<RecTabId>('all');
  const [sortBy, setSortBy] = useState<RecSortOption>('priority');
  const [dismissedByTripId, setDismissedByTripId] = useState<Record<string, string[]>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const uid = useAuthStore((s) => s.token);
  const { modal: alertModal, showAlert: showAlertModal } = useAlertModal();

  const trips = useTripStore((s) => s.trips);
  const storedActiveId = useTripStore((s) => s.activeTripId);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const trip = useMemo(() => {
    const id = selectedTripId ?? storedActiveId;
    return id ? trips.find((t) => t.id === id) ?? trips[0] ?? null : trips[0] ?? null;
  }, [selectedTripId, storedActiveId, trips]);

  const { isCompleted, isCancelled } = useTripStatus(trip);
  const isCompletedOrCancelled = isCompleted || isCancelled;

  const byTripId = useRecommendationStore((s) => s.byTripId);
  const storeError = useRecommendationStore((s) => s.error);
  const items = useMemo(() => (trip ? byTripId[trip.id] ?? [] : []), [byTripId, trip]);
  const { toggleSave, isSaved } = useSaveStore();

  const dismissedIds = useMemo(
    () => new Set(trip ? dismissedByTripId[trip.id] ?? [] : []),
    [dismissedByTripId, trip],
  );

  const filtered = useMemo(
    () => filterAndSortRecommendations(items, { tab, sort: sortBy, dismissedIds }),
    [items, tab, sortBy, dismissedIds],
  );

  const counts = useMemo(
    () => countRecommendationsByTab(items, { dismissedIds }),
    [items, dismissedIds],
  );

  // Ensure the Firestore recommendations listener is active for the selected trip
  // and clear stale error state when switching trips.
  useEffect(() => {
    setLoadError(null);
    if (!trip || !uid) return;
    useRecommendationStore.getState().startRecommendationsListener(uid, trip.id);
  }, [trip?.id, uid]);

  const autoLoadedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!trip || !uid || refreshing || isCompletedOrCancelled) return;
    if (autoLoadedRef.current.has(trip.id)) return;
    if (items.length > 0) return;

    autoLoadedRef.current.add(trip.id);
    (async () => {
      setRefreshing(true);
      setLoadError(null);
      try {
        await refreshTripMonitoring(trip.id);
      } catch (e: any) {
        setLoadError(e?.message ?? null);
      } finally {
        setRefreshing(false);
      }
    })();
  }, [trip?.id, uid, items.length, isCompletedOrCancelled]);

  async function handleRefresh() {
    if (!trip || !uid || refreshing || isCompletedOrCancelled) return;
    setRefreshing(true);
    setLoadError(null);
    try {
      await refreshTripMonitoring(trip.id);
      useRecommendationStore.getState().startRecommendationsListener(uid, trip.id);
    } catch (e: any) {
      const msg =
        e?.message === 'Unavailable' || e?.code === 'unavailable'
          ? 'Could not reach server. Showing cached recommendations.'
          : (e?.message ?? 'Please try again.');
      setLoadError(msg);
      showAlertModal('Refresh limited', msg, [{ text: 'OK', style: 'primary' }]);
    } finally {
      setRefreshing(false);
    }
  }

  async function handleShare() {
    if (!trip) return;
    setSharing(true);
    try {
      const { shareText } = await generateShareUpdate(trip.id);
      await Share.share({ message: shareText, title: trip.title });
    } catch {
      const fallbackMessage = [
        trip.title,
        `Route: ${trip.from || 'Origin'} to ${trip.to || 'Destination'}`,
        trip.departureTime ? `Departure: ${new Date(trip.departureTime).toLocaleDateString()}` : '',
        '',
        'Shared via TICS',
      ]
        .filter(Boolean)
        .join('\n');

      try {
        await Share.share({ message: fallbackMessage, title: trip?.title ?? 'TICS Trip' });
      } catch {
        // User cancelled share
      }
    } finally {
      setSharing(false);
    }
  }

  async function handleToggleSave(rec: Recommendation) {
    const currentlySaved = isSaved(rec.id);
    if (currentlySaved) haptics.light();
    else haptics.success();
    try {
      // Optimistic update + rollback error toast handled in saveStore
      await toggleSave({
        itemId: rec.id,
        itemType: 'recommendation',
        tripId: rec.tripId,
        data: { title: rec.title, message: rec.message, kind: rec.kind, category: rec.category },
      });
    } catch {
      // Error toast & rollback already fired by saveStore
    }
  }

  function handleDismiss(recId: string) {
    if (!trip) return;
    setDismissedByTripId((prev) => {
      const existing = prev[trip.id] ?? [];
      if (existing.includes(recId)) return prev;
      return { ...prev, [trip.id]: [...existing, recId] };
    });
  }

  function clearDismissedForTrip() {
    if (!trip) return;
    setDismissedByTripId((prev) => {
      if (!prev[trip.id]?.length) return prev;
      const next = { ...prev };
      delete next[trip.id];
      return next;
    });
  }

  function handleAskAIDestinationTips(rec: Recommendation) {
    const msg = `[Recommendation Follow-Up]\nTrip: ${trip?.title ?? 'My trip'} (${trip?.from ?? ''} to ${trip?.to ?? ''})\nRecommendation: ${rec.title}\n${rec.message}\n\nPlease explain how I should act on this recommendation.`;
    useAssistantStore.getState().setPendingMessage(msg, rec.tripId);
    router.push('/(tabs)/assistant' as any);
  }

  async function handleClearCompleted() {
    if (!trip || !uid) return;
    try {
      const db = getFirebaseFirestore();
      const batch = writeBatch(db);
      const recSnap = await getDocs(
        query(collection(db, 'recommendations'), where('tripId', '==', trip.id)),
      );
      recSnap.docs.forEach((d) => batch.delete(d.ref));
      const tripRecSnap = await getDocs(collection(db, 'trips', trip.id, 'recommendations'));
      tripRecSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      useRecommendationStore.getState().clearTripRecommendations(trip.id);
      clearDismissedForTrip();
      showAlertModal('Cleared', `Recommendations cleared for "${trip.title}".`, [{ text: 'OK', style: 'primary' }]);
    } catch (e: any) {
      showAlertModal('Error', e?.message ?? 'Could not clear recommendations.', [{ text: 'OK', style: 'primary' }]);
    }
  }

  return (
    <View className="flex-1">
      <ScreenHeader
        title="Recommendations"
        subtitle={
          trip
            ? `${trip.title} · ${counts.all} insight${counts.all !== 1 ? 's' : ''}`
            : 'No trip selected'
        }
        onBack={() => router.back()}
        rightActions={
          <>
            <HeaderIconButton
              icon="refresh-outline"
              onPress={handleRefresh}
              loading={refreshing}
              disabled={!trip || isCompletedOrCancelled}
              accessibilityLabel="Refresh recommendations"
            />
            <HeaderIconButton
              icon="ellipsis-horizontal"
              onPress={() => setShowOptions(true)}
              accessibilityLabel="Recommendation options"
            />
          </>
        }
      />

      {/* Trip switcher */}
      {trips.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ maxHeight: 44 }}
          contentContainerStyle={{ paddingHorizontal: 10, gap: 8, alignItems: 'center' }}
          className='mb-2'
        >
          {trips.map((t) => (
            <FilterChip
              key={t.id}
              label={t.title}
              active={t.id === trip?.id}
              icon="airplane-outline"
              onPress={() => setSelectedTripId(t.id)}
            />
          ))}
        </ScrollView>
      )}

      {/* Category & Sort chips */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ maxHeight: 48 }}
        contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 6, gap: 8, alignItems: 'center' }}
      >
        {TABS.map((t) => (
          <FilterChip
            key={t.id}
            label={t.label}
            icon={t.icon}
            count={counts[t.id]}
            active={tab === t.id}
            tone={tab === t.id ? 'success' : 'accent'}
            onPress={() => setTab(t.id)}
          />
        ))}
        <View className="w-px h-5 bg-white/10 mx-0.5" />
        <FilterChip
          label={`Sort: ${SORT_LABELS[sortBy]}`}
          active
          tone="neutral"
          icon="swap-vertical-outline"
          onPress={() => setSortBy(NEXT_SORT[sortBy])}
        />
      </ScrollView>

      {/* Active filter / dismissed info bar */}
      {(tab !== 'all' || dismissedIds.size > 0) && (
        <View className="mx-3 mb-2 px-3 py-2 rounded-full bg-white/[0.04] border border-white/10 flex-row items-center justify-between">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-tics-muted">
            {filtered.length} shown{dismissedIds.size > 0 ? ` · ${dismissedIds.size} hidden` : ''}
          </SafeText>
          <Pressable
            onPress={() => {
              haptics.selection();
              setTab('all');
              clearDismissedForTrip();
            }}
            hitSlop={makeHitSlop(56, 28)}
            className="px-3 py-1.5 rounded-full bg-white/10"
          >
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-tics-blue">
              Reset
            </SafeText>
          </Pressable>
        </View>
      )}

      {isCompletedOrCancelled && trip && (
        <View className="mx-3 mb-2 px-3.5 py-2.5 rounded-2xl border border-white/10 bg-white/[0.04] flex-row items-center gap-2">
          <Ionicons name="archive-outline" size={15} color="#94A3B8" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-300 flex-1">
            This trip has ended — recommendations below are archived for reference.
          </SafeText>
        </View>
      )}

      {(loadError || storeError) && (
        <View className="mx-3 mb-2 px-3.5 py-2.5 rounded-2xl border border-tics-red/30 bg-tics-red/10 flex-row items-center gap-2">
          <Ionicons name="cloud-offline-outline" size={16} color="#EF4444" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-red-300 flex-1">
            {loadError || storeError}
          </SafeText>
          {!isCompletedOrCancelled && (
            <Pressable onPress={handleRefresh} className="px-2.5 py-1 rounded-full bg-tics-red/20">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-red-200">
                Retry
              </SafeText>
            </Pressable>
          )}
        </View>
      )}

      {/* Cards */}
      <ScrollView
        className="flex-1 px-3"
        contentContainerStyle={{ gap: 14, paddingBottom: 32, paddingTop: 4 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#3B82F6" />
        }
      >
        {filtered.map((rec) => {
          const meta = KIND_META[rec.kind] ?? KIND_META.smart_tip;
          const urgency = URGENCY_TONE[rec.urgency ?? 'low'] ?? URGENCY_TONE.low;
          const saved = isSaved(rec.id);
          const freshness = formatRelativeFreshness(rec.createdAt);

          return (
            <View
              key={rec.id}
              style={{
                backgroundColor: meta.bg,
                borderColor: meta.border,
                borderWidth: 1,
              }}
              className="rounded-3xl p-4"
            >
              {/* Kind + urgency + dismiss row */}
              <View className="flex-row items-center justify-between mb-3">
                <View className="flex-row items-center gap-2">
                  <View
                    style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: `${meta.color}22` }}
                    className="items-center justify-center"
                  >
                    <Ionicons name={meta.icon} size={17} color={meta.color} />
                  </View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: meta.color }} className="text-[11px] tracking-wider uppercase">
                    {meta.label}
                  </SafeText>
                </View>

                <View className="flex-row items-center gap-2">
                  {isCompletedOrCancelled ? (
                    <StatusBadge label="ARCHIVED" tone="neutral" />
                  ) : (
                    rec.urgency && <StatusBadge label={urgency.label} tone={urgency.tone} />
                  )}
                  <Pressable
                    onPress={() => {
                      haptics.light();
                      handleDismiss(rec.id);
                    }}
                    hitSlop={makeHitSlop(32, 32)}
                    accessibilityRole="button"
                    accessibilityLabel="Dismiss recommendation"
                    className="w-8 h-8 rounded-full bg-white/[0.06] items-center justify-center"
                  >
                    <Ionicons name="close" size={15} color="#94A3B8" />
                  </Pressable>
                </View>
              </View>

              {/* Title & message */}
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[15px] leading-6">
                {rec.title}
              </SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[13px] leading-5 mt-1.5" numberOfLines={3}>
                {rec.message}
              </SafeText>

              {/* Relevance / Confidence + Freshness */}
              <View className="flex-row items-center justify-between mt-3 pt-2.5 border-t border-white/10">
                {rec.confidenceScore != null ? (
                  <View className="flex-row items-center gap-1.5">
                    <Ionicons name="analytics-outline" size={13} color={meta.color} />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-300">
                      {Math.round(Math.min(1, Math.max(0, rec.confidenceScore)) * 100)}% relevance
                    </SafeText>
                  </View>
                ) : (
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-400">
                    {rec.category ? rec.category.toUpperCase() : 'TRIP INSIGHT'}
                  </SafeText>
                )}
                {freshness && (
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-slate-400">
                    {freshness}
                  </SafeText>
                )}
              </View>

              {/* Action row */}
              <View className="flex-row items-center gap-2 mt-3.5">
                <Pressable
                  onPress={() => router.push({ pathname: `/recommendations/${rec.id}` } as any)}
                  style={{ backgroundColor: `${meta.color}28`, borderColor: `${meta.color}55`, borderWidth: 1 }}
                  className="flex-1 rounded-full py-3 px-4 items-center justify-center flex-row gap-1.5 active:opacity-80"
                >
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC' }} className="text-[12px]">
                    {rec.actionText ?? 'View details'}
                  </SafeText>
                  <Ionicons name="arrow-forward" size={14} color="#F8FAFC" />
                </Pressable>

                <Pressable
                  onPress={() => handleToggleSave(rec)}
                  accessibilityRole="button"
                  accessibilityLabel={saved ? 'Unsave recommendation' : 'Save recommendation'}
                  style={{
                    width: 44,
                    height: 44,
                    borderColor: saved ? 'rgba(34,197,94,0.4)' : 'rgba(255,255,255,0.14)',
                    backgroundColor: saved ? 'rgba(34,197,94,0.14)' : 'rgba(255,255,255,0.05)',
                    borderWidth: 1,
                  }}
                  className="rounded-full items-center justify-center active:opacity-80"
                >
                  <MorphIcon
                    active={saved}
                    activeName="bookmark"
                    inactiveName="bookmark-outline"
                    size={17}
                    activeColor="#22C55E"
                    inactiveColor="#CBD5E1"
                  />
                </Pressable>

                <Pressable
                  onPress={() => handleAskAIDestinationTips(rec)}
                  accessibilityLabel="Ask AI about this recommendation"
                  style={{
                    width: 44,
                    height: 44,
                    borderColor: 'rgba(139,92,246,0.35)',
                    backgroundColor: 'rgba(139,92,246,0.12)',
                    borderWidth: 1,
                  }}
                  className="rounded-full items-center justify-center active:opacity-80"
                >
                  <Ionicons name="bulb-outline" size={17} color="#A78BFA" />
                </Pressable>
              </View>
            </View>
          );
        })}

        {/* Empty State */}
        {filtered.length === 0 && (
          <StateView
            variant="empty"
            icon={tab === 'all' ? 'analytics-outline' : 'options-outline'}
            title={
              tab === 'all'
                ? dismissedIds.size > 0
                  ? 'All recommendations hidden'
                  : 'No recommendations yet'
                : `No ${tab} recommendations`
            }
            message={
              dismissedIds.size > 0
                ? 'Restore hidden recommendations or run a fresh monitoring cycle.'
                : trip
                  ? `TICS generates recommendations from live flight, weather, and schedule data for ${trip.title}.`
                  : 'Add a trip to receive personalized recommendations based on live flight and weather monitoring.'
            }
            actionLabel={
              dismissedIds.size > 0
                ? 'Show hidden'
                : tab !== 'all'
                  ? 'Show all'
                  : trip && !isCompletedOrCancelled
                    ? refreshing
                      ? 'Checking…'
                      : 'Run monitoring cycle'
                    : 'Explore Destinations'
            }
            onAction={() => {
              if (dismissedIds.size > 0) clearDismissedForTrip();
              else if (tab !== 'all') setTab('all');
              else if (trip && !isCompletedOrCancelled) void handleRefresh();
              else router.push('/explore' as any);
            }}
          />
        )}
      </ScrollView>

      {/* Options Sheet — Hick's Law: primary actions separated from destructive overflow */}
      <BottomSheet
        visible={showOptions}
        onClose={() => setShowOptions(false)}
        title="Recommendations"
        description="Manage trip recommendations"
        maxHeightRatio={0.65}
        actions={[
          {
            label: 'Refresh monitoring',
            variant: 'primary',
            disabled: !trip || isCompletedOrCancelled || refreshing,
            onPress: () => {
              setShowOptions(false);
              void handleRefresh();
            },
          },
          {
            label: sharing ? 'Preparing share…' : 'Share trip update',
            variant: 'secondary',
            disabled: !trip || sharing,
            onPress: () => {
              setShowOptions(false);
              void handleShare();
            },
          },
          ...(dismissedIds.size > 0
            ? [
                {
                  label: `Restore ${dismissedIds.size} hidden`,
                  variant: 'secondary' as const,
                  onPress: () => {
                    setShowOptions(false);
                    clearDismissedForTrip();
                  },
                },
              ]
            : []),
        ]}
        secondaryActions={
          isCompletedOrCancelled
            ? [
                {
                  label: 'Clear completed trip recommendations',
                  variant: 'destructive' as const,
                  onPress: () => {
                    setShowOptions(false);
                    showAlertModal(
                      'Clear Recommendations?',
                      `This will permanently remove archived recommendations for "${trip?.title}".`,
                      [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Clear', style: 'destructive', onPress: () => void handleClearCompleted() },
                      ],
                    );
                  },
                },
              ]
            : undefined
        }
        thumbDismissLabel="Done"
      />
      {alertModal}
    </View>
  );
}
