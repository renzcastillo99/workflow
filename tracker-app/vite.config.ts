import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// While developing, send the API calls to the local API (npm run dev:api)
const api = { '/.netlify/functions': { target: 'http://localhost:8888', changeOrigin: false, xfwd: true, configure: (p: any) => p.on('proxyReq', (r: any, req: any) => r.setHeader('x-forwarded-host', req.headers.host)) } }

export default defineConfig({
  server: { proxy: api },
  preview: { proxy: api },
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'netlify/**/*.test.ts'] },
})
