/** @type {import('tailwindcss').Config} */
// a colour from a CSS variable holding "R G B"; the optional second argument is the default opacity variable
const ch = (name, alphaVar) => ({ opacityValue }) => {
  // Tailwind passes var(--tw-*-opacity, 1) when a class has no /NN modifier: that means "use the token's own default alpha"
  const none = opacityValue === undefined || String(opacityValue).startsWith('var(--tw-');
  const alpha = none ? (alphaVar ? `var(${alphaVar})` : opacityValue === undefined ? '1' : opacityValue) : opacityValue;
  return `rgb(var(--${name}) / ${alpha})`;
};

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['"Inter var"', 'Inter', '"Segoe UI Variable Text"', '"Segoe UI"', 'system-ui', '-apple-system', 'Roboto', 'sans-serif'] },
      colors: {
        // every colour is a CSS variable (see index.css) so one attribute on <html> swaps light and dark
        paper: { DEFAULT: ch('paper'), deep: ch('paper-deep') },
        surface: ch('surface'),
        hi: ch('hi'),
        ink: ch('ink'),
        mute: ch('mute'),
        line: ch('line', '--line-a'),
        chrome: ch('chrome', '--chrome-a'),
        accent: { DEFAULT: ch('accent'), hover: ch('accent-hover'), soft: ch('accent-soft'), ring: ch('accent-ring'), fg: ch('accent-fg') },
        danger: ch('danger'),
        warn: ch('warn'),
        good: ch('good'),
        sun: ch('sun'),
        mint: ch('mint'),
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
