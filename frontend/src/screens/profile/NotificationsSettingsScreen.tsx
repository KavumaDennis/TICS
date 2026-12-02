import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, Switch, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';

import ScreenBackground from '@/src/components/ScreenBackground';
import Card from '@/src/components/Card';
import { SafeText } from '@/src/components/responsive/SafeText';
import { toast } from '@/src/components/ui/ToastProvider';
import { haptics } from '@/src/motion/haptics';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';

type NotificationKey = 'tripUpdates' | 'disruptionAlerts' | 'emailDigest';

type NotificationPrefs = {
  tripUpdates: boolean;
  disruptionAlerts: boolean;
  emailDigest: boolean;
};

const DEFAULTS: NotificationPrefs = {
  tripUpdates: true,
  disruptionAlerts: true,
  emailDigest: false,
};

export default function NotificationsSettingsScreen() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.token);
  const userDoc = useUserDocStore((s) => s.doc);

  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULTS);
  const prefsRef = useRef<NotificationPrefs>(DEFAULTS);

  useEffect(() => {
    const stored = userDoc?.notificationPreferences ?? {};
    const hydrated = {
      tripUpdates: stored.tripUpdates ?? DEFAULTS.tripUpdates,
      disruptionAlerts: stored.disruptionAlerts ?? DEFAULTS.disruptionAlerts,
      emailDigest: stored.emailDigest ?? DEFAULTS.emailDigest,
    };
    prefsRef.current = hydrated;
    setPrefs(hydrated);
  }, [userDoc]);

  /**
   * Doherty Threshold (Principle 10): instant per-key optimistic toggle without
   * locking sibling switches, paired with exact per-key rollback + error toast.
   */
  async function updatePref(key: NotificationKey, value: boolean) {
    if (!uid) return;
    haptics.selection();
    const prevValue = prefsRef.current[key];
    const next = { ...prefsRef.current, [key]: value };
    prefsRef.current = next;
    setPrefs(next);

    try {
      await updateDoc(doc(getFirebaseFirestore(), 'users', uid), {
        [`notificationPreferences.${key}`]: value,
        updatedAt: serverTimestamp(),
      });
    } catch (e: any) {
      // Roll back only this key so concurrent switches stay intact
      const reverted = { ...prefsRef.current, [key]: prevValue };
      prefsRef.current = reverted;
      setPrefs(reverted);
      toast.error(e?.message ?? 'Could not save notification preference. Restored.');
    }
  }

  return (
    <ScreenBackground variant="blue">
      <View className="flex-1 p-1">
        <View className="flex-row items-center bg-tics-amber/25 border border-tics-amber/10 rounded-full p-2 gap-2">
          <Pressable
            onPress={() => {
              haptics.light();
              router.back();
            }}
            style={{ height: 46, width: 46 }}
            className="items-center justify-center bg-tics-amber/35 border border-tics-amber/20 rounded-full">
            <Ionicons name="chevron-back" size={22} color="#f8fafc" />
          </Pressable>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[17px] text-white">Notifications</SafeText>
          <View className="w-10" />
        </View>

        <ScrollView className="mt-6" contentContainerClassName="gap-4 pb-28" bounces overScrollMode="always">
          <Card className="py-5 px-2">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">Channels</SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-[12px] leading-5 text-slate-500">
              These preferences are saved to your account and apply to every device you sign in on.
            </SafeText>

            <View className="mt-5 flex-row items-center justify-between border-t border-white/10 pt-4">
              <View className="flex-1 pr-4">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">Trip updates</SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[12px] text-slate-500">Departures, arrivals, timeline changes</SafeText>
              </View>
              <Switch
                value={prefs.tripUpdates}
                onValueChange={(v) => updatePref('tripUpdates', v)}
                trackColor={{ false: '#334155', true: '#2563eb' }}
              />
            </View>

            <View className="mt-4 flex-row items-center justify-between border-t border-white/10 pt-4">
              <View className="flex-1 pr-4">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">Disruption alerts</SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[12px] text-slate-500">Delays, cancellations, gate moves</SafeText>
              </View>
              <Switch
                value={prefs.disruptionAlerts}
                onValueChange={(v) => updatePref('disruptionAlerts', v)}
                trackColor={{ false: '#334155', true: '#2563eb' }}
              />
            </View>

            <View className="mt-4 flex-row items-center justify-between border-t border-white/10 pt-4">
              <View className="flex-1 pr-4">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">Weekly digest email</SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[12px] text-slate-500">Summary of trips & recommendations</SafeText>
              </View>
              <Switch
                value={prefs.emailDigest}
                onValueChange={(v) => updatePref('emailDigest', v)}
                trackColor={{ false: '#334155', true: '#2563eb' }}
              />
            </View>
          </Card>
        </ScrollView>
      </View>
    </ScreenBackground>
  );
}
