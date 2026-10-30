import { Link } from 'react-router-dom';
import { Shield } from 'lucide-react';

interface BrandProps {
  to?: string;
  compact?: boolean;
  markOnly?: boolean;
}

export default function Brand({ to = '/dashboard', compact = false, markOnly = false }: BrandProps) {
  return (
    <Link
      to={to}
      aria-label="TICS Operator Console — dashboard"
      className={`flex items-center gap-2.5 rounded-xl transition-opacity hover:opacity-90 ${
        markOnly ? 'justify-center p-0.5' : 'p-1'
      }`}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-brand-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
        <Shield className="h-[18px] w-[18px] text-white" />
      </span>
      {!markOnly && (
        <span className="min-w-0">
          <span className="block text-[17px] font-semibold leading-none tracking-tight text-ink">TICS</span>
          {!compact && (
            <span className="mt-1 block text-[10px] font-medium uppercase tracking-[0.14em] text-ink-subtle">
              Operator Console
            </span>
          )}
        </span>
      )}
    </Link>
  );
}
