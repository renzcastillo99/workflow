import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../lib/auth'
import { api } from '../lib/api'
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
  const { signIn } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [forgot, setForgot] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      await signIn(email.trim(), password)
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x))
      setBusy(false)
    }
  }
  if (forgot) return <ForgotPassword initialEmail={email} onBack={() => setForgot(false)} />
  return (
    <Shell>
      {err && <Notice kind="error">{err}</Notice>}
      <form onSubmit={submit}>
        <Field label="Email"><input className={inputCls} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input className={inputCls} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <button className={`${btnCls} w-full`} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="mt-3 text-sm"><button type="button" className="text-navy-mid underline" onClick={() => setForgot(true)}>Forgot password?</button></p>
      <p className="mt-2 text-xs text-slate-500">Access is by invitation only.</p>
    </Shell>
  )
}

/**
 * Forgot password. Needs the recovery key from the Netlify settings (RECOVERY_KEY, or SETUP_KEY),
 * so it is meant for the site owner. Other people ask an admin for a new sign-in link.
 */
function ForgotPassword({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const { resetPassword, server } = useAuth()
  const [v, setV] = useState({ email: initialEmail, recovery_key: '', password: '', again: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault()
    setErr('')
    if (v.password !== v.again) return setErr('The two passwords are not the same.')
    setBusy(true)
    try {
      await resetPassword({ email: v.email.trim(), recovery_key: v.recovery_key, password: v.password })
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x))
      setBusy(false)
    }
  }
  return (
    <Shell>
      <p className="mb-3 text-sm font-semibold">Reset your password</p>
      {server && server.recovery_enabled === false && (
        <Notice kind="info">Not switched on yet. In Netlify add an environment variable <code>RECOVERY_KEY</code> (any secret word), redeploy, then come back here.</Notice>
      )}
      {err && <Notice kind="error">{err}</Notice>}
      <form onSubmit={submit}>
        <Field label="Email"><input className={inputCls} type="email" autoComplete="username" required value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <Field label="Recovery key" hint="The RECOVERY_KEY (or SETUP_KEY) value in your Netlify settings."><input className={inputCls} type="password" required value={v.recovery_key} onChange={(e) => setV({ ...v, recovery_key: e.target.value })} /></Field>
        <Field label="New password" hint="At least 8 characters."><input className={inputCls} type="password" autoComplete="new-password" required value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>
        <Field label="New password again"><input className={inputCls} type="password" autoComplete="new-password" required value={v.again} onChange={(e) => setV({ ...v, again: e.target.value })} /></Field>
        <button className={`${btnCls} w-full`} disabled={busy}>{busy ? 'Saving…' : 'Set new password'}</button>
      </form>
      <p className="mt-3 text-sm"><button type="button" className="text-navy-mid underline" onClick={onBack}>Back to sign in</button></p>
      <p className="mt-2 text-xs text-slate-500">Don't have the key? Ask an admin to send you a new sign-in link (Admin → Users &amp; access).</p>
    </Shell>
  )
}

/** Opened from the link an admin sent: choose a password (new account or password reset). */
export function SetPassword() {
  const { acceptInvite, inviteToken } = useAuth()
  const [who, setWho] = useState<{ email: string; full_name: string | null } | null | 'bad'>(null)
  const [name, setName] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<{ email: string; full_name: string | null }>('invite_info', { token: inviteToken })
      .then((r) => { setWho(r); setName(r.full_name ?? '') })
      .catch(() => setWho('bad'))
  }, [inviteToken])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (pw.length < 8) return setErr('Use at least 8 characters.')
    if (pw !== pw2) return setErr('The two passwords do not match.')
    setBusy(true)
    setErr('')
    try {
      await acceptInvite(pw, name.trim())
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x))
      setBusy(false)
    }
  }
  if (who === null) return <Shell><p className="text-sm text-slate-500">Checking your link…</p></Shell>
  if (who === 'bad') {
    return (
      <Shell>
        <Notice kind="error">This link is invalid or has expired. Ask an admin to send you a new one.</Notice>
        <a className="text-sm text-navy-mid underline" href={window.location.pathname}>Go to sign in</a>
      </Shell>
    )
  }
  return (
    <Shell>
      <p className="mb-3 text-sm">Welcome! Choose a password for <b>{who.email}</b>.</p>
      {err && <Notice kind="error">{err}</Notice>}
      <form onSubmit={submit}>
        {!who.full_name && <Field label="Your name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>}
        <Field label="New password" hint="At least 8 characters."><input className={inputCls} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <Field label="Repeat password"><input className={inputCls} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
        <button className={`${btnCls} w-full`} disabled={busy}>{busy ? 'Saving…' : 'Save password and continue'}</button>
      </form>
    </Shell>
  )
}

/** Shown only once, on a brand-new site with no users yet. */
export function FirstSetup() {
  const { firstSetup, server } = useAuth()
  const [v, setV] = useState({ setup_key: '', full_name: '', email: '', password: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setErr('')
    try {
      await firstSetup({ ...v, email: v.email.trim() })
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x))
      setBusy(false)
    }
  }
  return (
    <Shell>
      <p className="mb-3 text-sm">First-time setup: create the first admin account.</p>
      {!server?.setup_enabled && (
        <Notice kind="info">In Netlify, add an environment variable <code>SETUP_KEY</code> (any secret word), redeploy, then come back here.</Notice>
      )}
      {err && <Notice kind="error">{err}</Notice>}
      <form onSubmit={submit}>
        <Field label="Setup key" hint="The SETUP_KEY value from Netlify."><input className={inputCls} type="password" value={v.setup_key} onChange={(e) => setV({ ...v, setup_key: e.target.value })} /></Field>
        <Field label="Your name"><input className={inputCls} value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} /></Field>
        <Field label="Email"><input className={inputCls} type="email" autoComplete="username" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
        <Field label="Password" hint="At least 8 characters."><input className={inputCls} type="password" autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>
        <button className={`${btnCls} w-full`} disabled={busy}>{busy ? 'Creating…' : 'Create admin account'}</button>
      </form>
    </Shell>
  )
}

export function NoAccess() {
  const { signOut } = useAuth()
  return (
    <Shell>
      <Notice kind="error">Your access is disabled. Please contact one of the admins.</Notice>
      <button className={btnCls} onClick={() => void signOut()}>Sign out</button>
    </Shell>
  )
}

export function SetupNeeded() {
  return (
    <Shell>
      <Notice kind="info">
        The server is not set up yet. In Netlify, add the environment variable <code>SESSION_SECRET</code> (a long random text, at least
        16 characters) and redeploy. If you are running locally, start the API too (see the README).
      </Notice>
    </Shell>
  )
}
