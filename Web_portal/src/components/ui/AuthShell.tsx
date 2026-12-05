import { useEffect, useState, type ReactNode } from 'react';
import { Plane, Radio, LifeBuoy } from 'lucide-react';
import Brand from './Brand';
import authSlide1 from '../../assets/auth/auth-1.jpg';
import authSlide2 from '../../assets/auth/auth-2.jpg';
import authSlide3 from '../../assets/auth/auth-3.jpg';
import authSlide4 from '../../assets/auth/auth-4.jpg';

const HIGHLIGHTS = [
  { icon: Plane, title: 'Arrival monitoring', copy: 'Flight status and delay risk for every traveler in your care.' },
  { icon: Radio, title: 'Last-mile dispatch', copy: 'Drivers, requests and live positions in one operating view.' },
  { icon: LifeBuoy, title: 'Trip recovery', copy: 'Structured recovery plans when a journey is disrupted.' },
];

const SLIDES = [authSlide1, authSlide2, authSlide3, authSlide4];
const SLIDE_INTERVAL_MS = 7000;

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
  maxWidth?: 'sm' | 'lg';
}

const MAX_WIDTH_CLASS = {
  sm: 'max-w-sm',
  lg: 'max-w-xl',
} as const;

export default function AuthShell({ title, subtitle, children, maxWidth = 'sm' }: AuthShellProps) {
  const [activeSlide, setActiveSlide] = useState(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = window.setInterval(() => {
      setActiveSlide((current) => (current + 1) % SLIDES.length);
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="grid min-h-screen w-full overflow-hidden bg-navy-800 lg:h-screen lg:grid-cols-[1.02fr_1fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-brand-500/20 lg:flex">
          <div className="absolute inset-0" aria-hidden="true">
            {SLIDES.map((src, index) => (
              <img
                key={src}
                src={src}
                alt=""
                className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-1000 ease-in-out ${
                  index === activeSlide ? 'opacity-100' : 'opacity-0'
                }`}
              />
            ))}
            <div className="absolute inset-0 bg-gradient-to-b from-navy-900/60 via-navy-900/80 to-navy-900/95" />
            <div className="absolute inset-0 bg-brand-600/15" />
          </div>

          <div className="relative p-8">
            <Brand to="/login" />
          </div>

          <div className="relative px-8 py-6">
            <p className="micro-label">Last-mile coordination</p>
            <h2 className="mt-3 max-w-sm font-sharetech text-[28px] leading-tight tracking-[0.01em] text-white">
              Every arrival, every transfer, on one screen.
            </h2>
            <ul className="mt-8 space-y-4">
              {HIGHLIGHTS.map(({ icon: Icon, title: highlightTitle, copy }) => (
                <li key={highlightTitle} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-brand-500/35 bg-brand-600/25 text-brand-300">
                    <Icon className="h-4 w-4" strokeWidth={1.85} />
                  </span>
                  <span>
                    <span className="block font-sharetech text-[14px] text-ink">{highlightTitle}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-muted">{copy}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="relative flex items-center justify-between gap-4 border-t border-brand-500/20 p-8">
            <p className="text-2xs leading-relaxed text-ink-subtle">
              TICS · Traveler Information &amp; Coordination System
              <br />© {new Date().getFullYear()}
            </p>
            <div className="flex shrink-0 items-center" aria-label="Background images">
              {SLIDES.map((src, index) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setActiveSlide(index)}
                  aria-label={`Show background ${index + 1}`}
                  aria-current={index === activeSlide}
                  className="group p-2.5"
                >
                  <span
                    className={`block h-1 rounded-full transition-all duration-300 ${
                      index === activeSlide
                        ? 'w-5 bg-white'
                        : 'w-1.5 bg-white/30 group-hover:bg-white/60'
                    }`}
                  />
                </button>
              ))}
            </div>
          </div>
        </aside>

        <div className="flex flex-col bg-navy-800 p-6 sm:px-10 sm:py-6 lg:overflow-y-auto">
          <div className={`mx-auto my-auto w-full ${MAX_WIDTH_CLASS[maxWidth]}`}>
            <div className="mb-6 lg:hidden">
              <Brand to="/login" />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
            <p className="mt-1 text-sm leading-relaxed text-ink-muted">{subtitle}</p>
            <div className={maxWidth === 'lg' ? 'mt-5' : 'mt-7'}>{children}</div>
          </div>
        </div>
    </div>
  );
}
