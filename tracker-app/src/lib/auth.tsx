import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { arrivedViaLink, supabase } from './supabase'
import type { Profile } from './types'

interface AuthCtx {
  session: Session | null
  profile: Profile | null
  loading: boolean
  /** set when the user arrived from an invite / password-reset email and must choose a password */
  linkMode: 'invite' | 'recovery' | null
  finishLink: () => void
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthCtx | null>(null)
export const useAuth = () => {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth outside AuthProvider')
  return c
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [linkMode, setLinkMode] = useState<'invite' | 'recovery' | null>(arrivedViaLink)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      if (!data.session) setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      if (event === 'PASSWORD_RECOVERY') setLinkMode('recovery')
      if (!s) {
        setProfile(null)
        setLoading(false)
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  const uid = session?.user.id
  useEffect(() => {
    if (!uid) return
    let live = true
    setLoading(true)
    supabase
      .from('profiles')
      .select('*')
      .eq('id', uid)
      .maybeSingle()
      .then(({ data }) => {
        if (!live) return
        setProfile((data as Profile | null) ?? null)
        setLoading(false)
      })
    return () => {
      live = false
    }
  }, [uid])

  const finishLink = useCallback(() => {
    setLinkMode(null)
    window.history.replaceState(null, '', window.location.pathname)
  }, [])
  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
  }, [])

  return <Ctx.Provider value={{ session, profile, loading, linkMode, finishLink, signOut }}>{children}</Ctx.Provider>
}
