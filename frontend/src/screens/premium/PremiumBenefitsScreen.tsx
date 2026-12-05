import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { showAppAlert } from '@/src/components/AlertModal';
import { useRouter } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';

import PremiumShell from '@/src/screens/premium/PremiumShell';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useUserDocStore } from '@/src/store/userDocStore';
import { useTripStore } from '@/src/store/tripStore';
import { activateTicsPro } from '@/src/services/EcosystemService';
import { getProStatus } from '@/src/utils/proStatus';

export default function PremiumBenefitsScreen() {
  const router = useRouter();
  const userDoc = useUserDocStore((s) => s.doc);
  const trips = useTripStore((s) => s.trips);
  const activeTrip = trips.find((t) => t.status !== 'completed' && t.status !== 'canceled') ?? trips[0] ?? null;
  const pro = getProStatus(userDoc);
  const totalXP = Number((userDoc as any)?.totalXP || 0);
  const feeWaived = pro.isActive || totalXP >= 3000;
  const [activating, setActivating] = useState(false);

  // All ecosystem tools remain directly accessible to every traveler.
  const proFeatures = [
    {
      title: '0% Booking Service Fees (Escrow Wallet)',
      subtitle: feeWaived
        ? 'Active on your account — 5% escrow fee waived on bookings'
        : 'Tap to view receipts, payment rails & escrow protection',
      icon: 'shield-lock-outline',
      badge: feeWaived ? '0% FEE' : 'PRO / LVL 4',
      route: '/account/payment',
    },
    {
      title: 'Priority Disruption Recovery Desk',
      subtitle: '1-tap pickup shift, hotel late-arrival notice & operator help',
      icon: 'lifebuoy',
      badge: 'OPEN',
      route: activeTrip ? `/operator/recovery-trip/${activeTrip.id}` : '/trips',
    },
    {
      title: 'TICS Live Share Links & Group Trips',
      subtitle: 'Share expiring live flight & pickup tracking with family or hotels',
      icon: 'share-variant-outline',
      badge: 'OPEN',
      route: activeTrip ? `/trips/${activeTrip.id}` : '/trips',
    },
    {
      title: 'Travel Passport & Explorer Perks',
      subtitle: 'Country stamps, Explorer XP tiers & unlocked ecosystem benefits',
      icon: 'passport',
      badge: 'OPEN',
      route: '/(tabs)/profile',
    },
    {
      title: 'AI Concierge & Booking Email Sync',
      subtitle: 'Actionable AI travel cards & instant confirmation parsing',
      icon: 'mail-open',
      badge: 'OPEN',
      route: '/(tabs)/assistant',
    },
  ];

  const handleStartTrial = async () => {
    setActivating(true);
    try {
      const res = await activateTicsPro({ plan: 'trial', method: 'in_app' });
      router.replace({
        pathname: '/premium/success' as any,
        params: { plan: 'trial', expiresAt: res.expiresAt },
      });
    } catch (err: any) {
      showAppAlert('TICS Pro', err?.message || 'Could not activate TICS Pro right now.');
    } finally {
      setActivating(false);
    }
  };

  const subtitle = pro.isActive
    ? `${pro.planLabel} active${pro.expiresAt ? ` through ${new Date(pro.expiresAt).toLocaleDateString()} (${pro.daysRemaining}d left)` : ''}. Tap any ecosystem tool below to jump straight in.`
    : pro.isExpired
      ? 'Your previous TICS Pro period has ended. All ecosystem tools remain accessible — renew anytime for 0% escrow booking fees.'
      : 'All TICS ecosystem tools are open to every traveler. Activate TICS Pro anytime for 0% escrow booking fees and member perks.';

  return (
    <PremiumShell
      showBack
      title={pro.isActive ? 'TICS Pro Active' : 'TICS Pro Ecosystem'}
      subtitle={subtitle}
      primaryLabel={
        activating
          ? 'Activating…'
          : pro.isActive
            ? 'Open Travel Passport'
            : pro.isExpired
              ? 'Renew TICS Pro'
              : 'Start 14-Day Free Trial'
      }
      primaryLoading={activating}
      onPrimary={() => {
        if (pro.isActive) {
          router.push('/(tabs)/profile' as any);
        } else if (pro.isExpired) {
          router.push('/premium/choose-plan' as any);
        } else {
          void handleStartTrial();
        }
      }}
    >
      <View className="gap-2.5">
        {proFeatures.map((feat) => (
          <Pressable
            key={feat.title}
            onPress={() => router.push(feat.route as any)}
            className="flex-row items-center gap-3 rounded-4xl border border-tics-amber/15 bg-tics-amber/25 px-4 py-3.5 active:opacity-80"
          >
            <View className="h-10 w-10 items-center justify-center rounded-full border border-tics-amber/25 bg-tics-amber/35">
              <MaterialCommunityIcons name={feat.icon as any} size={18} color="#F8FAFC" />
            </View>
            <View className="flex-1">
              <View className="flex-row items-center gap-2">
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className="flex-1 text-[13px] text-tics-text"
                  numberOfLines={2}
                >
                  {feat.title}
                </SafeText>
                <View className="rounded-full border border-white/15 bg-white/[0.08] px-2 py-0.5">
                  <SafeText
                    style={{ fontFamily: 'ShareTech_400Regular' }}
                    className="text-[9px] text-blue-200"
                  >
                    {feat.badge}
                  </SafeText>
                </View>
              </View>
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="mt-0.5 text-[11px] text-tics-muted"
                numberOfLines={2}
              >
                {feat.subtitle}
              </SafeText>
            </View>
            <Ionicons name="chevron-forward" size={16} color="#93C5FD" />
          </Pressable>
        ))}
      </View>

      {!pro.isActive && (
        <Pressable
          disabled={activating}
          onPress={() => router.push('/premium/choose-plan' as any)}
          className="mt-2 items-center justify-center rounded-full border border-tics-amber/50 bg-white/[0.06] px-5 py-4 active:opacity-80"
        >
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-tics-text">
            Compare Monthly &amp; Annual Plans
          </SafeText>
        </Pressable>
      )}
    </PremiumShell>
  );
}
