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
  openFlutterwaveCheckout,
  refundEscrowPayment,
  releaseEscrowPayment,
  savePreferredPaymentRail,
  verifyFlutterwavePayment,
  type EscrowPaymentRecord,
  type PaymentRailId,
} from '@/src/services/EcosystemService';
import { isProActive } from '@/src/utils/proStatus';

const PAYMENT_RAILS: readonly { id: PaymentRailId; label: string; subtitle: string; icon: string }[] = [
  { id: 'flutterwave', label: 'Flutterwave Checkout (All Rails)', subtitle: 'Cards, Mobile Money & bank transfer', icon: 'bank-outline' },
  { id: 'card', label: 'Visa / Mastercard', subtitle: 'International cards via Flutterwave', icon: 'credit-card-outline' },
  { id: 'mobile_money_mtn', label: 'MTN Mobile Money', subtitle: 'East Africa MoMo · Escrow protected', icon: 'cellphone-wireless' },
  { id: 'mobile_money_airtel', label: 'Airtel Money', subtitle: 'Fast regional mobile wallet', icon: 'cellphone-check' },
];

export default function PaymentMethodsScreen() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.token);
  const userDoc = useUserDocStore((s) => s.doc);
  const savedRail = ((userDoc as any)?.preferredPaymentRail as PaymentRailId | undefined) || 'flutterwave';
  const [selectedRail, setSelectedRail] = useState<PaymentRailId>(savedRail);
  const [payments, setPayments] = useState<EscrowPaymentRecord[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const isPro = isProActive(userDoc);
  const totalXP = Number((userDoc as any)?.totalXP || 0);
  const feeWaived = isPro || totalXP >= 3000;

  useEffect(() => {
    if (savedRail) setSelectedRail(savedRail);
  }, [savedRail]);

  useEffect(() => {
    if (!uid) return;
    return listenToMyPayments(uid, setPayments);
  }, [uid]);

  const handleSelectRail = async (railId: PaymentRailId) => {
    setSelectedRail(railId);
    if (!uid) return;
    try {
      await savePreferredPaymentRail(uid, railId);
    } catch {
      // Keep local selection even if offline
    }
  };

  const handleRelease = async (paymentId: string) => {
    setBusyId(paymentId);
    try {
      const res = await releaseEscrowPayment(paymentId);
      const payoutMsg =
        res.payoutStatus === 'initiated'
          ? 'Funds have been released and operator payout has been initiated via Flutterwave.'
          : 'Escrow released. The operator has been notified to complete payout transfer.';
      showAppAlert('Escrow Released', payoutMsg);
    } catch (e: any) {
      showAppAlert('Escrow', e?.message || 'Could not release escrow payment.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRefund = async (paymentId: string) => {
    setBusyId(paymentId);
    try {
      await refundEscrowPayment({ paymentId, reason: 'Requested by traveler' });
      showAppAlert('Refund Initiated', 'Your escrow refund has been submitted to Flutterwave.');
    } catch (e: any) {
      showAppAlert('Refund Failed', e?.message || 'Could not refund escrow payment.');
    } finally {
      setBusyId(null);
    }
  };

  const handleResumeOrVerify = async (p: EscrowPaymentRecord) => {
    setBusyId(p.id);
    try {
      let txId: string | undefined;
      if (p.checkoutUrl) {
        const browserRes = await openFlutterwaveCheckout(p.checkoutUrl);
        txId = browserRes.transactionId;
      }
      const verified = await verifyFlutterwavePayment({
        paymentId: p.id,
        txRef: p.txRef,
        transactionId: txId,
      });
      if (verified.status === 'escrow_held' || verified.status === 'completed') {
        showAppAlert('Payment Verified', `Receipt ${verified.receiptNumber || p.receiptNumber} confirmed.`);
      } else if (verified.status === 'failed') {
        showAppAlert('Payment Failed', 'This transaction was declined or cancelled by Flutterwave.');
      } else {
        showAppAlert('Pending Confirmation', 'Payment is still awaiting confirmation from Flutterwave.');
      }
    } catch (e: any) {
      showAppAlert('Verification', e?.message || 'Could not verify payment status.');
    } finally {
      setBusyId(null);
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
                  onPress={() => void handleSelectRail(rail.id)}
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
                {p.status === 'pending_payment' && (
                  <Pressable
                    disabled={busyId === p.id}
                    onPress={() => void handleResumeOrVerify(p)}
                    className="mt-3 items-center justify-center rounded-full border border-tics-amber/30 bg-tics-amber/40 py-4 active:opacity-80"
                  >
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-tics-text">
                      {busyId === p.id ? 'Checking Flutterwave…' : 'Complete / Verify Payment'}
                    </SafeText>
                  </Pressable>
                )}
                {p.status === 'escrow_held' && (
                  <View className="mt-3 gap-2">
                    <Pressable
                      disabled={busyId === p.id}
                      onPress={() => void handleRelease(p.id)}
                      className="items-center justify-center rounded-full border border-tics-amber/20 bg-tics-amber/35 py-4 active:opacity-80"
                    >
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-tics-text">
                        {busyId === p.id ? 'Processing…' : 'Confirm Delivery & Release Escrow'}
                      </SafeText>
                    </Pressable>
                    <Pressable
                      disabled={busyId === p.id}
                      onPress={() => void handleRefund(p.id)}
                      className="items-center justify-center rounded-full border border-red-400/30 bg-red-500/15 py-3 active:opacity-80"
                    >
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-red-200">
                        Cancel Booking & Request Refund
                      </SafeText>
                    </Pressable>
                  </View>
                )}
              </View>
            ))
          )}
        </ScrollView>
      </View>
    </ScreenBackground>
  );
}
