/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Inter var"', 'Inter', '"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', '-apple-system', 'Roboto', 'sans-serif'] },
      colors: {
        // warm paper, soft ink, one friendly indigo, a little sunshine
        paper: { DEFAULT: '#FBF8F3', deep: '#F2EDE4' },
        ink: '#2B2A33',
        mute: '#6F6B7B',
        line: 'rgba(80,70,110,.13)',
        chrome: 'rgba(120,110,160,.09)',
        accent: { DEFAULT: '#5B5BD6', hover: '#4B4BC4', soft: '#EEEEFC', ring: '#C9C9F3' },
        sun: '#FFC857',
        mint: '#2FB4A3',
      },
      borderRadius: { DEFAULT: '8px', md: '10px', lg: '14px', xl: '18px', '2xl': '24px' },
      boxShadow: {
        card: '0 1px 2px rgba(60,50,90,.05), 0 6px 18px rgba(60,50,90,.06)',
        lift: '0 2px 4px rgba(60,50,90,.06), 0 14px 34px rgba(60,50,90,.12)',
        pop: '0 10px 40px rgba(40,30,80,.22)',
      },
    },
  },
  plugins: [],
};
