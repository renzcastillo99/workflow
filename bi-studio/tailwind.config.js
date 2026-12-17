/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Segoe UI"', 'Inter', 'system-ui', '-apple-system', 'sans-serif'] },
      colors: { pbi: { yellow: '#F2C811', ink: '#252423', mute: '#605E5C', line: '#E1DFDD', chrome: '#F3F2F1', accent: '#0F6CBD' } },
    },
  },
  plugins: [],
};
