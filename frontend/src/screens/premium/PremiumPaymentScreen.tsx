import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';

import PremiumShell from '@/src/screens/premium/PremiumShell';
import { SafeText } from '@/src/components/responsive/SafeText';
import { showAppAlert } from '@/src/components/AlertModal';
import { activateTicsPro } from '@/src/services/EcosystemService';
import { PRO_PLANS, type ProPlanId } from '@/src/utils/proStatus';

const PAYMENT_METHODS = [
  { id: 'stripe_card', label: 'Visa / Mastercard', subtitle: 'Instant activation', icon: 'credit-card-outline' },
  { id: 'mobile_money_mtn', label: 'MTN Mobile Money', subtitle: 'East Africa MoMo rail', icon: 'cellphone-wireless' },
  { id: 'mobile_money_airtel', label: 'Airtel Money', subtitle: 'Fast regional mobile wallet', icon: 'cellphone-check' },
  { id: 'flutterwave', label: 'Flutterwave Checkout', subtitle: 'Cards & local bank rails', icon: 'bank-outline' },
] as const;

export default function PremiumPaymentScreen() {
  const router = useRouter();
  const { plan: rawPlan } = useLocalSearchParams<{ plan?: string }>();
  const plan: ProPlanId =
    rawPlan === 'annual' || rawPlan === 'trial' ? rawPlan : 'monthly';
  const planCfg = PRO_PLANS[plan];

  const [selectedMethod, setSelectedMethod] = useState<string>('stripe_card');
  const [submitting, setSubmitting] = useState(false);
  const [activated, setActivated] = useState(false);

  const handleActivate = async () => {
    setSubmitting(true);
    setActivated(false);
    try {
      const res = await activateTicsPro({ plan, method: selectedMethod });
      setSubmitting(false);
      setActivated(true);
      await new Promise((r) => setTimeout(r, 750));
      router.replace({
        pathname: '/premium/success' as any,
        params: { plan, expiresAt: res.expiresAt },
      });
    } catch (err: any) {
      setSubmitting(false);
      showAppAlert('Activation Failed', err?.message || 'Could not activate TICS Pro right now.');
    }
  };

  return (
    <PremiumShell
      showBack
      title="Confirm TICS Pro"
      subtitle="Select your preferred payment rail to activate 0% escrow booking fees on your account."
      primaryLabel={`Activate ${planCfg.name} · ${planCfg.priceLabel}`}
      primaryLoading={submitting}
      primaryConfirmed={activated}
      primaryConfirmedLabel="Pro Activated!"
      primaryEffect="celebrate"
      onPrimary={() => void handleActivate()}
    >
      {/* Selected Plan Summary */}
      <View className="rounded-3xl border border-tics-amber/20 bg-tics-amber/25 px-4 py-4">
        <View className="flex-row items-center justify-between">
          <View>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="text-[11px] uppercase tracking-wider text-tics-muted"
            >
              Selected Plan
            </SafeText>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="mt-1 text-[16px] text-tics-text"
            >
              TICS Pro · {planCfg.name}
            </SafeText>
          </View>
          <View className="items-end">
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="text-[18px] text-white"
            >
              {planCfg.priceLabel}
            </SafeText>
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="text-[10px] text-tics-muted"
            >
              {planCfg.cadenceLabel}
            </SafeText>
          </View>
        </View>
      </View>

      {/* Payment Rail Selector */}
      <SafeText
        style={{ fontFamily: 'ShareTech_400Regular' }}
        className="mt-1 px-1 text-[11px] uppercase tracking-wider text-tics-muted"
      >
        Payment Method
      </SafeText>
      <View className="gap-2.5">
        {PAYMENT_METHODS.map((rail) => {
          const active = selectedMethod === rail.id;
          return (
            <Pressable
              key={rail.id}
              onPress={() => setSelectedMethod(rail.id)}
              style={{
                borderColor: active ? 'rgba(96,165,250,0.65)' : 'rgba(255,255,255,0.10)',
                backgroundColor: active ? 'rgba(30,86,205,0.28)' : 'rgba(255,255,255,0.05)',
              }}
              className="flex-row items-center gap-3 rounded-3xl border px-4 py-3.5 active:opacity-85"
            >
              <View className="h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/[0.08]">
                <MaterialCommunityIcons name={rail.icon as any} size={18} color="#F8FAFC" />
              </View>
              <View className="flex-1">
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className="text-[13px] text-tics-text"
                >
                  {rail.label}
                </SafeText>
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className="mt-0.5 text-[11px] text-tics-muted"
                >
                  {rail.subtitle}
                </SafeText>
              </View>
              <Ionicons
                name={active ? 'checkmark-circle' : 'ellipse-outline'}
                size={20}
                color={active ? '#22C55E' : '#64748B'}
              />
            </Pressable>
          );
        })}
      </View>
    </PremiumShell>
  );
}
