import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const isConfigured = Boolean(url && key)

// Read BEFORE the client consumes the URL: invite / password-reset emails arrive as #...&type=invite
export const arrivedViaLink: 'invite' | 'recovery' | null = (() => {
  const m = /[#&?]type=(invite|recovery)/.exec(window.location.hash + window.location.search)
  return m ? (m[1] as 'invite' | 'recovery') : null
})()

export const supabase = createClient(url ?? 'http://localhost:54321', key ?? 'missing-key')
