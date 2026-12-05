/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Exact 1:1 mirror of the mobile app `tics` palette (#0a0b1e, #0d1028, #121332, #1e56cd, #3B82F6, #22C55E).
        navy: {
          950: '#070817',
          900: '#0a0b1e',
          800: '#0d1028',
          700: '#121332',
          600: '#171c3e',
          500: '#1f2854',
          400: '#2a366b',
        },
        // Royal blue (#1e56cd) & sky-blue (#3B82F6) — exact signature mobile TICS blues.
        brand: {
          200: '#bfdbfe',
          300: '#93c5fd',
          400: '#60a5fa',
          500: '#3b82f6',
          600: '#1e56cd',
          700: '#1947ad',
        },
        ember: {
          300: '#fcd34d',
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
          700: '#b45309',
        },
        accent: {
          300: '#c4b5fd',
          400: '#a78bfa',
          500: '#8b5cf6',
          600: '#7c3aed',
        },
        success: {
          300: '#86efac',
          400: '#4ade80',
          500: '#22c55e',
          600: '#16a34a',
        },
        warning: {
          300: '#fcd34d',
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
        },
        danger: {
          300: '#fca5a5',
          400: '#f87171',
          500: '#ef4444',
          600: '#dc2626',
        },
        ink: {
          DEFAULT: '#f8fafc',
          muted: '#cbd5e1',
          subtle: '#94a3b8',
        },
      },
      borderRadius: {
        '4xl': '28px',
        '5xl': '34px',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        sharetech: ['"Share Tech"', 'Inter', 'system-ui', 'sans-serif'],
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
          from: { opacity: '0', transform: 'translateY(6px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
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
