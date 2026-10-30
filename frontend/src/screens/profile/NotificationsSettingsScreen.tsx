import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, Switch, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';

import ScreenBackground from '@/src/components/ScreenBackground';
import Card from '@/src/components/Card';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useAlertModal } from '@/src/components/AlertModal';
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
  const { modal: alertModal, showAlert } = useAlertModal();

  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULTS);
  const [savingKey, setSavingKey] = useState<NotificationKey | null>(null);

  useEffect(() => {
    const stored = userDoc?.notificationPreferences ?? {};
    setPrefs({
      tripUpdates: stored.tripUpdates ?? DEFAULTS.tripUpdates,
      disruptionAlerts: stored.disruptionAlerts ?? DEFAULTS.disruptionAlerts,
      emailDigest: stored.emailDigest ?? DEFAULTS.emailDigest,
    });
  }, [userDoc]);

  async function updatePref(key: NotificationKey, value: boolean) {
    if (!uid || savingKey) return;
    const previous = prefs;
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    setSavingKey(key);
    try {
      await updateDoc(doc(getFirebaseFirestore(), 'users', uid), {
        notificationPreferences: next,
        updatedAt: serverTimestamp(),
      });
    } catch (e: any) {
      setPrefs(previous);
      showAlert(
        'Could not save setting',
        e?.message ?? 'Your notification preference was not saved. Please try again.',
        [{ text: 'OK', style: 'primary' }],
      );
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <ScreenBackground variant="blue">
      <View className="flex-1 p-1">
        <View className="flex-row items-center bg-tics-amber/25 border border-tics-amber/10 rounded-full p-2 gap-2">
          <Pressable
            onPress={() => router.back()}
            style={{ height: 46, width: 46 }}
            className="items-center justify-center bg-tics-amber/35 border border-tics-amber/20 rounded-full">
            <Ionicons name="chevron-back" size={22} color="#f8fafc" />
          </Pressable>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[17px] text-white">Notifications</SafeText>
          <View className="w-10" />
        </View>

        <ScrollView className="mt-6" contentContainerClassName="gap-4 pb-28">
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
                disabled={savingKey !== null}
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
                disabled={savingKey !== null}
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
                disabled={savingKey !== null}
                trackColor={{ false: '#334155', true: '#2563eb' }}
              />
            </View>

            {savingKey ? (
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-4 text-[11px] text-slate-500">
                Saving…
              </SafeText>
            ) : null}
          </Card>
        </ScrollView>
        {alertModal}
      </View>
    </ScreenBackground>
  );
}
