import { Link } from 'react-router-dom';
import { Shield } from 'lucide-react';

interface BrandProps {
  to?: string;
  compact?: boolean;
}

export default function Brand({ to = '/dashboard', compact = false }: BrandProps) {
  return (
    <Link to={to} className="flex items-center gap-3 rounded-2xl p-1 transition-opacity hover:opacity-90">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-500">
        <Shield className="h-5 w-5 text-white" />
      </span>
      <span className="min-w-0">
        <span className="block font-display text-xl leading-none tracking-[0.08em] text-ink">TICS</span>
        {!compact && (
          <span className="mt-1 block font-display text-[10px] uppercase tracking-[0.2em] text-ember-300/80">
            Operator Console
          </span>
        )}
      </span>
    </Link>
  );
}
