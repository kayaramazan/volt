import type { Config } from 'tailwindcss';

// Same palette and fonts as the desktop app (apps/desktop/src/styles/global.css, dark theme).
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#0A0A0A',
        'bg-subtle': '#0F0F0F',
        'bg-elevated': '#171717',
        border: '#262626',
        text: '#FAFAFA',
        'text-soft': '#D4D4D4',
        'text-muted': '#A3A3A3',
        accent: '#FACC15',
        'accent-bg': '#1A1806',
        'accent-border': '#3F3A12',
        success: '#22C55E',
        info: '#38BDF8',
        violet: '#C084FC',
        error: '#EF4444',
        // Account area (design/website account mock-ups)
        'error-soft': '#F87171',
        'error-border': '#7F1D1D',
        'error-bg': '#1F0B0B',
        warning: '#FB923C',
        'warning-border': '#7C2D12',
        'warning-bg': '#1F1208',
        'success-border': '#14532D',
        'success-bg': '#0B1F12',
        'accent-strong-border': '#5C5417',
      },
      fontFamily: {
        sans: ['var(--font-inter-ext)', 'var(--font-inter)', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        mono: ['var(--font-mono-ext)', 'var(--font-mono)', 'SF Mono', 'Menlo', 'Consolas', 'monospace'],
      },
      maxWidth: { site: '1200px' },
    },
  },
  plugins: [],
};

export default config;
