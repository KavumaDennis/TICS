/**
 * DriverDashboardScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Main Driver Mode home inside the TICS mobile app.
 * - Online / Offline availability toggle
 * - One-tap switch back to Traveler Mode
 * - Real-time active pickup assignments with quick chat & detail navigation
 * - Completed ride history
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Switch,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ScreenBackground from '@/src/components/ScreenBackground';
import Card from '@/src/components/Card';
import DriverTabBar from '@/src/components/DriverTabBar';
import EcosystemChatModal from '@/src/components/EcosystemChatModal';
import { SafeText } from '@/src/components/responsive/SafeText';
import { toast } from '@/src/components/ui/ToastProvider';
import { haptics } from '@/src/motion/haptics';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import { useDriverModeStore } from '@/src/store/driverModeStore';
import {
  getDestinationLabel,
  listenToDriverAssignments,
  listenToDriverProfile,
  setDriverOnlineStatus,
  setUserActiveMode,
  type DriverAssignment,
  type DriverRecord,
} from '@/src/services/DriverService';
import { Text } from 'react-native';

const STATUS_STYLE: Record<string, { label: string; color: string; bg: string }> = {
  assigned: { label: 'Assigned', color: '#60A5FA', bg: 'rgba(59,130,246,0.18)' },
  en_route: { label: 'En Route', color: '#60A5FA', bg: 'rgba(59,130,246,0.18)' },
  driver_en_route: { label: 'En Route', color: '#60A5FA', bg: 'rgba(59,130,246,0.18)' },
  arrived: { label: 'Arrived', color: '#4ADE80', bg: 'rgba(34,197,94,0.18)' },
  driver_arrived: { label: 'Arrived', color: '#4ADE80', bg: 'rgba(34,197,94,0.18)' },
  ride_started: { label: 'In Progress', color: '#C084FC', bg: 'rgba(139,92,246,0.18)' },
  in_progress: { label: 'In Progress', color: '#C084FC', bg: 'rgba(139,92,246,0.18)' },
  near_destination: { label: 'Near Drop-Off', color: '#FBBF24', bg: 'rgba(245,158,11,0.18)' },
  completed: { label: 'Completed', color: '#4ADE80', bg: 'rgba(34,197,94,0.15)' },
  cancelled: { label: 'Cancelled', color: '#F87171', bg: 'rgba(239,68,68,0.15)' },
};

export default function DriverDashboardScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const uid = useAuthStore((s) => s.token);
  const userDoc = useUserDocStore((s) => s.doc);
  const { setMode, setOnline: setStoreOnline } = useDriverModeStore();

  const [driverProfile, setDriverProfile] = useState<DriverRecord | null>(null);
  const [assignments, setAssignments] = useState<DriverAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(userDoc?.driverProfile?.online ?? true);
  const [chatTarget, setChatTarget] = useState<DriverAssignment | null>(null);

  useEffect(() => {
    if (!uid) return;
    setMode('driver');
    void setUserActiveMode(uid, 'driver');

    const unsubProfile = listenToDriverProfile(uid, (profile) => {
      setDriverProfile(profile);
      if (typeof profile?.online === 'boolean') {
        setOnline(profile.online);
        setStoreOnline(profile.online);
      }
    });

    const unsubAssignments = listenToDriverAssignments(uid, (list) => {
      setAssignments(list);
      setLoading(false);
    });

    return () => {
      unsubProfile();
      unsubAssignments();
    };
  }, [uid, setMode, setStoreOnline]);

  const activeAssignments = useMemo(
    () => assignments.filter((a) => a.status !== 'completed' && a.status !== 'cancelled'),
    [assignments],
  );

  const completedAssignments = useMemo(
    () => assignments.filter((a) => a.status === 'completed').slice(0, 8),
    [assignments],
  );

  const handleToggleOnline = async (next: boolean) => {
    if (!uid) return;
    haptics.selection();
    setOnline(next);
    setStoreOnline(next);
    const driverDocId = driverProfile?.id || userDoc?.driverProfile?.driverDocId || uid;
    try {
      await setDriverOnlineStatus(driverDocId, uid, next);
      toast.info(next ? 'You are now Online for pickups.' : 'You are now Offline.');
    } catch {
      setOnline(!next);
      setStoreOnline(!next);
      toast.error('Could not update availability.');
    }
  };

  const handleSwitchToTraveler = () => {
    haptics.light();
    setMode('traveler');
    if (uid) void setUserActiveMode(uid, 'traveler');
    router.replace('/(tabs)/home' as any);
  };

  const vehicleLabel = driverProfile?.vehicle || userDoc?.driverProfile?.vehicle || 'Vehicle not set';
  const plateLabel = driverProfile?.plateNumber || userDoc?.driverProfile?.plateNumber || '—';
  const operatorLabel = driverProfile?.operatorName || userDoc?.driverProfile?.operatorName || null;

  return (
    <ScreenBackground variant="blue">
      <View className='p-1' style={{ flex: 1}}>
        {/* Header */}
        <View className="flex-row items-center gap-2 rounded-full border border-tics-amber/10 bg-tics-amber/25 p-2">
          <Pressable
            onPress={handleSwitchToTraveler}
            style={{ height: 46 }}
            className="flex-row items-center gap-1.5 rounded-full border border-tics-amber/20 bg-tics-amber/35 px-3.5 active:opacity-80"
          >
            <Ionicons name="swap-horizontal" size={16} color="#f8fafc" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-white">
              Traveler
            </SafeText>
          </Pressable>

          <View className="flex-1 px-1">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[16px] text-white" numberOfLines={1}>
              Driver Mode
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-300" numberOfLines={1}>
              {vehicleLabel} · {plateLabel}
            </SafeText>
          </View>

          <Pressable
            onPress={() => {
              haptics.light();
              router.push('/driver/onboarding' as any);
            }}
            style={{ width: 46, height: 46 }}
            accessibilityLabel="Edit driver profile"
            className="items-center justify-center rounded-full border border-tics-amber/20 bg-tics-amber/35 active:opacity-80"
          >
            <Ionicons name="create-outline" size={19} color="#f8fafc" />
          </Pressable>
        </View>

        <ScrollView
          className="mt-4 flex-1"
          contentContainerStyle={{ gap: 14, paddingBottom: 16 }}
          showsVerticalScrollIndicator={false}
        >
          {/* Availability Card */}
          <Card className="px-4 py-4">
            <View className="flex-row items-center justify-between">
              <View className="flex-1 pr-3">
                <View className="flex-row items-center gap-2">
                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      backgroundColor: online ? '#22C55E' : '#64748B',
                    }}
                  />
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[15px] text-white">
                    {online ? 'Online — Ready for Pickups' : 'Offline — Not Receiving Rides'}
                  </SafeText>
                </View>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[11px] text-slate-400">
                  {operatorLabel
                    ? `Linked to ${operatorLabel}`
                    : 'Independent driver — operators can link you by email'}
                </SafeText>
              </View>
              <Switch
                value={online}
                onValueChange={handleToggleOnline}
                trackColor={{ false: '#334155', true: '#22C55E' }}
              />
            </View>
          </Card>

          {/* Active Pickups */}
          <View className="gap-3">
            <View className="flex-row items-center justify-between px-1">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] tracking-wider text-tics-amber">
                ACTIVE PICKUPS ({activeAssignments.length})
              </SafeText>
            </View>

            {loading ? (
              <Card className="items-center py-8">
                <ActivityIndicator size="small" color="#60A5FA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-[12px] text-slate-400">
                  Loading assignments...
                </SafeText>
              </Card>
            ) : activeAssignments.length === 0 ? (
              <Card className="items-center px-1 py-8">
                <Ionicons name="car-outline" size={38} color="rgba(248,250,252,0.22)" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-3 text-[15px] text-white">
                  No active pickups assigned
                </SafeText>
                <Text
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className="mt-1.5 text-center text-[12px] leading-5 text-slate-400"
                >
                  When your operator assigns you a pickup, you will get a push notification and it will appear here in real time.
                </Text>
                <Pressable
                  onPress={() => {
                    haptics.light();
                    router.push('/driver/assignment/active' as any);
                  }}
                  className="mt-4 flex-row gap-2 rounded-full border border-tics-amber/30 bg-tics-amber/25 px-4 py-6 w-full items-center justify-center active:opacity-80"
                >
                  <Ionicons name="navigate-outline" size={15} color="#f8fafc" />
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-white">
                    Open Active Ride Console
                  </SafeText>
                </Pressable>
              </Card>
            ) : (
              activeAssignments.map((item) => {
                const st = STATUS_STYLE[item.status] || STATUS_STYLE.assigned;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      haptics.light();
                      router.push(`/driver/assignment/${item.id}` as any);
                    }}
                    className="active:opacity-90"
                  >
                    <Card className="px-4 py-4">
                      <View className="flex-row items-start justify-between gap-2">
                        <View className="flex-1">
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[16px] text-white">
                            {item.travelerName || 'Assigned Traveler'}
                          </SafeText>
                          {item.operatorName ? (
                            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-0.5 text-[11px] text-slate-400">
                              {item.operatorName}
                            </SafeText>
                          ) : null}
                        </View>
                        <View
                          style={{ backgroundColor: st.bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}
                        >
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: st.color, fontSize: 11 }}>
                            {st.label}
                          </SafeText>
                        </View>
                      </View>

                      <View className="mt-3 gap-1.5">
                        <View className="flex-row items-center gap-2">
                          <Ionicons name="location" size={14} color="#60A5FA" />
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="flex-1 text-[12px] text-slate-200" numberOfLines={1}>
                            Pickup: {item.pickupLocation || 'Airport Arrival'}
                          </SafeText>
                        </View>
                        <View className="flex-row items-center gap-2">
                          <Ionicons name="navigate" size={14} color="#A78BFA" />
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="flex-1 text-[12px] text-slate-300" numberOfLines={1}>
                            Drop-off: {getDestinationLabel(item.destination)}
                          </SafeText>
                        </View>
                      </View>

                      {item.pickupShiftedMinutes ? (
                        <View className="mt-2.5 self-start rounded-full border border-blue-400/30 bg-blue-500/15 px-3 py-1">
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-blue-300">
                            Flight delay: Pickup shifted +{item.pickupShiftedMinutes}m
                          </SafeText>
                        </View>
                      ) : null}

                      <View className="mt-3.5 flex-row items-center gap-2.5 border-t border-white/10 pt-3">
                        <Pressable
                          onPress={(e) => {
                            e.stopPropagation();
                            haptics.light();
                            setChatTarget(item);
                          }}
                          className="flex-1 flex-row items-center justify-center gap-1.5 rounded-full border border-tics-amber/20 bg-tics-amber/35 py-2.5 active:opacity-80"
                        >
                          <Ionicons name="chatbubble-ellipses-outline" size={15} color="#60A5FA" />
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-blue-300">
                            Chat
                          </SafeText>
                        </Pressable>

                        <View className="flex-1 flex-row items-center justify-center gap-1.5 rounded-full border border-tics-amber/35 bg-tics-amber/25 py-2.5">
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-white">
                            Manage Ride
                          </SafeText>
                          <Ionicons name="chevron-forward" size={14} color="#F8FAFC" />
                        </View>
                      </View>
                    </Card>
                  </Pressable>
                );
              })
            )}
          </View>

          {/* Completed History */}
          {completedAssignments.length > 0 && (
            <View className="gap-2.5">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="px-1 text-[12px] tracking-wider text-slate-400">
                RECENT COMPLETED ({completedAssignments.length})
              </SafeText>
              {completedAssignments.map((item) => (
                <Card key={item.id} className="px-4 py-3">
                  <View className="flex-row items-center justify-between">
                    <View className="flex-1 pr-2">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-white" numberOfLines={1}>
                        {item.travelerName || 'Traveler'}
                      </SafeText>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-0.5 text-[11px] text-slate-400" numberOfLines={1}>
                        {item.pickupLocation || 'Pickup'} → {getDestinationLabel(item.destination)}
                      </SafeText>
                    </View>
                    <Ionicons name="checkmark-circle" size={18} color="#4ADE80" />
                  </View>
                </Card>
              ))}
            </View>
          )}
        </ScrollView>

        <DriverTabBar
          activeAssignmentId={activeAssignments[0]?.id ?? null}
          activeCount={activeAssignments.length}
        />
      </View>

      {chatTarget && uid && (
        <EcosystemChatModal
          visible
          onClose={() => setChatTarget(null)}
          title={`Traveler · ${chatTarget.travelerName || 'Pickup'}`}
          subtitle={chatTarget.pickupLocation || 'Live pickup thread'}
          entityType="assignment"
          entityId={chatTarget.id}
          tripId={chatTarget.tripId || null}
          travelerId={chatTarget.travelerId}
          operatorId={chatTarget.operatorId || null}
          driverUid={uid}
          currentUserId={uid}
          senderRole="driver"
        />
      )}
    </ScreenBackground>
  );
}
