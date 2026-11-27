import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

type Tone = 'success' | 'danger' | 'info';

interface ToastInput {
  title: string;
  description?: string;
  tone?: Tone;
}

interface ToastRecord extends ToastInput {
  id: number;
}

interface ToastContextValue {
  toast: (input: ToastInput) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_STYLES: Record<Tone, { icon: typeof Info; ring: string; iconColor: string }> = {
  success: { icon: CheckCircle2, ring: 'border-success-500/25', iconColor: 'text-success-400' },
  danger: { icon: AlertTriangle, ring: 'border-danger-500/30', iconColor: 'text-danger-400' },
  info: { icon: Info, ring: 'border-white/10', iconColor: 'text-brand-300' },
};

const DURATION_MS = 4500;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastRecord[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (input: ToastInput) => {
      counter.current += 1;
      const id = counter.current;
      setItems((current) => [...current.slice(-3), { ...input, id }]);
      window.setTimeout(() => dismiss(id), DURATION_MS);
    },
    [dismiss]
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {createPortal(
        <div className="pointer-events-none fixed inset-x-4 top-4 z-[70] flex flex-col items-stretch gap-2 sm:left-auto sm:right-6 sm:top-6 sm:w-[380px]">
          {items.map((item) => {
            const tone = item.tone ?? 'info';
            const { icon: Icon, ring, iconColor } = TONE_STYLES[tone];
            return (
              <div
                key={item.id}
                role={tone === 'danger' ? 'alert' : 'status'}
                aria-live={tone === 'danger' ? 'assertive' : 'polite'}
                className={`pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-2xl border ${ring} bg-navy-800/95 p-3.5 shadow-float backdrop-blur-2xl animate-pill-pop`}
              >
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.05]">
                  <Icon className={`h-3.5 w-3.5 ${iconColor}`} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">{item.title}</p>
                  {item.description && (
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">{item.description}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  aria-label="Dismiss notification"
                  className="rounded-full p-1 text-ink-subtle transition-colors hover:bg-white/[0.07] hover:text-ink active:scale-90"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 bottom-0 h-[2px] origin-left animate-toast-progress ${
                    tone === 'danger'
                      ? 'bg-danger-400/70'
                      : tone === 'success'
                        ? 'bg-success-400/70'
                        : 'bg-brand-400/70'
                  }`}
                />
              </div>
            );
          })}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context;
}
