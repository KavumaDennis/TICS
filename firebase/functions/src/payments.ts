/**
 * payments.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Production Flutterwave v3 payment, escrow, refund, payout, and TICS Pro
 * subscription backend. Zero simulated or mock payment paths:
 *   - All amounts & currencies are derived server-side from authoritative records.
 *   - Every payment requires real Flutterwave v3 checkout + server-side
 *     verification via `/v3/transactions/{id}/verify` or signed webhook.
 *   - All state transitions use atomic Firestore transactions to prevent
 *     double-charges, double-releases, double-refunds, and trial abuse.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as admin from 'firebase-admin';
import * as crypto from 'crypto';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { FLW_SECRET_KEY, FLW_WEBHOOK_SECRET_HASH } from './secrets';

const FLW_API_BASE = 'https://api.flutterwave.com/v3';
const FLW_TIMEOUT_MS = 15_000;
const CHECKOUT_TTL_MS = 25 * 60 * 1000; // 25 minutes

export type CanonicalPaymentMethod =
  | 'card'
  | 'mobile_money_mtn'
  | 'mobile_money_airtel'
  | 'flutterwave';

const ALLOWED_METHODS = new Set<string>([
  'card',
  'stripe_card', // legacy alias normalized to 'card'
  'mobile_money_mtn',
  'mobile_money_airtel',
  'flutterwave',
]);

export type ProPlanId = 'trial' | 'monthly' | 'annual';

const PRO_PLANS: Record<ProPlanId, { priceUsd: number; days: number; label: string }> = {
  trial: { priceUsd: 0, days: 14, label: 'TICS Pro 14-Day Free Trial' },
  monthly: { priceUsd: 9.99, days: 30, label: 'TICS Pro Monthly' },
  annual: { priceUsd: 99.99, days: 365, label: 'TICS Pro Annual' },
};

function requireAuth(request: { auth?: { uid: string; token?: Record<string, any> } }): string {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  return request.auth.uid;
}

async function isAdminCaller(uid: string, token?: Record<string, any>): Promise<boolean> {
  if (token?.role === 'admin') return true;
  const snap = await admin.firestore().collection('users').doc(uid).get();
  return snap.data()?.role === 'admin';
}

function normalizeMethod(raw?: string): CanonicalPaymentMethod {
  const value = String(raw || 'flutterwave').trim().toLowerCase();
  if (!ALLOWED_METHODS.has(value)) {
    throw new HttpsError('invalid-argument', `Unsupported payment method: ${raw}`);
  }
  if (value === 'stripe_card') return 'card';
  return value as CanonicalPaymentMethod;
}

function normalizeCurrency(raw?: string): string {
  const code = String(raw || 'USD').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  return code.length === 3 ? code : 'USD';
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function requireFlutterwaveSecret(): string {
  const key = FLW_SECRET_KEY.value()?.trim();
  if (!key) {
    throw new HttpsError(
      'failed-precondition',
      'Flutterwave payment gateway is not configured on this server. Set the FLW_SECRET_KEY secret to process payments.',
    );
  }
  return key;
}

function getCallbackUrl(): string {
  const explicit = process.env.FLW_REDIRECT_URL?.trim();
  if (explicit) return explicit;
  const projectId =
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    admin.app().options.projectId ||
    'tics-travel';
  return `https://us-central1-${projectId}.cloudfunctions.net/flutterwaveCallback`;
}

function resolvePaymentOptions(method: CanonicalPaymentMethod, currency: string): string {
  if (method === 'card') return 'card';
  if (method === 'mobile_money_mtn' || method === 'mobile_money_airtel') {
    switch (currency) {
      case 'UGX':
        return 'mobilemoneyuganda';
      case 'KES':
        return 'mpesa';
      case 'RWF':
        return 'mobilemoneyrwanda';
      case 'GHS':
        return 'mobilemoneyghana';
      case 'ZMW':
        return 'mobilemoneyzambia';
      case 'TZS':
        return 'mobilemoneytanzania';
      default:
        return 'card,mobilemoneyuganda,mpesa,mobilemoneyrwanda,mobilemoneytanzania';
    }
  }
  return 'card,mobilemoneyuganda,mpesa,mobilemoneyrwanda,mobilemoneytanzania,banktransfer';
}

interface FlwResponse<T = any> {
  status: string;
  message?: string;
  data?: T;
}

async function flwRequest<T = any>(
  secretKey: string,
  path: string,
  init: { method?: 'GET' | 'POST'; body?: Record<string, any> } = {},
): Promise<FlwResponse<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FLW_TIMEOUT_MS);
  try {
    const response = await fetch(`${FLW_API_BASE}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });

    const json = (await response.json().catch(() => null)) as FlwResponse<T> | null;
    if (!response.ok || !json) {
      throw new HttpsError(
        'unavailable',
        json?.message || `Payment gateway error (HTTP ${response.status}).`,
      );
    }
    return json;
  } catch (err: any) {
    if (err instanceof HttpsError) throw err;
    if (err?.name === 'AbortError') {
      throw new HttpsError('deadline-exceeded', 'Payment gateway timed out. Please try again.');
    }
    throw new HttpsError('unavailable', err?.message || 'Unable to reach payment gateway.');
  } finally {
    clearTimeout(timer);
  }
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Shared atomic settlement helper called by BOTH `verifyFlutterwavePayment`
 * and `flutterwaveWebhook` after live Flutterwave `/verify` confirmation.
 */
async function finalizeVerifiedPayment(
  paymentId: string,
  flwTx: {
    id: number | string;
    tx_ref: string;
    flw_ref?: string;
    status: string;
    amount: number;
    currency: string;
    payment_type?: string;
  },
): Promise<{
  paymentId: string;
  status: string;
  type: string;
  receiptNumber: string;
  expiresAt?: string;
}> {
  const db = admin.firestore();
  const payRef = db.collection('payments').doc(paymentId);

  return db.runTransaction(async (tx) => {
    const paySnap = await tx.get(payRef);
    if (!paySnap.exists) {
      throw new HttpsError('not-found', 'Payment record not found.');
    }
    const pay = paySnap.data()!;
    const payType = String(pay.type || 'escrow');
    const receiptNumber = String(pay.receiptNumber || paymentId);

    // Already finalized — idempotent return
    if (pay.status === 'escrow_held' || pay.status === 'released' || pay.status === 'completed') {
      return {
        paymentId,
        status: pay.status,
        type: payType,
        receiptNumber,
        expiresAt: pay.proExpiresAt || undefined,
      };
    }

    // Validate gateway transaction matches our authoritative record
    if (String(flwTx.tx_ref) !== String(pay.txRef)) {
      throw new HttpsError('failed-precondition', 'Transaction reference mismatch.');
    }
    const expectedCurrency = normalizeCurrency(pay.currency);
    const actualCurrency = normalizeCurrency(flwTx.currency);
    if (actualCurrency !== expectedCurrency) {
      throw new HttpsError(
        'failed-precondition',
        `Currency mismatch: expected ${expectedCurrency}, received ${actualCurrency}.`,
      );
    }
    const expectedTotal = Number(pay.totalCharged || pay.amount || 0);
    const actualAmount = Number(flwTx.amount || 0);
    if (!Number.isFinite(actualAmount) || actualAmount < expectedTotal - 0.01) {
      throw new HttpsError(
        'failed-precondition',
        `Insufficient payment amount: expected ${expectedTotal} ${expectedCurrency}, received ${actualAmount} ${actualCurrency}.`,
      );
    }

    const flwStatus = String(flwTx.status || '').toLowerCase();
    if (flwStatus === 'failed' || flwStatus === 'cancelled') {
      tx.update(payRef, {
        status: 'failed',
        flwTransactionId: String(flwTx.id),
        flwStatus,
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (payType === 'escrow' && pay.travelRequestId) {
        tx.update(db.collection('travelRequests').doc(pay.travelRequestId), {
          paymentStatus: 'failed',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      return { paymentId, status: 'failed', type: payType, receiptNumber };
    }

    if (flwStatus !== 'successful') {
      return { paymentId, status: String(pay.status || 'pending_payment'), type: payType, receiptNumber };
    }

    // ── Payment verified as successful ────────────────────────────────────
    if (payType === 'tics_pro') {
      const planId = (pay.plan as ProPlanId) || 'monthly';
      const planCfg = PRO_PLANS[planId] || PRO_PLANS.monthly;
      const userRef = db.collection('users').doc(pay.travelerId);
      const userSnap = await tx.get(userRef);
      const userData = userSnap.exists ? userSnap.data()! : {};
      const existingExpMs = userData.premium?.expiresAt ? Date.parse(String(userData.premium.expiresAt)) : NaN;
      const baseMs = Number.isFinite(existingExpMs) && existingExpMs > Date.now() ? existingExpMs : Date.now();
      const expiresAt = new Date(baseMs + planCfg.days * 24 * 3600_000).toISOString();
      const activatedAt = new Date().toISOString();

      tx.update(payRef, {
        status: 'completed',
        flwTransactionId: String(flwTx.id),
        flwRef: flwTx.flw_ref || null,
        flwPaymentType: flwTx.payment_type || null,
        chargedAmount: actualAmount,
        proExpiresAt: expiresAt,
        verifiedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      tx.set(
        userRef,
        {
          premium: {
            active: true,
            plan: planId,
            method: pay.method || 'flutterwave',
            paymentId,
            receiptNumber,
            flwTransactionId: String(flwTx.id),
            activatedAt,
            expiresAt,
          },
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      tx.set(db.collection('notifications').doc(), {
        userId: pay.travelerId,
        type: 'tics_pro_activated',
        title: 'TICS Pro Activated',
        message: `Your ${planCfg.label} subscription is now active until ${expiresAt.slice(0, 10)}.`,
        read: false,
        createdAt: FieldValue.serverTimestamp(),
      });

      return { paymentId, status: 'completed', type: payType, receiptNumber, expiresAt };
    }

    // Escrow booking payment
    tx.update(payRef, {
      status: 'escrow_held',
      flwTransactionId: String(flwTx.id),
      flwRef: flwTx.flw_ref || null,
      flwPaymentType: flwTx.payment_type || null,
      chargedAmount: actualAmount,
      verifiedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (pay.travelRequestId) {
      tx.update(db.collection('travelRequests').doc(pay.travelRequestId), {
        paymentId,
        paymentStatus: 'escrow_held',
        receiptNumber,
        paidAmount: actualAmount,
        paidCurrency: expectedCurrency,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    tx.set(db.collection('notifications').doc(), {
      userId: pay.travelerId,
      type: 'escrow_payment_confirmed',
      title: 'Escrow Payment Confirmed',
      message: `Receipt ${receiptNumber}: ${expectedCurrency} ${actualAmount.toLocaleString()} is now safely held in TICS Escrow.`,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });

    if (pay.operatorId) {
      tx.set(db.collection('notifications').doc(), {
        userId: pay.operatorId,
        type: 'escrow_payment_received',
        title: 'Booking Escrow Funded',
        message: `Traveler funded ${expectedCurrency} ${Number(pay.amount).toLocaleString()} into TICS Escrow (${receiptNumber}).`,
        read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    return { paymentId, status: 'escrow_held', type: payType, receiptNumber };
  });
}

/* ============================================================================
 * 1. CREATE ESCROW PAYMENT (Flutterwave Hosted Checkout)
 * ========================================================================== */

export const createEscrowPayment = onCall(
  { region: 'us-central1', secrets: [FLW_SECRET_KEY] },
  async (request) => {
    const uid = requireAuth(request);
    const secretKey = requireFlutterwaveSecret();

    const { travelRequestId, method = 'flutterwave', phoneNumber } = (request.data || {}) as {
      travelRequestId?: string;
      method?: string;
      phoneNumber?: string;
    };

    if (!travelRequestId || typeof travelRequestId !== 'string') {
      throw new HttpsError('invalid-argument', 'travelRequestId is required.');
    }
    const normalizedMethod = normalizeMethod(method);
    const db = admin.firestore();
    const reqRef = db.collection('travelRequests').doc(travelRequestId);
    const userRef = db.collection('users').doc(uid);

    // Atomic reservation & idempotency check
    const reserved = await db.runTransaction(async (tx) => {
      const [reqSnap, userSnap] = await Promise.all([tx.get(reqRef), tx.get(userRef)]);
      if (!reqSnap.exists) {
        throw new HttpsError('not-found', 'Travel request not found.');
      }
      const reqData = reqSnap.data()!;
      if (reqData.travelerId !== uid) {
        throw new HttpsError('permission-denied', 'Not authorized to pay for this booking.');
      }
      if (reqData.status !== 'confirmed') {
        throw new HttpsError(
          'failed-precondition',
          'Booking must be confirmed before initiating escrow payment.',
        );
      }
      if (reqData.paymentStatus === 'escrow_held' || reqData.paymentStatus === 'released') {
        throw new HttpsError('already-exists', 'This booking already has an active or completed escrow payment.');
      }

      // Reuse an existing non-expired pending checkout if method matches
      if (reqData.paymentStatus === 'pending_payment' && reqData.paymentId) {
        const existingPaySnap = await tx.get(db.collection('payments').doc(reqData.paymentId));
        if (existingPaySnap.exists) {
          const existing = existingPaySnap.data()!;
          const expiresMs = existing.checkoutExpiresAt ? Date.parse(String(existing.checkoutExpiresAt)) : 0;
          if (
            existing.status === 'pending_payment' &&
            existing.checkoutUrl &&
            existing.method === normalizedMethod &&
            expiresMs > Date.now()
          ) {
            return { reused: true as const, existing };
          }
        }
      }

      // Authoritative server-side quote price & currency (NEVER trust client amounts)
      const quotedPrice = Number(reqData.operatorResponse?.proposedPrice);
      if (!Number.isFinite(quotedPrice) || quotedPrice <= 0 || quotedPrice > 1_000_000) {
        throw new HttpsError(
          'failed-precondition',
          'This booking does not have a valid operator quoted price yet.',
        );
      }
      const authoritativeCurrency = normalizeCurrency(
        reqData.operatorResponse?.currency || reqData.currency || 'USD',
      );

      const userData = userSnap.exists ? userSnap.data()! : {};
      const premiumExpiresMs = userData.premium?.expiresAt ? Date.parse(String(userData.premium.expiresAt)) : NaN;
      const isPro =
        Boolean(userData.premium?.active) &&
        (!Number.isFinite(premiumExpiresMs) || premiumExpiresMs > Date.now());
      const totalXP = Number(userData.totalXP || 0);
      const feeWaived = isPro || totalXP >= 3000;
      const serviceFee = feeWaived ? 0 : roundMoney(quotedPrice * 0.05);
      const totalCharged = roundMoney(quotedPrice + serviceFee);

      const paymentRef = db.collection('payments').doc();
      const txRef = `TICS-ESC-${paymentRef.id}`;
      const receiptNumber = `TICS-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(100, 999)}`;

      tx.set(paymentRef, {
        paymentId: paymentRef.id,
        type: 'escrow',
        provider: 'flutterwave',
        txRef,
        receiptNumber,
        travelRequestId,
        travelerId: uid,
        operatorId: reqData.operatorId || null,
        amount: quotedPrice,
        serviceFee,
        feeWaived,
        totalCharged,
        currency: authoritativeCurrency,
        method: normalizedMethod,
        status: 'initiating',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      tx.update(reqRef, {
        paymentId: paymentRef.id,
        paymentStatus: 'initiating',
        receiptNumber,
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        reused: false as const,
        paymentId: paymentRef.id,
        txRef,
        receiptNumber,
        amount: quotedPrice,
        serviceFee,
        feeWaived,
        totalCharged,
        currency: authoritativeCurrency,
        destination: String(reqData.destination || 'Travel Booking'),
        operatorName: String(reqData.operatorName || 'TICS Operator'),
        customerEmail: String(userData.email || request.auth?.token?.email || '').trim(),
        customerName: String(userData.name || reqData.travelerName || 'TICS Traveler').trim(),
        customerPhone: String(phoneNumber || userData.phone || '').trim(),
      };
    });

    if (reserved.reused) {
      const ex = reserved.existing;
      return {
        ok: true,
        paymentId: ex.paymentId,
        txRef: ex.txRef,
        receiptNumber: ex.receiptNumber,
        checkoutUrl: ex.checkoutUrl,
        amount: ex.amount,
        serviceFee: ex.serviceFee,
        feeWaived: ex.feeWaived,
        totalCharged: ex.totalCharged,
        currency: ex.currency,
        status: 'pending_payment',
      };
    }

    if (!reserved.customerEmail) {
      await db.collection('payments').doc(reserved.paymentId).update({
        status: 'failed',
        failureReason: 'missing_customer_email',
        updatedAt: FieldValue.serverTimestamp(),
      });
      await reqRef.update({ paymentStatus: 'failed', updatedAt: FieldValue.serverTimestamp() });
      throw new HttpsError('failed-precondition', 'A valid account email is required to initiate payment.');
    }

    try {
      const flwRes = await flwRequest<{ link?: string }>(secretKey, '/payments', {
        method: 'POST',
        body: {
          tx_ref: reserved.txRef,
          amount: reserved.totalCharged,
          currency: reserved.currency,
          redirect_url: getCallbackUrl(),
          payment_options: resolvePaymentOptions(normalizedMethod, reserved.currency),
          customer: {
            email: reserved.customerEmail,
            phonenumber: reserved.customerPhone || undefined,
            name: reserved.customerName,
          },
          meta: {
            paymentId: reserved.paymentId,
            paymentType: 'escrow',
            travelRequestId,
            travelerId: uid,
          },
          customizations: {
            title: 'TICS Travel Escrow',
            description: `Escrow for ${reserved.destination} with ${reserved.operatorName}`,
          },
        },
      });

      const checkoutUrl = flwRes.data?.link;
      if (flwRes.status !== 'success' || !checkoutUrl) {
        throw new HttpsError('unavailable', flwRes.message || 'Flutterwave did not return a checkout link.');
      }

      const checkoutExpiresAt = new Date(Date.now() + CHECKOUT_TTL_MS).toISOString();
      const batch = db.batch();
      batch.update(db.collection('payments').doc(reserved.paymentId), {
        status: 'pending_payment',
        checkoutUrl,
        checkoutExpiresAt,
        updatedAt: FieldValue.serverTimestamp(),
      });
      batch.update(reqRef, {
        paymentStatus: 'pending_payment',
        updatedAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();

      return {
        ok: true,
        paymentId: reserved.paymentId,
        txRef: reserved.txRef,
        receiptNumber: reserved.receiptNumber,
        checkoutUrl,
        amount: reserved.amount,
        serviceFee: reserved.serviceFee,
        feeWaived: reserved.feeWaived,
        totalCharged: reserved.totalCharged,
        currency: reserved.currency,
        status: 'pending_payment',
      };
    } catch (err: any) {
      // Roll back initiating state so traveler can retry cleanly
      const batch = db.batch();
      batch.update(db.collection('payments').doc(reserved.paymentId), {
        status: 'failed',
        failureReason: String(err?.message || 'gateway_init_failed').slice(0, 200),
        updatedAt: FieldValue.serverTimestamp(),
      });
      batch.update(reqRef, {
        paymentStatus: 'failed',
        updatedAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
      throw err instanceof HttpsError
        ? err
        : new HttpsError('unavailable', err?.message || 'Failed to initialize payment checkout.');
    }
  },
);

/* ============================================================================
 * 2. CREATE TICS PRO CHECKOUT (Flutterwave + One-Time Atomic Trial)
 * ========================================================================== */

export const createTicsProCheckout = onCall(
  { region: 'us-central1', secrets: [FLW_SECRET_KEY] },
  async (request) => {
    const uid = requireAuth(request);
    const { plan = 'monthly', method = 'flutterwave', phoneNumber } = (request.data || {}) as {
      plan?: string;
      method?: string;
      phoneNumber?: string;
    };

    if (plan !== 'trial' && plan !== 'monthly' && plan !== 'annual') {
      throw new HttpsError('invalid-argument', 'Plan must be trial, monthly, or annual.');
    }

    const db = admin.firestore();
    const userRef = db.collection('users').doc(uid);

    // One-time atomic 14-day trial (zero payment required, strictly enforced once per account)
    if (plan === 'trial') {
      return activateOneTimeTrial(db, uid);
    }

    const secretKey = requireFlutterwaveSecret();
    const normalizedMethod = normalizeMethod(method);
    const planCfg = PRO_PLANS[plan];

    const userSnap = await userRef.get();
    const userData = userSnap.exists ? userSnap.data()! : {};
    const customerEmail = String(userData.email || request.auth?.token?.email || '').trim();
    const customerName = String(userData.name || 'TICS Traveler').trim();
    const customerPhone = String(phoneNumber || userData.phone || '').trim();
    if (!customerEmail) {
      throw new HttpsError('failed-precondition', 'A valid account email is required to subscribe.');
    }

    const paymentRef = db.collection('payments').doc();
    const txRef = `TICS-PRO-${paymentRef.id}`;
    const receiptNumber = `TICS-PRO-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(100, 999)}`;

    await paymentRef.set({
      paymentId: paymentRef.id,
      type: 'tics_pro',
      provider: 'flutterwave',
      plan,
      txRef,
      receiptNumber,
      travelerId: uid,
      operatorId: null,
      amount: planCfg.priceUsd,
      serviceFee: 0,
      feeWaived: true,
      totalCharged: planCfg.priceUsd,
      currency: 'USD',
      method: normalizedMethod,
      status: 'initiating',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    try {
      const flwRes = await flwRequest<{ link?: string }>(secretKey, '/payments', {
        method: 'POST',
        body: {
          tx_ref: txRef,
          amount: planCfg.priceUsd,
          currency: 'USD',
          redirect_url: getCallbackUrl(),
          payment_options: resolvePaymentOptions(normalizedMethod, 'USD'),
          customer: {
            email: customerEmail,
            phonenumber: customerPhone || undefined,
            name: customerName,
          },
          meta: {
            paymentId: paymentRef.id,
            paymentType: 'tics_pro',
            plan,
            travelerId: uid,
          },
          customizations: {
            title: planCfg.label,
            description: `${planCfg.label} — $${planCfg.priceUsd} USD`,
          },
        },
      });

      const checkoutUrl = flwRes.data?.link;
      if (flwRes.status !== 'success' || !checkoutUrl) {
        throw new HttpsError('unavailable', flwRes.message || 'Flutterwave did not return a checkout link.');
      }

      const checkoutExpiresAt = new Date(Date.now() + CHECKOUT_TTL_MS).toISOString();
      await paymentRef.update({
        status: 'pending_payment',
        checkoutUrl,
        checkoutExpiresAt,
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        ok: true,
        paymentId: paymentRef.id,
        txRef,
        receiptNumber,
        checkoutUrl,
        plan,
        amount: planCfg.priceUsd,
        currency: 'USD',
        status: 'pending_payment',
      };
    } catch (err: any) {
      await paymentRef.update({
        status: 'failed',
        failureReason: String(err?.message || 'gateway_init_failed').slice(0, 200),
        updatedAt: FieldValue.serverTimestamp(),
      });
      throw err instanceof HttpsError
        ? err
        : new HttpsError('unavailable', err?.message || 'Failed to initialize subscription checkout.');
    }
  },
);

async function activateOneTimeTrial(db: FirebaseFirestore.Firestore, uid: string) {
  const userRef = db.collection('users').doc(uid);
  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    const data = snap.exists ? snap.data()! : {};
    if (data.trialUsedAt || data.premium?.trialUsedAt) {
      throw new HttpsError(
        'failed-precondition',
        'Your 14-day TICS Pro free trial has already been used on this account.',
      );
    }
    const existingExpMs = data.premium?.expiresAt ? Date.parse(String(data.premium.expiresAt)) : NaN;
    if (data.premium?.active && Number.isFinite(existingExpMs) && existingExpMs > Date.now()) {
      throw new HttpsError('already-exists', 'You already have an active TICS Pro subscription.');
    }

    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + PRO_PLANS.trial.days * 24 * 3600_000).toISOString();
    tx.set(
      userRef,
      {
        trialUsedAt: nowIso,
        premium: {
          active: true,
          plan: 'trial',
          method: 'free_trial',
          activatedAt: nowIso,
          trialUsedAt: nowIso,
          expiresAt,
        },
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return { expiresAt };
  });

  return {
    ok: true,
    active: true,
    plan: 'trial' as const,
    status: 'completed' as const,
    expiresAt: result.expiresAt,
  };
}

/**
 * Legacy entrypoint kept strictly for one-time free trial activation.
 * Paid plans MUST go through `createTicsProCheckout` + verified Flutterwave payment.
 */
export const activateTicsPro = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { plan } = (request.data || {}) as { plan?: string };
  if (plan !== 'trial') {
    throw new HttpsError(
      'failed-precondition',
      'Paid TICS Pro plans require verified Flutterwave checkout via createTicsProCheckout.',
    );
  }
  return activateOneTimeTrial(admin.firestore(), uid);
});

/* ============================================================================
 * 3. VERIFY FLUTTERWAVE PAYMENT (Client return / manual re-check)
 * ========================================================================== */

export const verifyFlutterwavePayment = onCall(
  { region: 'us-central1', secrets: [FLW_SECRET_KEY] },
  async (request) => {
    const uid = requireAuth(request);
    const secretKey = requireFlutterwaveSecret();

    const { paymentId, txRef, transactionId } = (request.data || {}) as {
      paymentId?: string;
      txRef?: string;
      transactionId?: string;
    };

    if (!paymentId && !txRef) {
      throw new HttpsError('invalid-argument', 'paymentId or txRef is required.');
    }

    const db = admin.firestore();
    let payDoc: FirebaseFirestore.DocumentSnapshot | null = null;
    if (paymentId) {
      payDoc = await db.collection('payments').doc(paymentId).get();
    } else if (txRef) {
      const q = await db.collection('payments').where('txRef', '==', txRef).limit(1).get();
      payDoc = q.empty ? null : q.docs[0];
    }

    if (!payDoc || !payDoc.exists) {
      throw new HttpsError('not-found', 'Payment record not found.');
    }

    const pay = payDoc.data()!;
    const isAdmin = await isAdminCaller(uid, request.auth?.token);
    if (pay.travelerId !== uid && !isAdmin) {
      throw new HttpsError('permission-denied', 'Not authorized to verify this payment.');
    }

    // Already settled
    if (pay.status === 'escrow_held' || pay.status === 'released' || pay.status === 'completed') {
      return {
        ok: true,
        paymentId: payDoc.id,
        status: pay.status,
        type: pay.type || 'escrow',
        receiptNumber: pay.receiptNumber,
        expiresAt: pay.proExpiresAt || undefined,
      };
    }

    // Query Flutterwave live verification endpoint
    const resolvedTxRef = String(pay.txRef || txRef || '');
    const cleanTxId = transactionId ? String(transactionId).replace(/[^0-9]/g, '') : '';
    const verifyPath = cleanTxId
      ? `/transactions/${cleanTxId}/verify`
      : `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(resolvedTxRef)}`;

    const flwRes = await flwRequest<any>(secretKey, verifyPath, { method: 'GET' });
    if (!flwRes.data) {
      return {
        ok: false,
        paymentId: payDoc.id,
        status: pay.status,
        message: flwRes.message || 'Payment not yet confirmed by Flutterwave.',
      };
    }

    const settled = await finalizeVerifiedPayment(payDoc.id, flwRes.data);
    return { ok: true, ...settled };
  },
);

/* ============================================================================
 * 4. FLUTTERWAVE WEBHOOK (Signed, Idempotent, Live Re-Verified)
 * ========================================================================== */

export const flutterwaveWebhook = onRequest(
  { region: 'us-central1', secrets: [FLW_SECRET_KEY, FLW_WEBHOOK_SECRET_HASH] },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, error: 'Method Not Allowed' });
      return;
    }

    const expectedHash = FLW_WEBHOOK_SECRET_HASH.value()?.trim();
    const receivedHash = String(req.headers['verif-hash'] || '').trim();
    if (!expectedHash || !receivedHash || !timingSafeEqualStr(receivedHash, expectedHash)) {
      res.status(401).json({ ok: false, error: 'Invalid webhook signature' });
      return;
    }

    const payload = req.body || {};
    const eventName = String(payload.event || '');
    const data = payload.data || {};
    const flwTxId = data.id ? String(data.id).replace(/[^0-9]/g, '') : '';
    const txRef = String(data.tx_ref || '').trim();

    if (!flwTxId || !txRef) {
      res.status(200).json({ ok: true, ignored: true });
      return;
    }

    const db = admin.firestore();
    const webhookDocId = `flw_${eventName}_${flwTxId}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const webhookRef = db.collection('paymentWebhookEvents').doc(webhookDocId);

    // Idempotency guard for repeated webhook deliveries
    const alreadyProcessed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(webhookRef);
      if (snap.exists && snap.data()?.processed === true) return true;
      tx.set(
        webhookRef,
        {
          event: eventName,
          flwTxId,
          txRef,
          processed: false,
          receivedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      return false;
    });

    if (alreadyProcessed) {
      res.status(200).json({ ok: true, duplicate: true });
      return;
    }

    try {
      const q = await db.collection('payments').where('txRef', '==', txRef).limit(1).get();
      if (q.empty) {
        await webhookRef.update({ processed: true, note: 'payment_not_found' });
        res.status(200).json({ ok: true, ignored: true });
        return;
      }

      // Always re-verify live against Flutterwave API before mutating financial state
      const secretKey = requireFlutterwaveSecret();
      const verifyRes = await flwRequest<any>(secretKey, `/transactions/${flwTxId}/verify`, {
        method: 'GET',
      });
      if (!verifyRes.data) {
        res.status(202).json({ ok: false, message: 'Verification data unavailable' });
        return;
      }

      const settled = await finalizeVerifiedPayment(q.docs[0].id, verifyRes.data);
      await webhookRef.update({
        processed: true,
        paymentId: settled.paymentId,
        resultingStatus: settled.status,
        processedAt: FieldValue.serverTimestamp(),
      });

      res.status(200).json({ ok: true, ...settled });
    } catch (err: any) {
      await webhookRef.set(
        {
          lastError: String(err?.message || 'webhook_processing_error').slice(0, 300),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      res.status(500).json({ ok: false, error: 'Webhook processing error' });
    }
  },
);

/* ============================================================================
 * 5. FLUTTERWAVE REDIRECT CALLBACK (Deep-links back to Android APK)
 * ========================================================================== */

export const flutterwaveCallback = onRequest({ region: 'us-central1' }, (req, res) => {
  const status = String(req.query.status || 'completed');
  const txRef = String(req.query.tx_ref || '');
  const transactionId = String(req.query.transaction_id || '');
  const deepLink = `tics://payment-callback?status=${encodeURIComponent(status)}&tx_ref=${encodeURIComponent(txRef)}&transaction_id=${encodeURIComponent(transactionId)}`;

  res.status(200).set('Content-Type', 'text/html; charset=utf-8').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Returning to TICS...</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0B1220; color: #F8FAFC; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
    .card { max-width: 380px; background: #131C31; border: 1px solid #24324D; border-radius: 16px; padding: 28px; }
    .btn { display: inline-block; margin-top: 18px; padding: 12px 22px; border-radius: 10px; background: #3B82F6; color: #fff; text-decoration: none; font-weight: 700; }
    p { color: #94A3B8; font-size: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <h2>Payment Redirect Received</h2>
    <p>Returning you to TICS to verify your transaction (${escapeHtml(txRef || 'TICS')})...</p>
    <a class="btn" href="${escapeHtml(deepLink)}">Return to TICS App</a>
  </div>
  <script>window.location.replace(${JSON.stringify(deepLink)});</script>
</body>
</html>`);
});

/* ============================================================================
 * 6. RELEASE ESCROW & INITIATE REAL OPERATOR PAYOUT
 * ========================================================================== */

export const releaseEscrowPayment = onCall(
  { region: 'us-central1', secrets: [FLW_SECRET_KEY] },
  async (request) => {
    const uid = requireAuth(request);
    const { paymentId } = (request.data || {}) as { paymentId?: string };
    if (!paymentId || typeof paymentId !== 'string') {
      throw new HttpsError('invalid-argument', 'paymentId is required.');
    }

    const db = admin.firestore();
    const payRef = db.collection('payments').doc(paymentId);
    const isAdmin = await isAdminCaller(uid, request.auth?.token);

    // Atomic state lock: escrow_held -> releasing
    const locked = await db.runTransaction(async (tx) => {
      const paySnap = await tx.get(payRef);
      if (!paySnap.exists) {
        throw new HttpsError('not-found', 'Payment record not found.');
      }
      const pay = paySnap.data()!;
      if (pay.travelerId !== uid && !isAdmin) {
        throw new HttpsError('permission-denied', 'Only the traveler or platform admin can release escrow.');
      }
      if (pay.status === 'released') {
        return { alreadyReleased: true as const, pay };
      }
      if (pay.status !== 'escrow_held') {
        throw new HttpsError(
          'failed-precondition',
          `Escrow cannot be released from status "${pay.status}".`,
        );
      }
      if (pay.travelRequestId) {
        const reqSnap = await tx.get(db.collection('travelRequests').doc(pay.travelRequestId));
        if (reqSnap.exists && reqSnap.data()?.status === 'cancelled') {
          throw new HttpsError(
            'failed-precondition',
            'Cannot release escrow for a cancelled booking. Use refundEscrowPayment instead.',
          );
        }
      }

      tx.update(payRef, {
        status: 'releasing',
        releaseRequestedBy: uid,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { alreadyReleased: false as const, pay };
    });

    if (locked.alreadyReleased) {
      return {
        ok: true,
        paymentId,
        status: 'released',
        payoutStatus: locked.pay.payoutStatus || 'initiated',
      };
    }

    const pay = locked.pay;
    const payoutAmount = roundMoney(Number(pay.amount || 0));
    const payoutCurrency = normalizeCurrency(pay.currency);
    const payoutReference = `TICS-PAYOUT-${paymentId}`;

    let payoutStatus: 'initiated' | 'pending_operator_payout_details' | 'transfer_failed' =
      'pending_operator_payout_details';
    let payoutTransferId: string | null = null;
    let payoutError: string | null = null;

    // Look up operator payout account if configured
    if (pay.operatorId && payoutAmount > 0) {
      const [opUserSnap, opProfileSnap] = await Promise.all([
        db.collection('users').doc(pay.operatorId).get(),
        db.collection('operators').doc(pay.operatorId).get(),
      ]);
      const payoutDetails =
        opProfileSnap.data()?.payoutDetails || opUserSnap.data()?.payoutDetails || null;

      if (payoutDetails?.accountBank && payoutDetails?.accountNumber) {
        try {
          const secretKey = requireFlutterwaveSecret();
          const transferRes = await flwRequest<{ id?: number; status?: string }>(
            secretKey,
            '/transfers',
            {
              method: 'POST',
              body: {
                account_bank: String(payoutDetails.accountBank),
                account_number: String(payoutDetails.accountNumber),
                amount: payoutAmount,
                currency: payoutCurrency,
                narration: `TICS Escrow Payout (${pay.receiptNumber || paymentId})`,
                reference: payoutReference,
                debit_currency: payoutCurrency,
                meta: {
                  paymentId,
                  travelRequestId: pay.travelRequestId || '',
                  operatorId: pay.operatorId,
                },
              },
            },
          );
          if (transferRes.status === 'success' && transferRes.data?.id) {
            payoutStatus = 'initiated';
            payoutTransferId = String(transferRes.data.id);
          } else {
            payoutStatus = 'transfer_failed';
            payoutError = transferRes.message || 'Flutterwave transfer rejected';
          }
        } catch (err: any) {
          payoutStatus = 'transfer_failed';
          payoutError = String(err?.message || 'Transfer request failed').slice(0, 200);
        }
      }
    }

    // Finalize release + write operator payout ledger entry atomically
    const batch = db.batch();
    batch.update(payRef, {
      status: 'released',
      payoutStatus,
      payoutTransferId,
      payoutReference,
      payoutAmount,
      payoutError,
      releasedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (pay.travelRequestId) {
      batch.update(db.collection('travelRequests').doc(pay.travelRequestId), {
        paymentStatus: 'released',
        status: 'completed',
        completedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    if (pay.operatorId) {
      batch.set(db.collection('operatorPayouts').doc(paymentId), {
        paymentId,
        operatorId: pay.operatorId,
        travelRequestId: pay.travelRequestId || null,
        receiptNumber: pay.receiptNumber || paymentId,
        amount: payoutAmount,
        currency: payoutCurrency,
        payoutStatus,
        payoutTransferId,
        payoutReference,
        payoutError,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      batch.set(db.collection('notifications').doc(), {
        userId: pay.operatorId,
        type: 'escrow_released',
        title:
          payoutStatus === 'initiated'
            ? 'Escrow Released & Payout Initiated'
            : 'Escrow Released — Payout Details Required',
        message:
          payoutStatus === 'initiated'
            ? `${payoutCurrency} ${payoutAmount.toLocaleString()} has been released and queued for transfer (${pay.receiptNumber}).`
            : `${payoutCurrency} ${payoutAmount.toLocaleString()} was released by the traveler. Add your bank/Mobile Money payout details in the Operator Portal to receive transfer.`,
        read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    await batch.commit();
    return { ok: true, paymentId, status: 'released', payoutStatus, payoutTransferId };
  },
);

/* ============================================================================
 * 7. REFUND ESCROW PAYMENT (Real Flutterwave Refund API)
 * ========================================================================== */

export const refundEscrowPayment = onCall(
  { region: 'us-central1', secrets: [FLW_SECRET_KEY] },
  async (request) => {
    const uid = requireAuth(request);
    const secretKey = requireFlutterwaveSecret();
    const { paymentId, reason = 'Booking cancelled' } = (request.data || {}) as {
      paymentId?: string;
      reason?: string;
    };

    if (!paymentId || typeof paymentId !== 'string') {
      throw new HttpsError('invalid-argument', 'paymentId is required.');
    }

    const db = admin.firestore();
    const payRef = db.collection('payments').doc(paymentId);
    const isAdmin = await isAdminCaller(uid, request.auth?.token);

    // Atomic state lock: escrow_held -> refunding
    const locked = await db.runTransaction(async (tx) => {
      const paySnap = await tx.get(payRef);
      if (!paySnap.exists) {
        throw new HttpsError('not-found', 'Payment record not found.');
      }
      const pay = paySnap.data()!;
      const isAuthorized = pay.travelerId === uid || pay.operatorId === uid || isAdmin;
      if (!isAuthorized) {
        throw new HttpsError('permission-denied', 'Not authorized to refund this escrow payment.');
      }
      if (pay.status === 'refunded') {
        return { alreadyRefunded: true as const, pay };
      }
      if (pay.status !== 'escrow_held') {
        throw new HttpsError(
          'failed-precondition',
          `Only payments in escrow_held status can be refunded (current: "${pay.status}").`,
        );
      }
      if (!pay.flwTransactionId) {
        throw new HttpsError(
          'failed-precondition',
          'Missing Flutterwave transaction ID; contact support for manual refund.',
        );
      }

      tx.update(payRef, {
        status: 'refunding',
        refundRequestedBy: uid,
        refundReason: String(reason).slice(0, 240),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { alreadyRefunded: false as const, pay };
    });

    if (locked.alreadyRefunded) {
      return { ok: true, paymentId, status: 'refunded' };
    }

    const pay = locked.pay;
    const refundAmount = roundMoney(Number(pay.chargedAmount || pay.totalCharged || pay.amount));

    try {
      const refundRes = await flwRequest<{ id?: number; status?: string }>(
        secretKey,
        `/transactions/${encodeURIComponent(String(pay.flwTransactionId))}/refund`,
        {
          method: 'POST',
          body: {
            amount: refundAmount,
            comments: String(reason).slice(0, 200),
          },
        },
      );

      if (refundRes.status !== 'success') {
        throw new HttpsError('unavailable', refundRes.message || 'Flutterwave refund failed.');
      }

      const batch = db.batch();
      batch.update(payRef, {
        status: 'refunded',
        flwRefundId: refundRes.data?.id ? String(refundRes.data.id) : null,
        refundedAmount: refundAmount,
        refundedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (pay.travelRequestId) {
        batch.update(db.collection('travelRequests').doc(pay.travelRequestId), {
          paymentStatus: 'refunded',
          status: 'cancelled',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      batch.set(db.collection('notifications').doc(), {
        userId: pay.travelerId,
        type: 'escrow_refunded',
        title: 'Escrow Refund Processed',
        message: `${pay.currency} ${refundAmount.toLocaleString()} refund initiated for receipt ${pay.receiptNumber}.`,
        read: false,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();

      return {
        ok: true,
        paymentId,
        status: 'refunded',
        refundId: refundRes.data?.id ? String(refundRes.data.id) : null,
      };
    } catch (err: any) {
      // Roll back to escrow_held so funds remain accounted for and retryable
      await payRef.update({
        status: 'escrow_held',
        lastRefundError: String(err?.message || 'refund_failed').slice(0, 200),
        updatedAt: FieldValue.serverTimestamp(),
      });
      throw err instanceof HttpsError
        ? err
        : new HttpsError('unavailable', err?.message || 'Failed to process refund with Flutterwave.');
    }
  },
);
