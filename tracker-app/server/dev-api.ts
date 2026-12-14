// Local stand-in for the Netlify Function, so you can run the whole app on your laptop:
//   npm run dev:api     (this file, port 8888)      +      npm run dev   (the website)
// Same code as production (netlify/lib/handler.ts); data is kept in .dev-data.json.
import { createServer } from 'node:http'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { handle } from '../netlify/lib/handler'
import type { Store } from '../netlify/lib/store'

const FILE = process.env.DEV_DATA_FILE ?? '.dev-data.json'
const PORT = Number(process.env.PORT ?? 8888)
const mem: Record<string, string> = process.env.DEV_MEMORY_ONLY === '1' || !existsSync(FILE) ? {} : JSON.parse(readFileSync(FILE, 'utf8'))
const store: Store = {
  get: async <T,>(k: string) => (k in mem ? (JSON.parse(mem[k]) as T) : null),
  set: async (k, v) => {
    mem[k] = JSON.stringify(v)
    if (process.env.DEV_MEMORY_ONLY !== '1') writeFileSync(FILE, JSON.stringify(mem))
  },
}
const env = {
  SESSION_SECRET: process.env.SESSION_SECRET ?? 'dev-only-secret-change-me-1234567890',
  SETUP_KEY: process.env.SETUP_KEY ?? 'dev-setup',
  RECOVERY_KEY: process.env.RECOVERY_KEY,
  SITE_URL: process.env.SITE_URL,
}

createServer(async (req, res) => {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  const host = req.headers.host ?? `localhost:${PORT}`
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
  // The browser talks to the Vite server (which proxies here); present the browser's own origin to the handler.
  const origin = (req.headers['x-forwarded-host'] as string | undefined) ?? host
  const r = new Request(`http://${origin}${req.url}`, { method: req.method, headers, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks) })
  const out = await handle(r, store, env)
  const setCookies = out.headers.getSetCookie()
  res.writeHead(out.status, { ...Object.fromEntries(out.headers), ...(setCookies.length ? { 'set-cookie': setCookies } : {}) })
  res.end(Buffer.from(await out.arrayBuffer()))
}).listen(PORT, () => console.log(`API on http://localhost:${PORT}  (first-time setup key: ${env.SETUP_KEY})`))
