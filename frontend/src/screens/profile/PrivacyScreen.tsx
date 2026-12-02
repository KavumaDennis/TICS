import { Ionicons } from '@expo/vector-icons';
import { Pressable, ScrollView, Switch, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useState } from 'react';

import Card from '@/src/components/Card';
import { SafeText } from '@/src/components/responsive/SafeText';
import { toast } from '@/src/components/ui/ToastProvider';
import { haptics } from '@/src/motion/haptics';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useLocationSharingStore } from '@/src/store/locationSharingStore';
import { requestLocationPermission } from '@/src/services/LocationService';
import { revokeLocationSharing } from '@/src/services/LiveLocationService';

export default function PrivacyScreen() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.token);
  const sharingEnabled = useLocationSharingStore(
    (s) => !!uid && s.enabled && s.ownerUid === uid,
  );
  const setSharingEnabled = useLocationSharingStore((s) => s.setEnabled);
  const [busy, setBusy] = useState(false);

  async function handleToggle(next: boolean) {
    if (busy) return;
    haptics.selection();

    if (next) {
      if (!uid) return;
      setBusy(true);
      try {
        const granted = await requestLocationPermission();
        if (granted) {
          await setSharingEnabled(uid, true);
          toast.success('Live location sharing enabled');
        } else {
          toast.warning('Location permission is required to share live position.');
        }
      } catch {
        toast.error('Could not enable live location sharing.');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (uid) {
      setBusy(true);
      try {
        await setSharingEnabled(uid, false);
        await revokeLocationSharing(uid);
        toast.info('Live location off — shared position removed.');
      } catch {
        await setSharingEnabled(uid, true);
        toast.error('Could not revoke live location. Restored.');
      } finally {
        setBusy(false);
      }
    }
  }

  return (
    <View className="flex-1 p-1">
      <View className="p-2 flex-row items-center gap-2.5 bg-tics-amber/25 border border-tics-amber/15 rounded-full mt-2">
        <Pressable
          onPress={() => router.back()}
          style={{ height: 44, width: 44 }}
          className="items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/25 active:opacity-80">
          <Ionicons name="chevron-back" size={22} color="#f8fafc" />
        </Pressable>
        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[17px] text-white">Privacy & data</SafeText>
        <View className="w-10" />
      </View>

      <ScrollView className="mt-3" contentContainerClassName="pb-28">
        <Card accent="blue" className="px-2 py-3">
          <View className="flex-row items-center justify-between">
            <View className="flex-1 pr-3">
              <View className="flex-row items-center gap-2">
                <Ionicons name="location" size={16} color="#3B82F6" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">Share live location</SafeText>
              </View>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-[12px] leading-5 text-slate-400">
                Shares your position with your operator only while TICS is open in the foreground. Tracking stops when you leave the app or turn this off. Turning this off also stops any ride you authorized to share and deletes the stored coordinates.
              </SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className={`mt-2 text-[11px] ${sharingEnabled ? 'text-[#22C55E]' : 'text-slate-500'}`}>
                {sharingEnabled ? '● Sharing while the app is open' : '○ Location sharing is off'}
              </SafeText>
            </View>
            <Switch
              value={sharingEnabled}
              onValueChange={handleToggle}
              disabled={busy}
              trackColor={{ false: '#334155', true: 'rgba(34,197,94,0.45)' }}
              thumbColor={sharingEnabled ? '#22C55E' : '#94A3B8'}
              accessibilityLabel="Share live location"
            />
          </View>
        </Card>

        <Card className="px-2 py-3">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">What TICS stores</SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-3 text-[13px] leading-5 text-slate-400">
            • Account email and optional display name{'\n'}• Trip itineraries you create{'\n'}• Alerts & recommendations tied to those trips{'\n'}• Device push tokens when you enable notifications{'\n'}• Live position and last-seen time when location sharing is on
          </SafeText>
        </Card>

        <Card className="px-2 py-3">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">Who can see your location</SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-3 text-[13px] leading-5 text-slate-400">
            Only the operator you have selected can read your live position. It is never public, and it is not shared with other travellers. Turning sharing off deletes the stored coordinates.
          </SafeText>
        </Card>

        <Card className="px-2 py-3">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">Your controls</SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-3 text-[13px] leading-5 text-slate-400">
            Edit your profile anytime under Personal information. You can revoke sessions by signing out on this device. Signing out also clears your live presence and shared position.
          </SafeText>
        </Card>
      </ScrollView>
    </View>
  );
}
