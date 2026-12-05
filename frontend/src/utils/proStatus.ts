/**
 * proStatus.ts
 * Canonical TICS Pro membership status & plan metadata shared across
 * Premium screens, Dashboard, Profile, PaymentMethods, and EcosystemService.
 *
 * All ecosystem features remain accessible to all users; Pro membership
 * provides 0% escrow booking service fees (also unlocked at Explorer Level 4 /
 * 3,000 XP) and Pro member status across the app.
 */

export type ProPlanId = 'trial' | 'monthly' | 'annual';

export interface ProPlanConfig {
  id: ProPlanId;
  name: string;
  priceLabel: string;
  cadenceLabel: string;
  days: number;
  badge?: string;
  description: string;
}

export const PRO_PLANS: Record<ProPlanId, ProPlanConfig> = {
  trial: {
    id: 'trial',
    name: '14-Day Trial',
    priceLabel: 'Free',
    cadenceLabel: '14 days',
    days: 14,
    badge: 'Try free',
    description: '0% escrow booking fees & full Pro member badge for 14 days.',
  },
  monthly: {
    id: 'monthly',
    name: 'Monthly',
    priceLabel: '$9.99',
    cadenceLabel: '/ month',
    days: 30,
    description: 'Flexible monthly Pro membership with 0% escrow service fees.',
  },
  annual: {
    id: 'annual',
    name: 'Annual',
    priceLabel: '$99.99',
    cadenceLabel: '/ year',
    days: 365,
    badge: 'Save 17%',
    description: 'Best value for frequent travelers — 2 months free.',
  },
};

export interface ProStatusInfo {
  isActive: boolean;
  isExpired: boolean;
  plan: ProPlanId | null;
  planLabel: string;
  expiresAt: string | null;
  expiresAtMs: number | null;
  daysRemaining: number;
}

function parseTimestampMs(raw: unknown): number | null {
  if (!raw) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof (raw as any)?.toDate === 'function') {
    const d = (raw as any).toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d.getTime() : null;
  }
  if (typeof (raw as any)?.seconds === 'number') {
    return (raw as any).seconds * 1000;
  }
  return null;
}

export function getProStatus(userDoc: any, nowMs = Date.now()): ProStatusInfo {
  const premium = userDoc?.premium ?? null;
  const rawActive = Boolean(premium?.active);
  const rawPlan = premium?.plan;
  const plan: ProPlanId | null =
    rawPlan === 'trial' || rawPlan === 'monthly' || rawPlan === 'annual' ? rawPlan : null;

  const expiresAtMs = parseTimestampMs(premium?.expiresAt);
  const expiresAt = expiresAtMs != null ? new Date(expiresAtMs).toISOString() : null;

  const isExpired = rawActive && expiresAtMs != null && expiresAtMs <= nowMs;
  const isActive = rawActive && !isExpired;
  const daysRemaining =
    isActive && expiresAtMs != null
      ? Math.max(1, Math.ceil((expiresAtMs - nowMs) / (24 * 3600_000)))
      : 0;

  const planLabel = plan ? PRO_PLANS[plan].name : isActive ? 'TICS Pro' : 'Free';

  return {
    isActive,
    isExpired,
    plan,
    planLabel,
    expiresAt,
    expiresAtMs,
    daysRemaining,
  };
}

export function isProActive(userDoc: any, nowMs = Date.now()): boolean {
  return getProStatus(userDoc, nowMs).isActive;
}
