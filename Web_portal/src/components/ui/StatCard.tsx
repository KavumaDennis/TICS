import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { AnimatedNumber } from './MotionPrimitives';

type Tone = 'brand' | 'accent' | 'success' | 'warning' | 'danger' | 'neutral';

const TONES: Record<Tone, { value: string; icon: string; iconBg: string }> = {
  brand: {
    value: 'text-ink',
    icon: 'text-brand-300',
    iconBg: 'border-brand-500/25 bg-brand-500/10',
  },
  accent: {
    value: 'text-ink',
    icon: 'text-accent-400',
    iconBg: 'border-accent-500/25 bg-accent-500/10',
  },
  success: {
    value: 'text-success-400',
    icon: 'text-success-400',
    iconBg: 'border-success-500/25 bg-success-500/10',
  },
  warning: {
    value: 'text-warning-400',
    icon: 'text-warning-400',
    iconBg: 'border-warning-500/25 bg-warning-500/10',
  },
  danger: {
    value: 'text-danger-400',
    icon: 'text-danger-400',
    iconBg: 'border-danger-500/30 bg-danger-500/10',
  },
  neutral: {
    value: 'text-ink',
    icon: 'text-ink-muted',
    iconBg: 'border-white/10 bg-white/[0.04]',
  },
};

interface StatCardProps {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  tone?: Tone;
  hint?: string;
  footer?: ReactNode;
  index?: number;
}

export default function StatCard({
  label,
  value,
  icon: Icon,
  tone = 'brand',
  hint,
  footer,
  index = 0,
}: StatCardProps) {
  const styles = TONES[tone];

  return (
    <div
      style={{ animationDelay: `${Math.min(index, 8) * 55}ms` }}
      className="card-hover group relative flex flex-col justify-between gap-4 overflow-hidden animate-cascade-in"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="micro-label truncate">{label}</p>
          <p className={`stat-value mt-2.5 ${styles.value}`}>
            {typeof value === 'number' ? <AnimatedNumber value={value} /> : value}
          </p>
        </div>
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-transform duration-200 ease-out-quint group-hover:scale-105 ${styles.iconBg}`}
        >
          <Icon className={`h-[17px] w-[17px] ${styles.icon}`} strokeWidth={1.85} />
        </span>
      </div>
      {(hint || footer) && <div className="text-xs text-ink-subtle">{footer ?? hint}</div>}
    </div>
  );
}
