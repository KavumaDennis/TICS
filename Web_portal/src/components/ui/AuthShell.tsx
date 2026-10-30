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
const SLIDE_INTERVAL_MS = 6000;

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

export default function AuthShell({ title, subtitle, children }: AuthShellProps) {
  const [activeSlide, setActiveSlide] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setActiveSlide((current) => (current + 1) % SLIDES.length);
    }, SLIDE_INTERVAL_MS);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-8 sm:px-6">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-2xl border border-white/[0.08] bg-navy-700/60 backdrop-blur-xl lg:grid-cols-2">
        {/* Brand panel with image slider */}
        <aside className="relative hidden flex-col justify-between overflow-hidden border-r border-white/[0.06] bg-navy-800 p-10 lg:flex">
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
            <div className="absolute inset-0 bg-gradient-to-b from-navy-900/65 via-navy-900/80 to-navy-900/95" />
            <div className="absolute inset-0 bg-gradient-to-tr from-brand-600/30 via-transparent to-ember-500/15" />
          </div>

          <div className="relative">
            <Brand to="/login" />
          </div>

          <div className="relative my-10">
            <p className="micro-label">Last-mile coordination</p>
            <h2 className="mt-3 font-display text-3xl leading-snug text-ink">
              Every arrival, every transfer, on one screen.
            </h2>
            <ul className="mt-8 space-y-4">
              {HIGHLIGHTS.map(({ icon: Icon, title, copy }) => (
                <li key={title} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-brand-300">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-ink">{title}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-muted">{copy}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="relative flex items-center justify-between gap-4">
            <p className="text-xs text-ink-subtle">
              TICS · Traveler Information &amp; Coordination System © {new Date().getFullYear()}
            </p>
            <div className="flex shrink-0 items-center gap-1.5" aria-label="Background images">
              {SLIDES.map((src, index) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setActiveSlide(index)}
                  aria-label={`Show background ${index + 1}`}
                  aria-current={index === activeSlide}
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    index === activeSlide ? 'w-6 bg-ember-400' : 'w-1.5 bg-white/30 hover:bg-white/60'
                  }`}
                />
              ))}
            </div>
          </div>
        </aside>

        {/* Form panel */}
        <div className="flex flex-col justify-center p-6 sm:p-10">
          <div className="mb-8 lg:hidden">
            <Brand to="/login" />
          </div>
          <h1 className="font-display text-2xl text-ink">{title}</h1>
          <p className="mt-1.5 text-sm text-ink-muted">{subtitle}</p>
          <div className="mt-7">{children}</div>
        </div>
      </div>
    </div>
  );
}
