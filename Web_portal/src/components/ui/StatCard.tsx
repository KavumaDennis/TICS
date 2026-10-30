import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

type Tone = 'brand' | 'accent' | 'success' | 'warning' | 'danger' | 'neutral';

const TONES: Record<Tone, { value: string; icon: string }> = {
  brand: { value: 'text-ink', icon: 'text-brand-300' },
  accent: { value: 'text-ink', icon: 'text-accent-400' },
  success: { value: 'text-success-400', icon: 'text-success-400' },
  warning: { value: 'text-warning-400', icon: 'text-warning-400' },
  danger: { value: 'text-danger-400', icon: 'text-danger-400' },
  neutral: { value: 'text-ink', icon: 'text-ink-muted' },
};

interface StatCardProps {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  tone?: Tone;
  hint?: string;
  footer?: ReactNode;
}

export default function StatCard({ label, value, icon: Icon, tone = 'brand', hint, footer }: StatCardProps) {
  const styles = TONES[tone];

  return (
    <div className="card flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="micro-label truncate">{label}</p>
          <p className={`stat-value mt-2.5 ${styles.value}`}>{value}</p>
        </div>
        <Icon className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${styles.icon}`} strokeWidth={1.75} />
      </div>
      {(hint || footer) && <div className="text-xs text-ink-subtle">{footer ?? hint}</div>}
    </div>
  );
}
