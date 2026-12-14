import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, ApiError, inviteTokenFromUrl } from './api'
import type { Profile } from './types'

interface ServerStatus { configured: boolean; needs_setup: boolean; setup_enabled: boolean; recovery_enabled?: boolean }

interface AuthCtx {
  loading: boolean
  server: ServerStatus | null
  profile: Profile | null
  /** token from an invite / password link; the user must choose a password */
  inviteToken: string | null
  signIn: (email: string, password: string) => Promise<void>
  firstSetup: (v: { setup_key: string; email: string; full_name: string; password: string }) => Promise<void>
  acceptInvite: (password: string, full_name?: string) => Promise<void>
  resetPassword: (v: { email: string; recovery_key: string; password: string }) => Promise<void>
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthCtx | null>(null)
export const useAuth = () => {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth outside AuthProvider')
  return c
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [server, setServer] = useState<ServerStatus | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [inviteToken, setInviteToken] = useState<string | null>(inviteTokenFromUrl)

  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const s = await api<ServerStatus>('status')
        if (!live) return
        setServer(s)
        if (s.configured && !s.needs_setup) {
          try {
            const me = await api<{ profile: Profile }>('me')
            if (live) setProfile(me.profile)
          } catch (e) {
            if (!(e instanceof ApiError && e.status === 401)) throw e
          }
        }
      } catch {
        if (live) setServer({ configured: false, needs_setup: false, setup_enabled: false })
      } finally {
        if (live) setLoading(false)
      }
    })()
    return () => { live = false }
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const r = await api<{ profile: Profile }>('login', { email, password })
    setProfile(r.profile)
  }, [])
  const firstSetup = useCallback(async (v: { setup_key: string; email: string; full_name: string; password: string }) => {
    const r = await api<{ profile: Profile }>('setup', v)
    setServer((s) => (s ? { ...s, needs_setup: false } : s))
    setProfile(r.profile)
  }, [])
  const acceptInvite = useCallback(async (password: string, full_name?: string) => {
    const r = await api<{ profile: Profile }>('accept', { token: inviteToken, password, full_name })
    setProfile(r.profile)
    setInviteToken(null)
    window.history.replaceState(null, '', window.location.pathname)
  }, [inviteToken])
  const resetPassword = useCallback(async (v: { email: string; recovery_key: string; password: string }) => {
    const r = await api<{ profile: Profile }>('reset_password', v)
    setProfile(r.profile)
  }, [])
  const signOut = useCallback(async () => {
    await api('logout').catch(() => undefined)
    setProfile(null)
  }, [])

  return <Ctx.Provider value={{ loading, server, profile, inviteToken, signIn, firstSetup, acceptInvite, resetPassword, signOut }}>{children}</Ctx.Provider>
}
