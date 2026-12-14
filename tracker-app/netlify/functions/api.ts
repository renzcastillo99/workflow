// Netlify Function: POST /.netlify/functions/api
// Storage = Netlify Blobs (built into every Netlify site, nothing else to set up).
import { getStore } from '@netlify/blobs'
import { handle } from '../lib/handler'
import type { Store } from '../lib/store'

export default async (req: Request): Promise<Response> => {
  const blobs = getStore({ name: 'tracker', consistency: 'strong' })
  const store: Store = {
    get: async <T,>(key: string) => ((await blobs.get(key, { type: 'json' })) as T | null) ?? null,
    set: async (key, value) => { await blobs.setJSON(key, value) },
  }
  return handle(req, store, {
    SESSION_SECRET: process.env.SESSION_SECRET,
    SETUP_KEY: process.env.SETUP_KEY,
    RECOVERY_KEY: process.env.RECOVERY_KEY,
    SITE_URL: process.env.SITE_URL,
  })
}
