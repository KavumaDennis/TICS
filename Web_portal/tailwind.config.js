/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Mirrors the mobile `tics` palette so both surfaces share one identity.
        // Values are tuned for WCAG AA on a dark instrument-panel surface.
        navy: {
          950: '#05070f',
          900: '#070a14',
          800: '#0b0f1f',
          700: '#111728',
          600: '#1b2338',
          500: '#232d47',
          400: '#2e3a5c',
        },
        // Primary blue stays the core identity; `ember` is the warm counterpoint
        // reserved for live/attention data readouts.
        brand: {
          200: '#bfdbfe',
          300: '#93c5fd',
          400: '#60a5fa',
          500: '#3b82f6',
          600: '#2563eb',
          700: '#1d4ed8',
        },
        ember: {
          300: '#fcd34d',
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
          700: '#b45309',
        },
        accent: {
          400: '#a78bfa',
          500: '#8b5cf6',
          600: '#7c3aed',
        },
        success: {
          400: '#34d399',
          500: '#10b981',
          600: '#059669',
        },
        warning: {
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
        },
        danger: {
          400: '#f87171',
          500: '#ef4444',
          600: '#dc2626',
        },
        ink: {
          DEFAULT: '#f5f7fb',
          muted: '#b7c0d4',
          subtle: '#8b96ae',
        },
      },
      borderRadius: {
        '4xl': '28px',
        '5xl': '34px',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['"Share Tech Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        '2xs': ['11px', { lineHeight: '14px' }],
      },
      boxShadow: {
        card: '0 1px 0 0 rgba(255,255,255,0.04) inset, 0 8px 24px -14px rgba(0,0,0,0.55)',
        'card-hover': '0 1px 0 0 rgba(255,255,255,0.06) inset, 0 12px 28px -14px rgba(0,0,0,0.68)',
        raised: '0 18px 44px -20px rgba(0,0,0,0.78)',
        float: '0 24px 60px -22px rgba(0,0,0,0.86)',
      },
      transitionTimingFunction: {
        'out-quint': 'cubic-bezier(0.22, 1, 0.36, 1)',
        spring: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'cascade-in': {
          from: { opacity: '0', transform: 'translateY(10px) scale(0.992)', filter: 'blur(2px)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)', filter: 'blur(0)' },
        },
        'fade-in': {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'translateY(10px) scale(0.97)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        'dock-up': {
          from: { opacity: '0', transform: 'translate(-50%, 18px) scale(0.95)' },
          to: { opacity: '1', transform: 'translate(-50%, 0) scale(1)' },
        },
        'pill-pop': {
          from: { opacity: '0', transform: 'translateY(-6px) scale(0.94)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        'slide-in-right': {
          from: { opacity: '0', transform: 'translateX(18px) scale(0.98)' },
          to: { opacity: '1', transform: 'translateX(0) scale(1)' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        'pulse-dot': {
          '0%, 100%': { opacity: '1', transform: 'scale(1)' },
          '50%': { opacity: '0.45', transform: 'scale(0.82)' },
        },
        'toast-progress': {
          from: { transform: 'scaleX(1)' },
          to: { transform: 'scaleX(0)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.34s cubic-bezier(0.22, 1, 0.36, 1) both',
        'cascade-in': 'cascade-in 0.42s cubic-bezier(0.16, 1, 0.3, 1) both',
        'fade-in': 'fade-in 0.2s ease-out both',
        'scale-in': 'scale-in 0.26s cubic-bezier(0.16, 1, 0.3, 1) both',
        'dock-up': 'dock-up 0.32s cubic-bezier(0.16, 1, 0.3, 1) both',
        'pill-pop': 'pill-pop 0.28s cubic-bezier(0.16, 1, 0.3, 1) both',
        'slide-in-right': 'slide-in-right 0.28s cubic-bezier(0.16, 1, 0.3, 1) both',
        'pulse-dot': 'pulse-dot 1.8s ease-in-out infinite',
        'toast-progress': 'toast-progress 4.5s linear forwards',
      },
    },
  },
  plugins: [],
};
