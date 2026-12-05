/**
 * DriverAssignmentScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Full in-app Driver Active Pickup screen (replaces Web Portal DriverCompanionPage):
 * - Live status progression (En Route -> Arrived at Pickup -> In Progress -> Near Drop-Off -> Complete)
 * - Automatic high-priority push notifications to the traveler on every status change
 * - 4-Digit Pickup Safety PIN verification
 * - Foreground GPS broadcast to `driverLocations/{driverUid}` & `assignments/{id}`
 * - Real-time Driver <-> Traveler chat (`EcosystemChatModal` with `senderRole="driver"`)
 * - Direct Call Traveler action
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ScreenBackground from '@/src/components/ScreenBackground';
import Card from '@/src/components/Card';
import DriverTabBar from '@/src/components/DriverTabBar';
import EcosystemChatModal from '@/src/components/EcosystemChatModal';
import { SafeText } from '@/src/components/responsive/SafeText';
import { showAppAlert } from '@/src/components/AlertModal';
import { toast } from '@/src/components/ui/ToastProvider';
import { haptics } from '@/src/motion/haptics';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import {
  getCurrentPosition,
  requestLocationPermission,
  startWatchingLocation,
  stopWatchingLocation,
} from '@/src/services/LocationService';
import {
  broadcastDriverGps,
  driverUpdateAssignmentStatus,
  driverVerifyPickupPin,
  getDestinationLabel,
  listenToDriverAssignmentById,
  listenToDriverAssignments,
  type DriverAssignment,
} from '@/src/services/DriverService';

const STATUS_STEPS: Array<{
  status: 'driver_en_route' | 'driver_arrived' | 'in_progress' | 'near_destination' | 'completed';
  label: string;
  hint: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  {
    status: 'driver_en_route',
    label: 'En Route to Pickup',
    hint: 'Notifies traveler you are on the way',
    icon: 'car-outline',
  },
  {
    status: 'driver_arrived',
    label: 'Arrived at Pickup',
    hint: 'Sends high-priority arrival alert to traveler',
    icon: 'flag-outline',
  },
  {
    status: 'in_progress',
    label: 'Ride In Progress',
    hint: 'Trip underway to drop-off',
    icon: 'navigate-outline',
  },
  {
    status: 'near_destination',
    label: 'Near Drop-Off',
    hint: 'Approaching traveler destination',
    icon: 'location-outline',
  },
  {
    status: 'completed',
    label: 'Complete Ride',
    hint: 'Marks pickup finished & archives trip',
    icon: 'checkmark-circle-outline',
  },
];

export default function DriverAssignmentScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const uid = useAuthStore((s) => s.token);
  const userDoc = useUserDocStore((s) => s.doc);

  const [assignment, setAssignment] = useState<DriverAssignment | null>(null);
  const [activeCount, setActiveCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busyStatus, setBusyStatus] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [gpsActive, setGpsActive] = useState(false);
  const watchingRef = useRef(false);

  const isStandbyRoute = !id || id === 'active';
  const effectiveAssignmentId = assignment?.id || (isStandbyRoute ? null : id);

  useEffect(() => {
    if (isStandbyRoute) {
      if (!uid) {
        setAssignment(null);
        setActiveCount(0);
        setLoading(false);
        return;
      }
      setLoading(true);
      const unsub = listenToDriverAssignments(uid, (list) => {
        const activeList = list.filter(
          (a) => a.status !== 'completed' && a.status !== 'cancelled',
        );
        setActiveCount(activeList.length);
        setAssignment(activeList[0] ?? null);
        setLoading(false);
      });
      return () => unsub();
    }

    setLoading(true);
    const unsub = listenToDriverAssignmentById(id, (docData) => {
      setAssignment(docData);
      setActiveCount(
        docData && docData.status !== 'completed' && docData.status !== 'cancelled' ? 1 : 0,
      );
      setLoading(false);
    });
    return () => unsub();
  }, [id, isStandbyRoute, uid]);

  // Foreground GPS broadcast while pickup is active
  useEffect(() => {
    if (!uid || !effectiveAssignmentId || !assignment) return;
    const isActive =
      assignment.status !== 'completed' && assignment.status !== 'cancelled';

    if (!isActive) {
      if (watchingRef.current) {
        stopWatchingLocation();
        watchingRef.current = false;
        setGpsActive(false);
      }
      return;
    }

    if (watchingRef.current) return;
    let cancelled = false;

    (async () => {
      const granted = await requestLocationPermission();
      if (!granted || cancelled) return;
      watchingRef.current = true;
      setGpsActive(true);
      await startWatchingLocation(
        (loc) => {
          void broadcastDriverGps({
            driverUid: uid,
            driverDocId: assignment.driverId || userDoc?.driverProfile?.driverDocId || uid,
            operatorId: assignment.operatorId || '',
            assignmentId: effectiveAssignmentId,
            latitude: loc.latitude,
            longitude: loc.longitude,
          });
        },
        { timeInterval: 5000, distanceInterval: 15 },
      );
    })();

    return () => {
      cancelled = true;
      if (watchingRef.current) {
        stopWatchingLocation();
        watchingRef.current = false;
        setGpsActive(false);
      }
    };
  }, [uid, effectiveAssignmentId, assignment?.status, assignment?.driverId, assignment?.operatorId, userDoc?.driverProfile?.driverDocId]);

  const handleUpdateStatus = useCallback(
    async (
      nextStatus: 'driver_en_route' | 'driver_arrived' | 'in_progress' | 'near_destination' | 'completed',
    ) => {
      if (!effectiveAssignmentId || !assignment) return;
      haptics.medium();
      setBusyStatus(nextStatus);
      try {
        const pos = await getCurrentPosition().catch(() => null);
        await driverUpdateAssignmentStatus(
          effectiveAssignmentId,
          nextStatus,
          pos ? { latitude: pos.latitude, longitude: pos.longitude } : null,
        );
        if (nextStatus === 'driver_arrived') {
          toast.success('Arrival alert sent to traveler!');
        } else if (nextStatus === 'completed') {
          toast.success('Ride marked as completed.');
        } else {
          toast.success(`Status updated to ${nextStatus.replace(/_/g, ' ')}.`);
        }
      } catch (e: any) {
        showAppAlert('Update Failed', e?.message || 'Could not update pickup status.');
      } finally {
        setBusyStatus(null);
      }
    },
    [effectiveAssignmentId, assignment],
  );

  const handleVerifyPin = useCallback(async () => {
    if (!effectiveAssignmentId || !assignment) return;
    if (pinInput.trim().length !== 4) {
      showAppAlert('4-Digit PIN Required', 'Ask the traveler for their 4-digit Pickup PIN shown in their TICS app.');
      return;
    }
    haptics.medium();
    setVerifyingPin(true);
    try {
      await driverVerifyPickupPin(effectiveAssignmentId, pinInput.trim());
      setPinInput('');
      toast.success('Pickup PIN verified! Ride is now In Progress.');
    } catch (e: any) {
      showAppAlert('PIN Verification Failed', e?.message || 'Incorrect 4-digit Pickup PIN.');
    } finally {
      setVerifyingPin(false);
    }
  }, [effectiveAssignmentId, assignment, pinInput]);

  const handleCallTraveler = useCallback(() => {
    const phone = assignment?.travelerPhone;
    if (!phone) {
      toast.info('Traveler phone number is not listed — use in-app Chat instead.');
      return;
    }
    Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`);
  }, [assignment?.travelerPhone]);

  if (loading) {
    return (
      <ScreenBackground variant="blue">
        <View className="p-1" style={{ flex: 1 }}>
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator size="large" color="#60A5FA" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-3 text-[13px] text-slate-300">
              Loading pickup details...
            </SafeText>
          </View>
          <DriverTabBar activeAssignmentId={effectiveAssignmentId} activeCount={activeCount} />
        </View>
      </ScreenBackground>
    );
  }

  const hasAssignment = Boolean(assignment);

  return (
    <ScreenBackground variant="blue">
      <View className="p-1" style={{ flex: 1 }}>
        {/* Header */}
        <View className="flex-row items-center gap-3 rounded-full border border-tics-amber/10 bg-tics-amber/25 p-2">
          <Pressable
            onPress={() => {
              haptics.light();
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace('/driver' as any);
              }
            }}
            style={{ width: 46, height: 46 }}
            className="items-center justify-center rounded-full border border-tics-amber/20 bg-tics-amber/35"
          >
            <Ionicons name="chevron-back" size={22} color="#f8fafc" />
          </Pressable>
          <View className="flex-1">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[16px] text-white" numberOfLines={1}>
              {assignment?.travelerName || 'Active Ride Console'}
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] capitalize text-slate-300">
              {assignment
                ? `Status: ${assignment.status.replace(/_/g, ' ')}`
                : 'Standby · No active trip assigned'}
            </SafeText>
          </View>
          <Pressable
            disabled={!hasAssignment}
            onPress={() => {
              haptics.light();
              setChatOpen(true);
            }}
            style={{ height: 42 }}
            className={`flex-row items-center gap-1.5 rounded-full border px-3.5 ${
              hasAssignment
                ? 'border-tics-amber/35 bg-tics-amber/35 active:opacity-80'
                : 'border-white/10 bg-white/10 opacity-45'
            }`}
          >
            <Ionicons name="chatbubble-ellipses" size={16} color="#F8FAFC" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-white">
              Chat
            </SafeText>
          </Pressable>
        </View>

        <ScrollView
          className="mt-4 flex-1"
          contentContainerStyle={{ gap: 14, paddingBottom: 16 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* GPS Status Strip */}
          <View
            className={`flex-row items-center gap-2 rounded-4xl border px-4 py-3 ${
              gpsActive
                ? 'border-emerald-400/30 bg-emerald-500/15'
                : 'border-tics-amber/10 bg-tics-amber/25'
            }`}
          >
            <Ionicons
              name={gpsActive ? 'navigate' : 'navigate-outline'}
              size={15}
              color={gpsActive ? '#4ADE80' : '#94A3B8'}
            />
            <Text
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className={`flex-1 text-[11px] ${gpsActive ? 'text-emerald-300' : 'text-slate-400'}`}
            >
              {gpsActive
                ? 'Live GPS is broadcasting to your operator & traveler.'
                : hasAssignment
                  ? 'GPS broadcast paused.'
                  : 'GPS broadcast on standby — starts automatically once a pickup is assigned.'}
            </Text>
          </View>

          {/* Route & Communication Card */}
          <Card className="py-4 px-1">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] tracking-wider text-tics-amber">
              PICKUP DETAILS
            </SafeText>

            <View className="mt-3 gap-2">
              <View className="flex-row items-center gap-2">
                <Ionicons name="location" size={16} color="#60A5FA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="flex-1 text-[13px] text-white">
                  Pickup: {assignment ? assignment.pickupLocation || 'Airport Arrival' : 'Waiting for assignment'}
                </SafeText>
              </View>
              <View className="flex-row items-center gap-2">
                <Ionicons name="navigate" size={16} color="#A78BFA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="flex-1 text-[13px] text-slate-200">
                  Drop-off: {assignment ? getDestinationLabel(assignment.destination) : 'Destination will appear here'}
                </SafeText>
              </View>
              {assignment?.notes ? (
                <View className="mt-1 rounded-xl border border-white/10 bg-white/[0.04] p-3">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-300">
                    Note: {assignment.notes}
                  </SafeText>
                </View>
              ) : null}
            </View>

            <View className="mt-4 flex-row gap-2.5">
              <Pressable
                disabled={!hasAssignment}
                onPress={() => {
                  haptics.light();
                  setChatOpen(true);
                }}
                className={`flex-1 flex-row items-center justify-center gap-2 rounded-full border py-6 ${
                  hasAssignment
                    ? 'border-tics-amber/20 bg-tics-amber/35 active:opacity-80'
                    : 'border-white/10 bg-white/5 opacity-45'
                }`}
              >
                <Ionicons name="chatbubble-ellipses-outline" size={16} color="#60A5FA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-blue-200">
                  Message Traveler
                </SafeText>
              </Pressable>

              <Pressable
                disabled={!hasAssignment}
                onPress={handleCallTraveler}
                className={`flex-row items-center justify-center gap-1.5 rounded-full border px-8 py-6 ${
                  hasAssignment
                    ? 'border-emerald-400/35 bg-emerald-500/15 active:opacity-80'
                    : 'border-white/10 bg-white/5 opacity-45'
                }`}
              >
                <Ionicons name="call-outline" size={16} color="#4ADE80" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-emerald-200">
                  Call
                </SafeText>
              </Pressable>
            </View>
          </Card>

          {/* 4-Digit Safety Handshake PIN */}
          <Card className="px-1 py-4">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] tracking-wider text-tics-amber">
              4-DIGIT SAFETY HANDSHAKE PIN
            </SafeText>

            {assignment?.handshakeVerifiedAt ? (
              <View className="mt-3 flex-row items-center gap-2 rounded-2xl border border-emerald-400/35 bg-emerald-500/15 px-4 py-3">
                <Ionicons name="checkmark-circle" size={18} color="#4ADE80" />
                <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-emerald-200">
                  Pickup PIN Verified — Safe Handoff Confirmed
                </Text>
              </View>
            ) : (
              <View className="mt-3">
                <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-slate-400">
                  {hasAssignment
                    ? 'When you meet the traveler, enter the 4-digit PIN displayed on their tracking screen to start the ride.'
                    : 'Once a pickup is assigned, enter the traveler’s 4-digit Pickup PIN here to verify handoff and start the ride.'}
                </Text>
                <View className="mt-3 flex-row items-center gap-2.5">
                  <TextInput
                    editable={hasAssignment}
                    maxLength={4}
                    keyboardType="number-pad"
                    value={pinInput}
                    onChangeText={(t) => setPinInput(t.replace(/\D/g, ''))}
                    placeholder="0000"
                    placeholderTextColor="#64748b"
                    style={{
                      width: 112,
                      paddingVertical: 12,
                      backgroundColor: 'rgba(255,255,255,0.06)',
                      borderWidth: 1,
                      color: '#f8fafc',
                      fontSize: 18,
                      letterSpacing: 6,
                      textAlign: 'center',
                      fontFamily: 'ShareTech_400Regular',
                      opacity: hasAssignment ? 1 : 0.45,
                    }}
                    className='py-5 border border-tics-amber/45 rounded-full'
                  />
                  <Pressable
                    onPress={handleVerifyPin}
                    disabled={!hasAssignment || verifyingPin || pinInput.length !== 4}
                    className={`flex-1 flex-row items-center justify-center gap-2 rounded-full border py-6 ${
                      hasAssignment && pinInput.length === 4 && !verifyingPin
                        ? 'border-tics-amber/20 bg-tics-amber/35 active:opacity-85'
                        : 'border-white/10 bg-white/10 opacity-50'
                    }`}
                  >
                    {verifyingPin ? (
                      <ActivityIndicator size="small" color="#fff" />
                    ) : (
                      <>
                        <Ionicons name="key-outline" size={16} color="#fff" />
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-white">
                          Verify & Start
                        </SafeText>
                      </>
                    )}
                  </Pressable>
                </View>
              </View>
            )}
          </Card>

          {/* Status Progression Controls */}
          <Card className="px-1 py-4">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] tracking-wider text-tics-amber">
              UPDATE RIDE STATUS
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[11px] text-slate-400">
              {hasAssignment
                ? 'Each tap updates the traveler’s live screen and triggers an automatic push notification.'
                : 'Ride progression controls unlock automatically when an active pickup is assigned.'}
            </SafeText>

            <View className="mt-3 gap-2.5">
              {STATUS_STEPS.map((step) => {
                const isCurrent = assignment?.status === step.status;
                const isBusy = busyStatus === step.status;
                const isDisabled =
                  !hasAssignment || isCurrent || busyStatus !== null || assignment?.status === 'completed';

                return (
                  <Pressable
                    key={step.status}
                    disabled={isDisabled}
                    onPress={() => handleUpdateStatus(step.status)}
                    className={`flex-row items-center gap-3 rounded-full border px-4 py-3.5 ${
                      isCurrent
                        ? 'border-emerald-400/50 bg-emerald-500/20'
                        : step.status === 'driver_arrived' && hasAssignment
                          ? 'border-tics-amber/20 bg-tics-amber/35 active:opacity-85'
                          : 'border-tics-amber/10 bg-tics-amber/25 active:opacity-85'
                    } ${isDisabled && !isCurrent ? 'opacity-50' : ''}`}
                  >
                    <View
                      className={`h-10 w-10 items-center justify-center rounded-full ${
                        isCurrent ? 'bg-emerald-500/30' : 'bg-white/10'
                      }`}
                    >
                      {isBusy ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <Ionicons
                          name={isCurrent ? 'checkmark-circle' : step.icon}
                          size={20}
                          color={isCurrent ? '#4ADE80' : '#F8FAFC'}
                        />
                      )}
                    </View>
                    <View className="flex-1">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">
                        {step.label}
                      </SafeText>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-slate-400">
                        {step.hint}
                      </SafeText>
                    </View>
                    {isCurrent ? (
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-emerald-300">
                        ACTIVE
                      </SafeText>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </Card>
        </ScrollView>

        <DriverTabBar activeAssignmentId={effectiveAssignmentId} activeCount={activeCount} />
      </View>

      {uid && assignment && (
        <EcosystemChatModal
          visible={chatOpen}
          onClose={() => setChatOpen(false)}
          title={`Traveler · ${assignment.travelerName || 'Pickup'}`}
          subtitle={assignment.pickupLocation || 'Live pickup thread'}
          entityType="assignment"
          entityId={assignment.id}
          tripId={assignment.tripId || null}
          travelerId={assignment.travelerId}
          operatorId={assignment.operatorId || null}
          driverUid={uid}
          currentUserId={uid}
          senderRole="driver"
        />
      )}
    </ScreenBackground>
  );
}
