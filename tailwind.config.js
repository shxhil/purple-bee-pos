import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    path.join(__dirname, 'index.html'),
    path.join(__dirname, 'src/**/*.{js,ts,jsx,tsx}')
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Plus Jakarta Sans', 'Inter', 'system-ui', '-apple-system', 'sans-serif']
      },
      colors: {
        // POPSPOT primary ink/neutral scale (mapped to existing plum tokens)
        plum: {
          50: '#fafafa',
          100: '#f1f1f1',
          200: '#e2e2e2',
          300: '#c4c4c4',
          400: '#8a8a8a',
          500: '#5c5c5c',
          600: '#333333',
          700: '#141414',
          800: '#0a0a0a',
          900: '#050505',
          950: '#000000'
        },
        // POPSPOT signature gold → warm amber halftone scale
        honey: {
          50: '#fffbe6',
          100: '#fff3b0',
          200: '#ffe566',
          300: '#ffd426',
          400: '#ffbf00',
          500: '#f59e0b',
          600: '#d97706',
          700: '#b45309',
          800: '#92400e',
          900: '#78350f'
        }
      }
    }
  },
  plugins: []
}