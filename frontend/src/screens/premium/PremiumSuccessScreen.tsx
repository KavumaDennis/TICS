import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, View } from 'react-native';

import PremiumShell from '@/src/screens/premium/PremiumShell';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useUserDocStore } from '@/src/store/userDocStore';
import { getProStatus, PRO_PLANS, type ProPlanId } from '@/src/utils/proStatus';

export default function PremiumSuccessScreen() {
  const router = useRouter();
  const { plan: rawPlan, expiresAt: rawExpiresAt } = useLocalSearchParams<{
    plan?: string;
    expiresAt?: string;
  }>();
  const userDoc = useUserDocStore((s) => s.doc);
  const pro = getProStatus(userDoc);

  const planId: ProPlanId | null =
    rawPlan === 'trial' || rawPlan === 'monthly' || rawPlan === 'annual'
      ? rawPlan
      : pro.plan;
  const planName = planId ? PRO_PLANS[planId].name : pro.planLabel;
  const expiresAtIso = rawExpiresAt || pro.expiresAt;
  const expiresLabel = expiresAtIso ? new Date(expiresAtIso).toLocaleDateString() : null;

  return (
    <PremiumShell
      title="TICS Pro Active"
      subtitle={`Your ${planName} membership is now active on your account.`}
      primaryLabel="Go to Dashboard"
      onPrimary={() => router.replace('/home')}
    >
      <View className="items-center rounded-3xl border border-emerald-400/25 bg-emerald-500/10 px-5 py-6">
        <Ionicons name="checkmark-circle" size={56} color="#22C55E" />
        <SafeText
          style={{ fontFamily: 'ShareTech_400Regular' }}
          className="mt-3 text-center text-[15px] text-tics-text"
        >
          0% Escrow Booking Fees Unlocked
        </SafeText>
        {expiresLabel ? (
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="mt-1 text-center text-[12px] text-tics-muted"
          >
            Active through {expiresLabel}
          </SafeText>
        ) : null}
      </View>

      <Pressable
        onPress={() => router.replace('/premium/benefits' as any)}
        className="items-center justify-center rounded-full border border-white/15 bg-white/[0.06] px-5 py-4 active:opacity-80"
      >
        <SafeText
          style={{ fontFamily: 'ShareTech_400Regular' }}
          className="text-[13px] text-tics-text"
        >
          Explore Pro Hub
        </SafeText>
      </Pressable>
    </PremiumShell>
  );
}
