/**
 * PaymentMethodsScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Phase 3 TICS Escrow Wallet, Payment Rails & Receipts.
 * Styled 100% with TICS signature bluish-white cards, pill header, and buttons.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { showAppAlert } from '@/src/components/AlertModal';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

import ScreenBackground from '@/src/components/ScreenBackground';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import {
  listenToMyPayments,
  releaseEscrowPayment,
  type EscrowPaymentRecord,
} from '@/src/services/EcosystemService';
import { isProActive } from '@/src/utils/proStatus';

const PAYMENT_RAILS = [
  { id: 'stripe_card', label: 'Visa / Mastercard (Stripe)', subtitle: 'International cards · Instant escrow', icon: 'credit-card-outline' },
  { id: 'mobile_money_mtn', label: 'MTN Mobile Money', subtitle: 'East Africa MoMo · Escrow protected', icon: 'cellphone-wireless' },
  { id: 'mobile_money_airtel', label: 'Airtel Money', subtitle: 'Fast regional mobile wallet', icon: 'cellphone-check' },
  { id: 'flutterwave', label: 'Flutterwave Checkout', subtitle: 'Cards, bank transfer & local rails', icon: 'bank-outline' },
] as const;

export default function PaymentMethodsScreen() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.token);
  const userDoc = useUserDocStore((s) => s.doc);
  const [selectedRail, setSelectedRail] = useState<string>('stripe_card');
  const [payments, setPayments] = useState<EscrowPaymentRecord[]>([]);
  const [releasingId, setReleasingId] = useState<string | null>(null);

  const isPro = isProActive(userDoc);
  const totalXP = Number((userDoc as any)?.totalXP || 0);
  const feeWaived = isPro || totalXP >= 3000;

  useEffect(() => {
    if (!uid) return;
    return listenToMyPayments(uid, setPayments);
  }, [uid]);

  const handleRelease = async (paymentId: string) => {
    setReleasingId(paymentId);
    try {
      await releaseEscrowPayment(paymentId);
      showAppAlert('Escrow Released', 'Funds have been released to your verified operator.');
    } catch (e: any) {
      showAppAlert('Escrow', e?.message || 'Could not release escrow payment.');
    } finally {
      setReleasingId(null);
    }
  };

  return (
    <ScreenBackground variant="blue">
      <View className="flex-1 p-1">
        {/* Signature TICS Pill Header */}
        <View className="flex-row items-center gap-3 rounded-full border border-tics-amber/15 bg-tics-amber/25 p-2">
          <Pressable
            onPress={() => router.back()}
            style={{ width: 46, height: 46 }}
            className="items-center justify-center rounded-full border border-tics-amber/20 bg-tics-amber/35 active:opacity-80"
          >
            <Ionicons name="chevron-back" size={22} color="#F8FAFC" />
          </Pressable>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[17px] text-tics-text">
            Payments & Escrow Wallet
          </SafeText>
        </View>

        <ScrollView className="mt-3 px-1" contentContainerStyle={{ gap: 14, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
          {/* Escrow Protection Card */}
          <View className="rounded-4xl border border-tics-amber/15 bg-tics-amber/25 p-5">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-2">
                <MaterialCommunityIcons name="shield-lock-outline" size={20} color="#93C5FD" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[15px] text-tics-text">
                  TICS Escrow Protection
                </SafeText>
              </View>
              <View className="rounded-full border border-tics-amber/30 bg-tics-amber/35 px-3 py-1">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-tics-text">
                  {feeWaived ? '0% FEE ACTIVE' : '5% ESCROW FEE'}
                </SafeText>
              </View>
            </View>
            <Text style={{ fontFamily: 'ShareTech_400Regular', lineHeight: 19 }} className="mt-2.5 text-[12px] text-tics-muted">
              Operator quotes paid in-app are held safely in escrow and released only after verified completion.
              {feeWaived
                ? ' Your Explorer Level / TICS Pro waives all service fees.'
                : ' Reach Explorer Level 4 or TICS Pro for 0% booking fees.'}
            </Text>
          </View>

          {/* Supported Payment Rails */}
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="ml-2 text-[11px] uppercase text-blue-300">
            Preferred Checkout Rail
          </SafeText>
          <View className="gap-2.5">
            {PAYMENT_RAILS.map((rail) => {
              const active = selectedRail === rail.id;
              return (
                <Pressable
                  key={rail.id}
                  onPress={() => setSelectedRail(rail.id)}
                  className={`flex-row items-center gap-3 rounded-full border px-4 py-3.5 active:opacity-80 ${
                    active
                      ? 'border-tics-amber/35 bg-tics-amber/65'
                      : 'border-tics-amber/20 bg-tics-amber/20'
                  }`}
                >
                  <View className="h-10 w-10 items-center justify-center rounded-full bg-white/[0.08]">
                    <MaterialCommunityIcons
                      name={rail.icon as any}
                      size={20}
                      color="#F8FAFC"
                    />
                  </View>
                  <View className="flex-1">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[13px] text-tics-text">
                      {rail.label}
                    </SafeText>
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-tics-muted">
                      {rail.subtitle}
                    </SafeText>
                  </View>
                  <Ionicons
                    name={active ? 'checkmark-circle' : 'ellipse-outline'}
                    size={20}
                    color={active ? '#F8FAFC' : 'rgba(226,232,240,0.4)'}
                  />
                </Pressable>
              );
            })}
          </View>

          {/* Escrow Receipts & History */}
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="ml-2 mt-1 text-[11px] uppercase text-blue-300">
            Receipts & Escrow Transactions ({payments.length})
          </SafeText>
          {payments.length === 0 ? (
            <View className="rounded-4xl border border-tics-amber/15 bg-tics-amber/25 p-5">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-center text-[12px] text-tics-muted">
                No escrow payments yet. When you confirm an operator quote, your verified receipt and escrow status appear here.
              </SafeText>
            </View>
          ) : (
            payments.map((p) => (
              <View key={p.id} className="rounded-4xl border border-tics-amber/15 bg-tics-amber/25 p-5">
                <View className="flex-row items-center justify-between">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[15px] text-tics-text">
                    {p.currency} {p.totalCharged.toFixed(2)}
                  </SafeText>
                  <View className="rounded-full border border-tics-amber/30 bg-tics-amber/35 px-3 py-1">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[10px] text-tics-text">
                      {p.status.replace('_', ' ').toUpperCase()}
                    </SafeText>
                  </View>
                </View>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1.5 text-[11px] text-tics-muted">
                  Receipt: {p.receiptNumber} · Rail: {p.method}
                  {p.feeWaived ? ' · Fee Waived' : ` · Fee: ${p.currency} ${p.serviceFee.toFixed(2)}`}
                </SafeText>
                {p.status === 'escrow_held' && (
                  <Pressable
                    disabled={releasingId === p.id}
                    onPress={() => handleRelease(p.id)}
                    className="mt-3 items-center justify-center rounded-full border border-tics-amber/20 bg-tics-amber/35 py-6 active:opacity-80"
                  >
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-tics-text">
                      {releasingId === p.id ? 'Releasing…' : 'Confirm Delivery & Release Escrow'}
                    </SafeText>
                  </Pressable>
                )}
              </View>
            ))
          )}
        </ScrollView>
      </View>
    </ScreenBackground>
  );
}
