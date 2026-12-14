import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useData } from '../lib/data'
import { btn2Cls, btnCls, Card, Field, inputCls, Modal, Notice } from '../components/ui'
import type { Profile } from '../lib/types'

const MAX_ADMINS = 5
type UserRow = Profile & { projects: string[] }

function ProjectPicker({ selected, onChange }: { selected: Set<string>; onChange: (s: Set<string>) => void }) {
  const { projects } = useData()
  const [q, setQ] = useState('')
  const shown = projects.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()) || (p.client ?? '').toLowerCase().includes(q.toLowerCase()))
  const toggle = (id: string) => { const n = new Set(selected); if (n.has(id)) n.delete(id); else n.add(id); onChange(n) }
  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <input className={inputCls} placeholder="Search projects…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className={btn2Cls} onClick={() => onChange(new Set([...selected, ...shown.map((p) => p.id)]))}>All shown</button>
        <button type="button" className={btn2Cls} onClick={() => onChange(new Set([...selected].filter((id) => !shown.some((p) => p.id === id))))}>None</button>
      </div>
      <div className="max-h-56 overflow-y-auto rounded border border-slate-200 p-2">
        {shown.map((p) => (
          <label key={p.id} className="flex items-start gap-2 py-0.5 text-sm">
            <input type="checkbox" className="mt-1" checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
            <span>{p.name}{p.client ? <span className="text-xs text-slate-500"> — {p.client}</span> : null}</span>
          </label>
        ))}
        {projects.length === 0 && <p className="text-sm text-slate-400">No projects yet. Create the tracker first (Admin → Create tracker), then give access.</p>}
        {projects.length > 0 && shown.length === 0 && <p className="text-sm text-slate-400">No projects match.</p>}
      </div>
      <p className="mt-1 text-xs text-slate-500">{selected.size} project(s) selected. They can only <b>view</b> these (the folder stays the place for changes).</p>
    </div>
  )
}

interface Draft { id?: string; email: string; full_name: string; company: string; role: 'admin' | 'user'; is_external: boolean; projects: Set<string> }
interface LinkInfo { email: string; link: string; days: number; kind: 'invite' | 'reset' }

/** The app sends no email by itself: the admin copies this link (or opens an email draft) and sends it. */
function LinkModal({ info, onClose }: { info: LinkInfo; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const subject = info.kind === 'invite' ? 'Your access to the Document Tracker' : 'Set a new password for the Document Tracker'
  const text = `Hello,\n\n${info.kind === 'invite' ? 'You have been given access to the Document Tracker.' : 'Here is your link to set a new password for the Document Tracker.'} Open this link to choose your password:\n\n${info.link}\n\nThe link works for ${info.days} days and only once.`
  return (
    <Modal title={info.kind === 'invite' ? `Invitation ready for ${info.email}` : `New sign-in link for ${info.email}`} onClose={onClose}>
      <Notice kind="info">Nothing is emailed automatically. Send this link to <b>{info.email}</b> yourself. It works for {info.days} days and only once. <b>Anyone with the link can set the password, so send it only to that person.</b></Notice>
      <textarea readOnly className={`${inputCls} h-20 font-mono text-xs`} value={info.link} onFocus={(e) => e.currentTarget.select()} />
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button className={btn2Cls} onClick={() => { void navigator.clipboard?.writeText(info.link).then(() => setCopied(true)) }}>{copied ? 'Copied ✓' : 'Copy link'}</button>
        <a className={btn2Cls} href={`mailto:${info.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`}>Open email draft</a>
        <button className={btnCls} onClick={onClose}>Done</button>
      </div>
    </Modal>
  )
}

export default function UsersTab() {
  const { profile: me } = useAuth()
  const [users, setUsers] = useState<UserRow[]>([])
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [linkInfo, setLinkInfo] = useState<LinkInfo | null>(null)
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const [mErr, setMErr] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await api<{ users: UserRow[] }>('users')
      setUsers(r.users)
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    }
    setLoading(false)
  }, [])
  useEffect(() => { void load() }, [load])

  const adminCount = useMemo(() => users.filter((u) => u.role === 'admin' && u.active).length, [users])

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null)
    try { await fn(); if (ok) setMsg({ kind: 'ok', text: ok }); await load() }
    catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }) }
    finally { setBusy(false) }
  }

  function openInvite() { setMErr(''); setDraft({ email: '', full_name: '', company: '', role: 'user', is_external: true, projects: new Set() }) }
  function openEdit(u: UserRow) {
    setMErr('')
    setDraft({ id: u.id, email: u.email, full_name: u.full_name ?? '', company: u.company ?? '', role: u.role, is_external: u.is_external, projects: new Set(u.projects) })
  }

  async function saveDraft() {
    if (!draft) return
    setBusy(true); setMErr('')
    try {
      if (!draft.id) {
        const r = await api<{ link: string; expires_days: number }>('invite', { email: draft.email, full_name: draft.full_name, company: draft.company, role: draft.role, is_external: draft.is_external, project_ids: [...draft.projects] })
        setLinkInfo({ email: draft.email.trim().toLowerCase(), link: r.link, days: r.expires_days, kind: 'invite' })
      } else {
        await api('update_user', { user_id: draft.id, full_name: draft.full_name, company: draft.company, role: draft.role, is_external: draft.is_external, project_ids: [...draft.projects] })
        setMsg({ kind: 'ok', text: 'Saved.' })
      }
      setDraft(null)
      await load()
    } catch (e) {
      setMErr(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  const toggleActive = (u: UserRow) =>
    run(() => api('set_active', { user_id: u.id, active: !u.active }), u.active ? `${u.email} can no longer sign in.` : `${u.email} is active again.`)
  const newLink = (u: UserRow) =>
    run(async () => {
      const r = await api<{ link: string; expires_days: number }>('reset_link', { user_id: u.id })
      setLinkInfo({ email: u.email, link: r.link, days: r.expires_days, kind: u.pending ? 'invite' : 'reset' })
    }, '')

  if (loading) return <p className="p-6 text-slate-500">Loading users…</p>
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-navy">Users &amp; access</h2>
          <p className="text-sm text-slate-600">Admins: <b>{adminCount} of {MAX_ADMINS}</b>. Only admins can invite people and decide which projects each person can see.</p>
        </div>
        <button className={btnCls} onClick={openInvite}>+ Invite user</button>
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="bg-navy text-left text-white"><th className="p-1.5">Name</th><th className="p-1.5">Email</th><th className="p-1.5">Company</th><th className="p-1.5">Role</th><th className="p-1.5">Type</th><th className="p-1.5">Status</th><th className="p-1.5">Projects</th><th /></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={`border-b hover:bg-slate-50 ${u.active ? '' : 'text-slate-400'}`}>
                <td className="p-1.5">{u.full_name}</td><td className="p-1.5">{u.email}</td><td className="p-1.5">{u.company}</td>
                <td className="p-1.5"><span className={`rounded px-1.5 py-0.5 font-semibold ${u.role === 'admin' ? 'bg-navy text-white' : 'bg-slate-200'}`}>{u.role}</span></td>
                <td className="p-1.5">{u.is_external ? 'External' : 'Internal'}</td>
                <td className="p-1.5">{!u.active ? 'Disabled' : u.pending ? 'Invited (no password yet)' : 'Active'}</td>
                <td className="p-1.5 text-center">{u.role === 'admin' ? 'all' : u.projects.length}</td>
                <td className="whitespace-nowrap p-1.5 text-right">
                  <button className="mr-2 text-navy-mid underline" disabled={busy} onClick={() => openEdit(u)}>Edit</button>
                  <button className="mr-2 text-navy-mid underline" disabled={busy} onClick={() => void newLink(u)}>{u.pending ? 'Show invite link' : 'New sign-in link'}</button>
                  {u.id !== me?.id && <button className={`underline ${u.active ? 'text-red-600' : 'text-emerald-700'}`} disabled={busy} onClick={() => void toggleActive(u)}>{u.active ? 'Disable' : 'Enable'}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {linkInfo && <LinkModal info={linkInfo} onClose={() => setLinkInfo(null)} />}
      {draft && (
        <Modal wide title={draft.id ? `Edit ${draft.email}` : 'Invite a user'} onClose={() => setDraft(null)}>
          {mErr && <Notice kind="error">{mErr}</Notice>}
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Field label="Email *"><input className={inputCls} type="email" disabled={Boolean(draft.id)} value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></Field>
            <Field label="Full name"><input className={inputCls} value={draft.full_name} onChange={(e) => setDraft({ ...draft, full_name: e.target.value })} /></Field>
            <Field label="Company"><input className={inputCls} value={draft.company} onChange={(e) => setDraft({ ...draft, company: e.target.value })} /></Field>
            <Field label="Type">
              <select className={inputCls} value={draft.is_external ? 'ext' : 'int'} onChange={(e) => setDraft({ ...draft, is_external: e.target.value === 'ext' })}>
                <option value="ext">External (client, subcontractor…)</option><option value="int">Internal (our team)</option>
              </select>
            </Field>
            <Field label="Role" hint={`Admins can manage users and create the tracker. Maximum ${MAX_ADMINS} admins.`}>
              <select className={inputCls} value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as 'admin' | 'user' })}>
                <option value="user">User (view only)</option><option value="admin">Admin</option>
              </select>
            </Field>
          </div>
          {draft.role === 'admin' ? <Notice kind="info">Admins can see every project.</Notice> : (
            <Field label="Projects this person can view"><ProjectPicker selected={draft.projects} onChange={(s) => setDraft({ ...draft, projects: s })} /></Field>
          )}
          <div className="flex justify-end gap-2">
            <button className={btn2Cls} onClick={() => setDraft(null)}>Cancel</button>
            <button className={btnCls} disabled={busy || (!draft.id && !draft.email.trim())} onClick={() => void saveDraft()}>{busy ? 'Working…' : draft.id ? 'Save' : 'Create invitation'}</button>
          </div>
        </Modal>
      )}
    </Card>
  )
}
