import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';

import PremiumShell from '@/src/screens/premium/PremiumShell';
import { SafeText } from '@/src/components/responsive/SafeText';
import { showAppAlert } from '@/src/components/AlertModal';
import {
  createTicsProCheckout,
  openFlutterwaveCheckout,
  verifyFlutterwavePayment,
  type PaymentRailId,
} from '@/src/services/EcosystemService';
import { useUserDocStore } from '@/src/store/userDocStore';
import { PRO_PLANS, type ProPlanId } from '@/src/utils/proStatus';

const PAYMENT_METHODS: readonly { id: PaymentRailId; label: string; subtitle: string; icon: string }[] = [
  { id: 'flutterwave', label: 'Flutterwave Checkout', subtitle: 'Cards, Mobile Money & bank rails', icon: 'bank-outline' },
  { id: 'card', label: 'Visa / Mastercard', subtitle: 'Secure card checkout via Flutterwave', icon: 'credit-card-outline' },
  { id: 'mobile_money_mtn', label: 'MTN Mobile Money', subtitle: 'East Africa MoMo via Flutterwave', icon: 'cellphone-wireless' },
  { id: 'mobile_money_airtel', label: 'Airtel Money', subtitle: 'Regional mobile wallet via Flutterwave', icon: 'cellphone-check' },
];

export default function PremiumPaymentScreen() {
  const router = useRouter();
  const { plan: rawPlan } = useLocalSearchParams<{ plan?: string }>();
  const plan: ProPlanId =
    rawPlan === 'annual' || rawPlan === 'trial' ? rawPlan : 'monthly';
  const planCfg = PRO_PLANS[plan];

  const userDoc = useUserDocStore((s) => s.doc);
  const defaultRail = ((userDoc as any)?.preferredPaymentRail as PaymentRailId | undefined) || 'flutterwave';
  const [selectedMethod, setSelectedMethod] = useState<PaymentRailId>(defaultRail);
  const [submitting, setSubmitting] = useState(false);
  const [activated, setActivated] = useState(false);

  const handleActivate = async () => {
    setSubmitting(true);
    setActivated(false);
    try {
      const checkout = await createTicsProCheckout({ plan, method: selectedMethod });

      // One-time 14-day free trial activates immediately on server
      if (plan === 'trial' && checkout.active) {
        setSubmitting(false);
        setActivated(true);
        router.replace({
          pathname: '/premium/success' as any,
          params: { plan, expiresAt: checkout.expiresAt || '' },
        });
        return;
      }

      if (!checkout.checkoutUrl || !checkout.paymentId) {
        throw new Error('Could not initialize Flutterwave checkout link.');
      }

      const browserRes = await openFlutterwaveCheckout(checkout.checkoutUrl);
      const verified = await verifyFlutterwavePayment({
        paymentId: checkout.paymentId,
        txRef: browserRes.txRef || checkout.txRef,
        transactionId: browserRes.transactionId,
      });

      if (verified.status === 'completed') {
        setSubmitting(false);
        setActivated(true);
        router.replace({
          pathname: '/premium/success' as any,
          params: { plan, expiresAt: verified.expiresAt || '' },
        });
        return;
      }

      setSubmitting(false);
      if (browserRes.cancelled || verified.status === 'failed') {
        showAppAlert('Payment Not Completed', 'Your Flutterwave checkout was cancelled or declined. No charge was activated.');
      } else {
        showAppAlert(
          'Awaiting Confirmation',
          'Your payment is still processing with Flutterwave. Once confirmed, TICS Pro will activate automatically.',
        );
      }
    } catch (err: any) {
      setSubmitting(false);
      showAppAlert('Checkout Failed', err?.message || 'Could not process TICS Pro payment right now.');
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
