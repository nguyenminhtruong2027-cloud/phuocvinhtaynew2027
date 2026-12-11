/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  darkMode: 'class',
  theme: {
    container: {
      center: true,
      padding: '1rem',
    },
    extend: {
      colors: {
        background: 'rgb(var(--bg-rgb) / <alpha-value>)',
        foreground: 'rgb(var(--tx-rgb) / <alpha-value>)',
        primary: {
          DEFAULT: 'rgb(var(--pri-rgb) / <alpha-value>)',
          foreground: 'rgb(var(--pri-fg-rgb) / <alpha-value>)',
        },
        secondary: {
          DEFAULT: 'rgb(var(--act-rgb) / <alpha-value>)',
          foreground: 'rgb(var(--nav-rgb) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'rgb(var(--pri2-rgb) / <alpha-value>)',
          foreground: 'rgb(var(--bg-rgb) / <alpha-value>)',
        },
        muted: {
          DEFAULT: 'rgb(var(--act-rgb) / <alpha-value>)',
          foreground: 'rgb(var(--mu-rgb) / <alpha-value>)',
        },
        card: {
          DEFAULT: 'rgb(var(--surf-rgb) / <alpha-value>)',
          foreground: 'rgb(var(--tx-rgb) / <alpha-value>)',
        },
        border: 'rgb(var(--bdr-rgb) / <alpha-value>)',
        input: 'rgb(var(--surf-rgb) / <alpha-value>)',
        ring: 'rgb(var(--pri2-rgb) / <alpha-value>)',
        // ─── Semantic design tokens (3 themes qua data-theme, hỗ trợ đầy đủ opacity modifier) ───
        page: 'rgb(var(--bg-rgb) / <alpha-value>)',
        bg: 'rgb(var(--bg-rgb) / <alpha-value>)',
        side: 'rgb(var(--side-rgb) / <alpha-value>)',
        surf: 'rgb(var(--surf-rgb) / <alpha-value>)',
        act: 'rgb(var(--act-rgb) / <alpha-value>)',
        tx: 'rgb(var(--tx-rgb) / <alpha-value>)',
        mu: 'rgb(var(--mu-rgb) / <alpha-value>)',
        nav: 'rgb(var(--nav-rgb) / <alpha-value>)',
        ic: 'rgb(var(--ic-rgb) / <alpha-value>)',
        pri: 'rgb(var(--pri-rgb) / <alpha-value>)',
        pri2: 'rgb(var(--pri2-rgb) / <alpha-value>)',
        lnk: 'rgb(var(--lnk-rgb) / <alpha-value>)',
        bdg: 'rgb(var(--bdg-rgb) / <alpha-value>)',
        ok: 'rgb(var(--ok-rgb) / <alpha-value>)',
        okbg: 'rgb(var(--okbg-rgb) / <alpha-value>)',
        ok2: 'rgb(var(--ok2-rgb) / <alpha-value>)',
        wn: 'rgb(var(--wn-rgb) / <alpha-value>)',
        dgr: 'rgb(var(--dgr-rgb) / <alpha-value>)',
        dgrbg: 'var(--dgrbg)',
        bdr: 'rgb(var(--bdr-rgb) / <alpha-value>)',
        bdr2: 'rgb(var(--bdr2-rgb) / <alpha-value>)',
        bdr3: 'rgb(var(--bdr3-rgb) / <alpha-value>)',
      },
      borderRadius: {
        DEFAULT: 'var(--radius)',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 4px var(--sh), 0 0 0 1px var(--bdr)',
        modal: '0 8px 32px var(--sh), 0 0 0 1px var(--bdr)',
        dropdown: '0 4px 16px var(--sh), 0 0 0 1px var(--bdr)',
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
};
