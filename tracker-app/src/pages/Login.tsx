import { useState, type FormEvent } from 'react'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { btnCls, Field, inputCls, Notice } from '../components/ui'

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-6 shadow">
        <h1 className="mb-1 text-xl font-bold text-navy">Document Tracker</h1>
        <p className="mb-4 text-sm text-slate-500">Document submission &amp; response monitoring</p>
        {children}
      </div>
    </div>
  )
}

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) setMsg({ kind: 'error', text: error.message === 'Invalid login credentials' ? 'Wrong email or password.' : error.message })
    setBusy(false)
  }
  async function forgot() {
    if (!email.trim()) return setMsg({ kind: 'error', text: 'Type your email first, then click "Forgot password".' })
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin })
    setMsg(error ? { kind: 'error', text: error.message } : { kind: 'ok', text: 'If that email has an account, a reset link is on its way.' })
  }
  return (
    <Shell>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <form onSubmit={submit}>
        <Field label="Email"><input className={inputCls} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input className={inputCls} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <button className={`${btnCls} w-full`} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <button onClick={forgot} className="mt-3 text-sm text-navy-mid underline">Forgot password?</button>
      <p className="mt-4 text-xs text-slate-500">Access is by invitation only. Ask an admin if you need an account.</p>
    </Shell>
  )
}

export function SetPassword() {
  const { finishLink, linkMode } = useAuth()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (pw.length < 8) return setErr('Use at least 8 characters.')
    if (pw !== pw2) return setErr('The two passwords do not match.')
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) setErr(error.message)
    else finishLink()
  }
  return (
    <Shell>
      <p className="mb-3 text-sm">{linkMode === 'invite' ? 'Welcome! Choose a password for your account.' : 'Choose a new password.'}</p>
      {err && <Notice kind="error">{err}</Notice>}
      <form onSubmit={submit}>
        <Field label="New password"><input className={inputCls} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Field label="Repeat password"><input className={inputCls} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
        <button className={`${btnCls} w-full`} disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>
    </Shell>
  )
}

export function NoAccess({ missingProfile }: { missingProfile: boolean }) {
  const { signOut } = useAuth()
  return (
    <Shell>
      <Notice kind="error">
        {missingProfile ? 'Your account is not set up yet.' : 'Your access is disabled.'} Please contact one of the admins.
      </Notice>
      <button className={btnCls} onClick={() => void signOut()}>Sign out</button>
    </Shell>
  )
}

export function SetupNeeded() {
  return (
    <Shell>
      <Notice kind="info">
        The app is not connected to its database yet. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (see
        <code> .env.example</code>) and redeploy.
      </Notice>
    </Shell>
  )
}
