/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: { navy: { DEFAULT: '#1F3A5F', dark: '#152A45', mid: '#34607F' } },
      fontFamily: { sans: ['Calibri', 'Carlito', 'system-ui', 'Segoe UI', 'sans-serif'] },
    },
  },
  plugins: [],
}
