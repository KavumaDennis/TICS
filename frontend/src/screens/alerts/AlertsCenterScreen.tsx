/**
 * AlertsCenterScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Unified Alerts & Coordination Inbox.
 * Features:
 *  - Trip switcher for multi-trip travelers
 *  - Real status (All / Active / Unread / Resolved), severity, category & sort filters
 *  - Deduplication, expiry & staleness indicators, source attribution
 *  - Reactive coordination notifications inbox (useNotificationStore)
 *  - Direct deep links to alert details, recovery plans, and trip details
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';

import type { Alert } from '@/src/store/alertStore';
import { useAlertStore } from '@/src/store/alertStore';
import { useTripStore } from '@/src/store/tripStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useTripStatus } from '@/src/hooks/useTripStatus';
import { useAlertModal } from '@/src/components/AlertModal';
import { refreshTripMonitoring } from '@/src/firebase/callables';
import { SafeText } from '@/src/components/responsive/SafeText';
import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { toast } from '@/src/components/ui/ToastProvider';
import { haptics } from '@/src/motion/haptics';
import { useNotificationStore } from '@/src/store/notificationStore';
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
  dedupeAlerts,
  filterAndSortAlerts,
  formatRelativeFreshness,
  isAlertEffectivelyActive,
  isAlertExpired,
  isAlertStale,
  normalizeAlertCategory,
  type AlertCategoryFilter,
  type AlertSeverityFilter,
  type AlertSortOption,
  type AlertStatusFilter,
} from '@/src/utils/moduleFilters';

const SOURCE_LABELS: Record<string, string> = {
  openweather: 'OpenWeather',
  aviationstack: 'AviationStack',
  ai: 'TICS AI',
  system: 'TICS Monitoring',
};

const CATEGORY_ICONS: Record<string, IoniconName> = {
  flight: 'airplane-outline',
  weather: 'cloud-outline',
  transport: 'car-outline',
  general: 'information-circle-outline',
};

const STATUS_OPTIONS: {
  key: AlertStatusFilter;
  label: string;
  icon: IoniconName;
  color: string;
}[] = [
  { key: 'all', label: 'All', icon: 'layers-outline', color: '#93C5FD' },
  { key: 'active', label: 'Active', icon: 'pulse-outline', color: '#EF4444' },
  { key: 'unread', label: 'Unread', icon: 'mail-unread-outline', color: '#60A5FA' },
  { key: 'resolved', label: 'Resolved', icon: 'checkmark-done-outline', color: '#94A3B8' },
];

const SEVERITY_OPTIONS: {
  key: AlertSeverityFilter;
  label: string;
  icon: IoniconName;
  color: string;
  bg: string;
}[] = [
  { key: 'all', label: 'All', icon: 'funnel-outline', color: '#93C5FD', bg: 'rgba(30,86,205,0.40)' },
  { key: 'critical', label: 'Critical', icon: 'alert-circle-outline', color: '#EF4444', bg: 'rgba(239,68,68,0.38)' },
  { key: 'warning', label: 'Warning', icon: 'warning-outline', color: '#F59E0B', bg: 'rgba(245,158,11,0.38)' },
  { key: 'info', label: 'Info', icon: 'information-circle-outline', color: '#60A5FA', bg: 'rgba(59,130,246,0.40)' },
];

const CATEGORY_OPTIONS: {
  key: AlertCategoryFilter;
  label: string;
  icon: IoniconName;
}[] = [
  { key: 'all', label: 'All', icon: 'apps-outline' },
  { key: 'flight', label: 'Flight', icon: 'airplane-outline' },
  { key: 'weather', label: 'Weather', icon: 'cloud-outline' },
  { key: 'transport', label: 'Transport', icon: 'car-outline' },
];

function severityMeta(sev: Alert['severity'] | string, isResolved: boolean): {
  tone: SemanticTone;
  icon: IoniconName;
  color: string;
  surfaceBg: string;
  borderColor: string;
  label: string;
} {
  if (isResolved) {
    return {
      tone: 'neutral',
      icon: 'checkmark-circle-outline',
      color: '#94A3B8',
      surfaceBg: 'rgba(255,255,255,0.04)',
      borderColor: 'rgba(255,255,255,0.10)',
      label: 'RESOLVED',
    };
  }
  switch (sev) {
    case 'critical':
      return {
        tone: 'critical',
        icon: 'alert-circle-outline',
        color: '#EF4444',
        surfaceBg: 'rgba(239,68,68,0.12)',
        borderColor: 'rgba(239,68,68,0.35)',
        label: 'CRITICAL',
      };
    case 'warning':
      return {
        tone: 'warning',
        icon: 'warning-outline',
        color: '#F59E0B',
        surfaceBg: 'rgba(245,158,11,0.10)',
        borderColor: 'rgba(245,158,11,0.32)',
        label: 'WARNING',
      };
    case 'info':
      return {
        tone: 'info',
        icon: 'information-circle-outline',
        color: '#60A5FA',
        surfaceBg: 'rgba(255,255,255,0.22)',
        borderColor: 'rgba(59,130,246,0.05)',
        label: 'INFO',
      };
    default:
      return {
        tone: 'success',
        icon: 'checkmark-circle-outline',
        color: '#22C55E',
        surfaceBg: 'rgba(255,255,255,0.04)',
        borderColor: 'rgba(34,197,94,0.20)',
        label: 'LOW',
      };
  }
}

export default function AlertsCenterScreen() {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState<AlertStatusFilter>('all');
  const [severityFilter, setSeverityFilter] = useState<AlertSeverityFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<AlertCategoryFilter>('all');
  const [sortBy, setSortBy] = useState<AlertSortOption>('severity');
  const [openDropdown, setOpenDropdown] = useState<'status' | 'filters' | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const uid = useAuthStore((s) => s.token);
  const { modal: alertModal, showAlert: showRefreshAlert } = useAlertModal();
  const { modal: optionsModal, showAlert: showOptionsAlert } = useAlertModal();

  // Reactive subscriptions (never stale .getState() during render)
  const trips = useTripStore((s) => s.trips);
  const storedActiveTripId = useTripStore((s) => s.activeTripId);
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const alertsByTripId = useAlertStore((s) => s.alertsByTripId);
  const storeError = useAlertStore((s) => s.error);
  const notifications = useNotificationStore((s) => s.notifications);
  const markNotifRead = useNotificationStore((s) => s.markAsRead);

  const trip = useMemo(() => {
    const id = selectedTripId ?? storedActiveTripId;
    return id ? trips.find((t) => t.id === id) ?? trips[0] ?? null : trips[0] ?? null;
  }, [selectedTripId, storedActiveTripId, trips]);

  const { isCompleted, isCancelled } = useTripStatus(trip);
  const tripEnded = isCompleted || isCancelled;

  const rawAlerts = useMemo(() => {
    if (!trip) return [];
    return alertsByTripId[trip.id] ?? [];
  }, [alertsByTripId, trip]);

  const uniqueAlerts = useMemo(() => dedupeAlerts(rawAlerts), [rawAlerts]);

  // Always ensure the Firestore listener is active for the selected trip (including archived trips)
  // and clear any stale error from a previously selected trip.
  useEffect(() => {
    setLoadError(null);
    if (!trip || !uid) return;
    useAlertStore.getState().startAlertsListener(uid, trip.id);
  }, [trip?.id, uid]);

  // Auto-load monitoring once per active trip when no alerts are loaded yet
  const autoLoadedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!trip || !uid || refreshing || tripEnded) return;
    if (autoLoadedRef.current.has(trip.id)) return;
    if (rawAlerts.length > 0) return;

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
  }, [trip?.id, uid, rawAlerts.length, tripEnded]);

  async function handleRefresh() {
    if (!trip || !uid || refreshing || tripEnded) return;
    setRefreshing(true);
    setLoadError(null);
    try {
      await refreshTripMonitoring(trip.id);
      useAlertStore.getState().startAlertsListener(uid, trip.id);
    } catch (e: any) {
      const msg = e?.message === 'Unavailable' || e?.code === 'unavailable'
        ? 'Could not reach server. Showing cached data.'
        : (e?.message ?? 'Please try again.');
      setLoadError(msg);
      showRefreshAlert('Refresh limited', msg, [{ text: 'OK', style: 'primary' }]);
    } finally {
      setRefreshing(false);
    }
  }

  async function handleMarkAllRead() {
    if (!trip || markingRead) return;
    if (counts.unread === 0) {
      toast.info('All alerts are already read');
      return;
    }
    setMarkingRead(true);
    try {
      await useAlertStore.getState().markAllRead(trip.id);
      toast.success('All alerts marked as read');
    } catch {
      // Optimistic rollback + subtle error toast handled inside alertStore
    } finally {
      setMarkingRead(false);
    }
  }

  const resetFilters = () => {
    setStatusFilter('all');
    setSeverityFilter('all');
    setCategoryFilter('all');
    setSortBy('severity');
    setOpenDropdown(null);
  };

  const hasActiveFilters =
    statusFilter !== 'all' || severityFilter !== 'all' || categoryFilter !== 'all';

  const activeSecondaryCount =
    (severityFilter !== 'all' ? 1 : 0) + (categoryFilter !== 'all' ? 1 : 0);

  const activeStatusMeta =
    STATUS_OPTIONS.find((opt) => opt.key === statusFilter) ?? STATUS_OPTIONS[0];

  const secondaryFilterLabel = useMemo(() => {
    const parts: string[] = [];
    if (severityFilter !== 'all') {
      const sev = SEVERITY_OPTIONS.find((o) => o.key === severityFilter);
      if (sev) parts.push(sev.label);
    }
    if (categoryFilter !== 'all') {
      const cat = CATEGORY_OPTIONS.find((o) => o.key === categoryFilter);
      if (cat) parts.push(cat.label);
    }
    if (parts.length > 0) return parts.join(' · ');
    return sortBy === 'severity' ? 'Filter · Severity' : 'Filter · Newest';
  }, [severityFilter, categoryFilter, sortBy]);

  const counts = useMemo(() => {
    const active = uniqueAlerts.filter((a) => isAlertEffectivelyActive(a, tripEnded)).length;
    const unread = uniqueAlerts.filter((a) => !a.read).length;
    const resolved = uniqueAlerts.length - active;
    return { all: uniqueAlerts.length, active, unread, resolved };
  }, [uniqueAlerts, tripEnded]);

  const filtered = useMemo(
    () =>
      filterAndSortAlerts(uniqueAlerts, {
        status: statusFilter,
        severity: severityFilter,
        category: categoryFilter,
        sort: sortBy,
        tripEnded,
      }),
    [uniqueAlerts, statusFilter, severityFilter, categoryFilter, sortBy, tripEnded],
  );

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  return (
    <View className="flex-1">
      <ScreenHeader
        title="Alerts Center"
        subtitle={
          trip
            ? `${trip.title}${trip.flightNumber ? ` · ${trip.flightNumber}` : ''}${tripEnded ? ' (Archived)' : ''}`
            : 'No active trips'
        }
        onBack={() => router.back()}
        rightActions={
          <>
            <HeaderIconButton
              icon="refresh-outline"
              onPress={handleRefresh}
              loading={refreshing}
              disabled={!trip || tripEnded}
              accessibilityLabel="Refresh alerts"
            />
            <HeaderIconButton
              icon="ellipsis-horizontal"
              onPress={() =>
                showOptionsAlert('Alerts', 'Choose an action', [
                  { text: 'Mark all read', style: 'primary', onPress: handleMarkAllRead },
                  { text: 'Reset filters', onPress: resetFilters },
                  { text: 'Cancel', style: 'cancel' },
                ])
              }
              accessibilityLabel="Alert options"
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
        >
          {trips.map((t) => (
            <FilterChip
              key={t.id}
              label={t.title}
              active={t.id === trip?.id}
              onPress={() => setSelectedTripId(t.id)}
              icon="airplane-outline"
            />
          ))}
        </ScrollView>
      )}

      {/* 50/50 Dual Dropdown Filter Bar */}
      <View className="mx-2 mt-2.5 mb-2 flex-row gap-2">
        {/* Left 50%: Status dropdown (All, Active, Unread, Resolved) */}
        <Pressable
          onPress={() => {
            haptics.selection();
            setOpenDropdown((prev) => (prev === 'status' ? null : 'status'));
          }}
          accessibilityRole="button"
          accessibilityLabel="Filter by alert status"
          accessibilityState={{ expanded: openDropdown === 'status' }}
          style={{
            minHeight: 44,
            backgroundColor:
              openDropdown === 'status' || statusFilter !== 'all'
                ? 'rgba(30,86,205,0.30)'
                : 'rgba(255,255,255,0.05)',
          }}
          className="flex-1 flex-row items-center justify-between rounded-full px-3.5 py-2.5 active:opacity-85"
        >
          <View className="flex-row items-center gap-2 flex-1 mr-1">
            <Ionicons name={activeStatusMeta.icon} size={15} color={activeStatusMeta.color} />
            <SafeText
              style={{
                fontFamily: 'ShareTech_400Regular',
                color: statusFilter === 'active' ? '#EF4444' : '#F8FAFC',
              }}
              className="text-[12px] flex-shrink"
              numberOfLines={1}
            >
              {activeStatusMeta.label}
            </SafeText>
            <View className="rounded-full px-1.5 py-0.5 bg-white/10">
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular', color: '#CBD5E1' }}
                className="text-[10px]"
              >
                {counts[statusFilter]}
              </SafeText>
            </View>
          </View>
          <MorphIcon
            active={openDropdown === 'status'}
            activeName="chevron-up"
            inactiveName="chevron-down"
            size={15}
            activeColor="#93C5FD"
            inactiveColor="#94A3B8"
            pulseOnActivate={false}
          />
        </Pressable>

        {/* Right 50%: Severity, Category & Sort dropdown */}
        <Pressable
          onPress={() => {
            haptics.selection();
            setOpenDropdown((prev) => (prev === 'filters' ? null : 'filters'));
          }}
          accessibilityRole="button"
          accessibilityLabel="Filter by severity, category, and sort order"
          accessibilityState={{ expanded: openDropdown === 'filters' }}
          style={{
            minHeight: 44,
            backgroundColor:
              openDropdown === 'filters' || activeSecondaryCount > 0
                ? 'rgba(30,86,205,0.30)'
                : 'rgba(255,255,255,0.05)',
          }}
          className="flex-1 flex-row items-center justify-between rounded-full px-3.5 py-2.5 active:opacity-85"
        >
          <View className="flex-row items-center gap-2 flex-1 mr-1">
            <Ionicons
              name="options-outline"
              size={15}
              color={activeSecondaryCount > 0 ? '#60A5FA' : '#94A3B8'}
            />
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC' }}
              className="text-[12px] flex-shrink"
              numberOfLines={1}
            >
              {secondaryFilterLabel}
            </SafeText>
            {activeSecondaryCount > 0 && (
              <View className="rounded-full px-1.5 py-0.5 bg-tics-blue/30">
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular', color: '#93C5FD' }}
                  className="text-[10px]"
                >
                  {activeSecondaryCount}
                </SafeText>
              </View>
            )}
          </View>
          <MorphIcon
            active={openDropdown === 'filters'}
            activeName="chevron-up"
            inactiveName="chevron-down"
            size={15}
            activeColor="#93C5FD"
            inactiveColor="#94A3B8"
            pulseOnActivate={false}
          />
        </Pressable>
      </View>

      {/* Status Dropdown Menu */}
      {openDropdown === 'status' && (
        <View
          className="mx-2 mb-2 rounded-3xl p-2 bg-tics-amber/25 border border-tics-amber/15"
        >
          {STATUS_OPTIONS.map((opt, idx) => {
            const selected = statusFilter === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => {
                  setStatusFilter(opt.key);
                  setOpenDropdown(null);
                }}
                className="flex-row items-center justify-between px-3.5 py-4 rounded-full active:opacity-80"
                style={{
                  backgroundColor: selected ? 'rgba(30,86,205,0.28)' : 'transparent',
                  marginTop: idx > 0 ? 4 : 0,
                }}
              >
                <View className="flex-row items-center gap-2.5">
                  <Ionicons name={opt.icon} size={16} color={opt.color} />
                  <SafeText
                    style={{
                      fontFamily: 'ShareTech_400Regular',
                      color: opt.key === 'active' ? '#EF4444' : selected ? '#FFFFFF' : '#E2E8F0',
                    }}
                    className="text-[13px]"
                  >
                    {opt.label}
                  </SafeText>
                </View>
                <View className="flex-row items-center gap-2">
                  <View className="rounded-full px-2 py-0.5 bg-white/10">
                    <SafeText
                      style={{ fontFamily: 'ShareTech_400Regular', color: '#CBD5E1' }}
                      className="text-[11px]"
                    >
                      {counts[opt.key]}
                    </SafeText>
                  </View>
                  {selected && <Ionicons name="checkmark" size={16} color="#60A5FA" />}
                </View>
              </Pressable>
            );
          })}
        </View>
      )}

      {/* Severity, Category & Sort Dropdown Menu */}
      {openDropdown === 'filters' && (
        <View
          className="mx-2 mb-2 rounded-3xl p-3.5 bg-tics-amber/25 border border-tics-amber/15 gap-3.5"
        >
          {/* Severity */}
          <View>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: '#94A3B8', letterSpacing: 0.8 }}
              className="text-[10px] uppercase mb-2 ml-1"
            >
              Severity
            </SafeText>
            <View className="flex-row flex-wrap gap-2">
              {SEVERITY_OPTIONS.map((opt) => {
                const selected = severityFilter === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => setSeverityFilter(opt.key)}
                    className="flex-row items-center gap-1.5 rounded-full mb-2 px-3 py-2 active:opacity-80"
                    style={{
                      backgroundColor: selected ? opt.bg : 'rgba(255,255,255,0.05)',
                      // borderColor: selected ? opt.border : 'rgba(59,130,246,0.40)',
                    }}
                  >
                    <Ionicons
                      name={opt.icon}
                      size={13}
                      color={selected ? opt.color : '#94A3B8'}
                    />
                    <SafeText
                      style={{
                        fontFamily: 'ShareTech_400Regular',
                        color: selected ? '#F8FAFC' : '#CBD5E1',
                      }}
                      className="text-[12px]"
                    >
                      {opt.label}
                    </SafeText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Category */}
          <View>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: '#94A3B8', letterSpacing: 0.8 }}
              className="text-[10px] uppercase mb-2 ml-1"
            >
              Category
            </SafeText>
            <View className="flex-row flex-wrap gap-2">
              {CATEGORY_OPTIONS.map((opt) => {
                const selected = categoryFilter === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => setCategoryFilter(opt.key)}
                    className="flex-row items-center gap-1.5 rounded-full mb-2 px-3 py-2 active:opacity-80"
                    style={{
                      backgroundColor: selected ? 'rgba(30,86,205,0.45)' : 'rgba(255,255,255,0.05)',
                    }}
                  >
                    <Ionicons
                      name={opt.icon}
                      size={13}
                      color={selected ? '#93C5FD' : '#94A3B8'}
                    />
                    <SafeText
                      style={{
                        fontFamily: 'ShareTech_400Regular',
                        color: selected ? '#F8FAFC' : '#CBD5E1',
                      }}
                      className="text-[12px]"
                    >
                      {opt.label}
                    </SafeText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Sort */}
          <View>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: '#94A3B8', letterSpacing: 0.8 }}
              className="text-[10px] uppercase mb-2 ml-1"
            >
              Sort By
            </SafeText>
            <View className="flex-row gap-2">
              {(
                [
                  { key: 'severity', label: 'Severity', icon: 'alert-circle-outline' },
                  { key: 'newest', label: 'Newest', icon: 'time-outline' },
                ] as { key: AlertSortOption; label: string; icon: IoniconName }[]
              ).map((opt) => {
                const selected = sortBy === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => setSortBy(opt.key)}
                    className="flex-1 flex-row items-center justify-center gap-1.5 rounded-full py-4 active:opacity-80"
                    style={{
                      backgroundColor: selected ? 'rgba(30,86,205,0.35)' : 'rgba(255,255,255,0.05)',
                    }}
                  >
                    <Ionicons
                      name={opt.icon}
                      size={14}
                      color={selected ? '#93C5FD' : '#94A3B8'}
                    />
                    <SafeText
                      style={{
                        fontFamily: 'ShareTech_400Regular',
                        color: selected ? '#F8FAFC' : '#CBD5E1',
                      }}
                      className="text-[12px]"
                    >
                      {opt.label}
                    </SafeText>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Dropdown Footer */}
          <View className="flex-row items-center justify-between pt-2">
            <Pressable
              onPress={() => {
                setSeverityFilter('all');
                setCategoryFilter('all');
                setSortBy('severity');
              }}
              className="px-3 py-1.5 rounded-full bg-white/[0.06]"
            >
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular', color: '#94A3B8' }}
                className="text-[11px]"
              >
                Reset
              </SafeText>
            </Pressable>
            <Pressable
              onPress={() => setOpenDropdown(null)}
              className="px-5 py-2 rounded-full bg-tics-amber/35 border border-tics-amber/40"
            >
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC' }}
                className="text-[12px]"
              >
                Done
              </SafeText>
            </Pressable>
          </View>
        </View>
      )}

      {/* Summary & Bulk Action bar */}
      <View className="mx-2 mt-1 mb-2 px-3 py-2 flex-row items-center justify-between bg-white/[0.04] border border-white/10 rounded-full">
        <View className="flex-row items-center gap-2">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-tics-muted">
            {filtered.length} {filtered.length === 1 ? 'alert' : 'alerts'} in view
          </SafeText>
          {hasActiveFilters && (
            <Pressable onPress={resetFilters} className="px-2.5 py-0.5 rounded-full bg-white/10">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-tics-blue">
                Clear
              </SafeText>
            </Pressable>
          )}
        </View>

        {counts.unread > 0 && (
          <Pressable
            onPress={handleMarkAllRead}
            disabled={markingRead}
            className="flex-row items-center gap-1.5 bg-tics-amber/30 border border-tics-amber/30 rounded-full px-3.5 py-1.5 active:opacity-80"
          >
            <Ionicons name="checkmark-done-outline" size={14} color="#F8FAFC" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-white">
              {markingRead ? 'Marking…' : 'Mark all read'}
            </SafeText>
          </Pressable>
        )}
      </View>

      {/* Error banner */}
      {(loadError || storeError) && (
        <View className="mx-2 mb-2 px-3.5 py-2.5 rounded-2xl border border-tics-red/30 bg-tics-red/10 flex-row items-center gap-2">
          <Ionicons name="cloud-offline-outline" size={16} color="#EF4444" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-red-300 flex-1">
            {loadError || storeError}
          </SafeText>
          {!tripEnded && (
            <Pressable onPress={handleRefresh} className="px-2.5 py-1 rounded-full bg-tics-red/20">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-red-200">
                Retry
              </SafeText>
            </Pressable>
          )}
        </View>
      )}

      <ScrollView
        className="flex-1 px-2"
        contentContainerStyle={{ gap: 12, paddingBottom: 32, paddingTop: 2 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#3B82F6" />
        }
      >
        {/* Live Operator & System Coordination Notifications */}
        {notifications.length > 0 && (
          <View className="mb-1">
            <View className="flex-row items-center justify-between px-1 mb-2">
              <View className="flex-row items-center gap-1.5">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-amber text-xl font-sharetech">
                  Coordination Updates
                </SafeText>
              </View>
              {unreadNotifCount > 0 && (
                <StatusBadge label={`${unreadNotifCount} UNREAD`} tone="warning" />
              )}
            </View>
            {notifications.slice(0, 5).map((n) => (
              <Pressable
                key={n.id}
                onPress={() => {
                  void markNotifRead(n.id);
                  if (n.deepLink && n.deepLink.startsWith('/')) {
                    router.push(n.deepLink as any);
                  } else if (n.data?.assignmentId) {
                    router.push({
                      pathname: '/last-mile/tracking' as any,
                      params: { assignmentId: String(n.data.assignmentId), tripId: String(n.data.tripId ?? '') },
                    } as any);
                  } else if (n.data?.requestId) {
                    router.push('/operator/trip-requests' as any);
                  } else if (n.data?.tripId) {
                    router.push(`/operator/recovery-trip/${String(n.data.tripId)}` as any);
                  }
                }}
                className="mb-2 rounded-4xl bg-tics-amber/25 border border-tics-amber/15 p-3.5 flex-row items-center gap-3 active:opacity-80"
              >
                <View
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    backgroundColor: n.read ? 'rgba(255,255,255,0.06)' : 'rgba(245,158,11,0.16)',
                  }}
                  className="items-center justify-center"
                >
                  <Ionicons
                    name={n.read ? 'notifications-outline' : 'notifications'}
                    size={17}
                    color={n.read ? '#94A3B8' : '#F59E0B'}
                  />
                </View>
                <View className="flex-1">
                  <View className="flex-row items-center justify-between gap-2">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-tics-text flex-1" numberOfLines={1}>
                      {n.title}
                    </SafeText>
                    {!n.read && <View className="w-2 h-2 rounded-full bg-amber-400" />}
                  </View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-tics-muted mt-0.5 leading-4" numberOfLines={2}>
                    {n.message}
                  </SafeText>
                </View>
                <Ionicons name="chevron-forward" size={16} color="#64748B" style={{ marginTop: 8 }} />
              </Pressable>
            ))}
          </View>
        )}

        {/* Alert Cards */}
        {filtered.map((a) => {
          const isEffectiveActive = isAlertEffectivelyActive(a, tripEnded);
          const expired = isAlertExpired(a);
          const stale = isEffectiveActive && isAlertStale(a);
          const s = severityMeta(a.severity, !isEffectiveActive);
          const catKey = normalizeAlertCategory(a.category);
          const freshness = formatRelativeFreshness(a.updatedAt ?? a.createdAt);
          const isDisruption = isEffectiveActive && (a.severity === 'critical' || a.severity === 'warning');

          return (
            <Pressable
              key={a.id}
              onPress={() => router.push({ pathname: `/alerts/${a.id}` } as any)}
              className="active:opacity-85"
            >
              <View
                style={{
                  backgroundColor: s.surfaceBg,
                  borderColor: s.borderColor,
                  borderWidth: 1,
                }}
                className="rounded-3xl p-4"
              >
                <View className="flex-row items-start gap-3">
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      backgroundColor: `${s.color}20`,
                      borderColor: `${s.color}40`,
                      borderWidth: 1,
                    }}
                    className="items-center justify-center"
                  >
                    <Ionicons name={s.icon} size={19} color={s.color} />
                  </View>

                  <View className="flex-1">
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="flex-row items-center gap-1.5 flex-wrap flex-1">
                        <StatusBadge
                          label={expired ? 'EXPIRED' : s.label}
                          tone={expired ? 'neutral' : s.tone}
                        />
                        <StatusBadge
                          label={catKey.toUpperCase()}
                          tone="neutral"
                          icon={CATEGORY_ICONS[catKey]}
                        />
                        {!a.read && (
                          <View className="w-2 h-2 rounded-full bg-tics-blue" />
                        )}
                      </View>
                      {stale && <StatusBadge label="STALE" tone="warning" icon="time-outline" />}
                    </View>

                    <SafeText
                      style={{ fontFamily: 'ShareTech_400Regular' }}
                      className="text-tics-text text-[15px] mt-2 leading-5"
                      numberOfLines={2}
                    >
                      {a.title || 'Alert'}
                    </SafeText>

                    <SafeText
                      style={{ fontFamily: 'ShareTech_400Regular' }}
                      className="text-tics-muted text-[12px] leading-5 mt-1"
                      numberOfLines={3}
                    >
                      {a.message}
                    </SafeText>

                    {/* Footer metadata */}
                    <View className="flex-row items-center justify-between mt-3 pt-2.5 border-t border-white/10">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-400">
                        {SOURCE_LABELS[a.source ?? 'system'] ?? 'TICS Monitoring'}
                        {freshness ? ` · ${freshness}` : ''}
                      </SafeText>

                      {isDisruption && trip ? (
                        <Pressable
                          onPress={(e) => {
                            e.stopPropagation();
                            router.push(`/operator/recovery-trip/${trip.id}` as any);
                          }}
                          className="flex-row items-center gap-1 rounded-full bg-tics-amber/25 border border-tics-amber/15 px-3 py-1"
                        >
                          <Ionicons name="shield-checkmark-outline" size={12} color="#F8FAFC" />
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-white">
                            Recovery
                          </SafeText>
                        </Pressable>
                      ) : (
                        <View className="flex-row items-center gap-1">
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-400">
                            {a.read ? 'Read' : 'Details'}
                          </SafeText>
                          <Ionicons name="chevron-forward" size={13} color="#94A3B8" />
                        </View>
                      )}
                    </View>
                  </View>
                </View>
              </View>
            </Pressable>
          );
        })}

        {/* Empty state */}
        {filtered.length === 0 && (
          <StateView
            variant="empty"
            icon={hasActiveFilters ? 'options-outline' : 'shield-checkmark-outline'}
            title={hasActiveFilters ? 'No matching alerts' : 'All clear for this trip'}
            message={
              hasActiveFilters
                ? 'No alerts match your current status, severity, or category filters.'
                : trip
                  ? 'Flight delays, gate changes, and weather impacts will appear here automatically with clear next steps.'
                  : 'Add a trip to activate real-time flight and weather monitoring.'
            }
            actionLabel={hasActiveFilters ? 'Clear filters' : trip && !tripEnded ? 'Check now' : 'Add Trip'}
            onAction={
              hasActiveFilters
                ? resetFilters
                : trip && !tripEnded
                  ? handleRefresh
                  : () => router.push('/trip-input' as any)
            }
          />
        )}
      </ScrollView>

      {alertModal}
      {optionsModal}
    </View>
  );
}
