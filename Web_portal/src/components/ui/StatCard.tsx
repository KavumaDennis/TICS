import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

type Tone = 'brand' | 'accent' | 'success' | 'warning' | 'danger' | 'neutral';

const TONES: Record<Tone, { tile: string; value: string }> = {
  brand: { tile: 'border-brand-500/25 bg-brand-500/10 text-brand-300', value: 'text-ink' },
  accent: { tile: 'border-accent-500/25 bg-accent-500/10 text-accent-400', value: 'text-ink' },
  success: { tile: 'border-success-500/25 bg-success-500/10 text-success-400', value: 'text-success-400' },
  warning: { tile: 'border-warning-500/25 bg-warning-500/10 text-warning-400', value: 'text-warning-400' },
  danger: { tile: 'border-danger-500/25 bg-danger-500/10 text-danger-400', value: 'text-danger-400' },
  neutral: { tile: 'border-white/10 bg-white/5 text-ink-muted', value: 'text-ink' },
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
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border ${styles.tile}`}>
          <Icon className="h-5 w-5" />
        </span>
      </div>
      {(hint || footer) && (
        <div className="text-xs text-ink-subtle">{footer ?? hint}</div>
      )}
    </div>
  );
}
