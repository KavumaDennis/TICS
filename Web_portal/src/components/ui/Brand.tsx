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
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-400/35 bg-brand-600">
        <Shield className="h-[18px] w-[18px] text-white" />
      </span>
      {!markOnly && (
        <span className="min-w-0">
          <span className="block font-sharetech text-[18px] leading-none tracking-[0.04em] text-ink">TICS</span>
          {!compact && (
            <span className="mt-1 block font-sharetech text-[10px] uppercase tracking-[0.16em] text-brand-300/80">
              Operator Console
            </span>
          )}
        </span>
      )}
    </Link>
  );
}
