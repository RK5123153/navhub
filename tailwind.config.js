/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // 语义色走 CSS 变量：深色模式下只需切换变量，不必在每个组件里写 dark: 分支。
        ink: {
          DEFAULT: 'var(--ink)',
          secondary: 'var(--ink-secondary)',
          tertiary: 'var(--ink-tertiary)',
          // 压在 butter/coral 等强调色上时必须用固定深色，否则深色模式会看不清。
          fixed: '#241C15',
        },
        cream: {
          DEFAULT: '#FBEFE3',
          fixed: '#FBEFE3',
        },
        surface: 'var(--surface)',
        page: 'var(--page)',
        overlay: 'var(--overlay)',
        butter: '#F4D35E',
        coral: '#E07A5F',
        orange: '#F97316',
        teal: '#1B4B5A',
      },
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans"',
          '"Noto Sans SC"',
          '-apple-system',
          'BlinkMacSystemFont',
          '"PingFang SC"',
          'system-ui',
          'sans-serif',
        ],
        mono: ['"Geist Mono"', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
        serif: ['Newsreader', 'Georgia', '"Times New Roman"', 'serif'],
      },
      borderRadius: {
        sm: '0.25rem',
        DEFAULT: '0.5rem',
        md: '0.5rem',
        lg: '0.75rem',
        xl: '1rem',
        '2xl': '1.5rem',
        '3xl': '28px',
        full: '9999px',
      },
      boxShadow: {
        // 新粗野主义的灵魂：无模糊、纯偏移的实心"印章"投影。
        'stamp-sm': '1.5px 1.5px 0 0 var(--stamp-color)',
        stamp: '4px 4px 0 0 var(--stamp-color)',
        'stamp-lg': '6px 6px 0 0 var(--stamp-color)',
        'stamp-xl': '8px 8px 0 0 var(--stamp-color)',
        'stamp-coral': '6px 6px 0 0 #E07A5F',
        'stamp-butter': '8px 8px 0 0 #F4D35E',
        'stamp-none': '0 0 0 0 var(--stamp-color)',
      },
    },
  },
  plugins: [],
};
