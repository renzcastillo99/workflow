import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useData } from '../lib/data'
import { btn2Cls, btnCls, Card, Field, inputCls, Modal, Notice } from '../components/ui'
import type { Profile } from '../lib/types'

const MAX_ADMINS = 5
interface Access { project_id: string; user_id: string }

async function callAdmin(body: Record<string, unknown>) {
  const { data } = await supabase.auth.getSession()
  let res: Response
  try {
    res = await fetch('/.netlify/functions/admin-users', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error('Could not reach the server function. (When running locally, start the app with "netlify dev".)')
  }
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error || `Request failed (${res.status})`)
  return j
}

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
        {shown.length === 0 && <p className="text-sm text-slate-400">No projects match.</p>}
      </div>
      <p className="mt-1 text-xs text-slate-500">{selected.size} project(s) selected. They can only <b>view</b> these (the Excel file stays the place for edits).</p>
    </div>
  )
}

interface Draft { id?: string; email: string; full_name: string; company: string; role: 'admin' | 'user'; is_external: boolean; projects: Set<string> }

export default function UsersTab() {
  const { profile: me } = useAuth()
  const [users, setUsers] = useState<Profile[]>([])
  const [access, setAccess] = useState<Access[]>([])
  const [loading, setLoading] = useState(true)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null)
  const [mErr, setMErr] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [p, a] = await Promise.all([
      supabase.from('profiles').select('*').order('created_at'),
      supabase.from('project_access').select('project_id,user_id'),
    ])
    if (p.error || a.error) setMsg({ kind: 'error', text: (p.error ?? a.error)!.message })
    setUsers((p.data ?? []) as Profile[])
    setAccess((a.data ?? []) as Access[])
    setLoading(false)
  }, [])
  useEffect(() => { void load() }, [load])

  const adminCount = useMemo(() => users.filter((u) => u.role === 'admin' && u.active).length, [users])
  const projCount = (uid: string) => access.filter((a) => a.user_id === uid).length

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null)
    try { await fn(); setMsg({ kind: 'ok', text: ok }); await load() }
    catch (e) { setMsg({ kind: 'error', text: e instanceof Error ? e.message : String(e) }) }
    finally { setBusy(false) }
  }

  function openInvite() { setMErr(''); setDraft({ email: '', full_name: '', company: '', role: 'user', is_external: true, projects: new Set() }) }
  function openEdit(u: Profile) {
    setMErr('')
    setDraft({ id: u.id, email: u.email, full_name: u.full_name ?? '', company: u.company ?? '', role: u.role, is_external: u.is_external,
      projects: new Set(access.filter((a) => a.user_id === u.id).map((a) => a.project_id)) })
  }

  async function saveDraft() {
    if (!draft) return
    setBusy(true); setMErr('')
    try {
      if (!draft.id) {
        await callAdmin({ action: 'invite', email: draft.email, full_name: draft.full_name, company: draft.company, role: draft.role, is_external: draft.is_external, project_ids: [...draft.projects] })
        setMsg({ kind: 'ok', text: `Invitation sent to ${draft.email}. They will get an email to set their password.` })
      } else {
        const { error } = await supabase.from('profiles').update({ full_name: draft.full_name.trim() || null, company: draft.company.trim() || null, role: draft.role, is_external: draft.is_external }).eq('id', draft.id)
        if (error) throw new Error(error.message)
        const before = new Set(access.filter((a) => a.user_id === draft.id).map((a) => a.project_id))
        const add = [...draft.projects].filter((id) => !before.has(id)).map((project_id) => ({ project_id, user_id: draft.id! }))
        const del = [...before].filter((id) => !draft.projects.has(id))
        if (add.length) { const r = await supabase.from('project_access').insert(add); if (r.error) throw new Error(r.error.message) }
        for (const project_id of del) { const r = await supabase.from('project_access').delete().eq('project_id', project_id).eq('user_id', draft.id); if (r.error) throw new Error(r.error.message) }
        setMsg({ kind: 'ok', text: 'Saved.' })
      }
      setDraft(null)
      await load()
    } catch (e) {
      setMErr(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }

  const toggleActive = (u: Profile) =>
    run(() => callAdmin({ action: 'set_active', user_id: u.id, active: !u.active }), u.active ? `${u.email} can no longer sign in.` : `${u.email} is active again.`)
  const resetPw = (u: Profile) =>
    run(async () => { const { error } = await supabase.auth.resetPasswordForEmail(u.email, { redirectTo: window.location.origin }); if (error) throw error }, `Password reset email sent to ${u.email}.`)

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
                <td className="p-1.5">{u.active ? 'Active' : 'Disabled'}</td>
                <td className="p-1.5 text-center">{u.role === 'admin' ? 'all' : projCount(u.id)}</td>
                <td className="whitespace-nowrap p-1.5 text-right">
                  <button className="mr-2 text-navy-mid underline" disabled={busy} onClick={() => openEdit(u)}>Edit</button>
                  <button className="mr-2 text-navy-mid underline" disabled={busy} onClick={() => void resetPw(u)}>Reset password</button>
                  {u.id !== me?.id && <button className={`underline ${u.active ? 'text-red-600' : 'text-emerald-700'}`} disabled={busy} onClick={() => void toggleActive(u)}>{u.active ? 'Disable' : 'Enable'}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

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
            <Field label="Role" hint={`Admins can manage users and upload Excel. Maximum ${MAX_ADMINS} admins.`}>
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
            <button className={btnCls} disabled={busy || (!draft.id && !draft.email.trim())} onClick={() => void saveDraft()}>{busy ? 'Working…' : draft.id ? 'Save' : 'Send invitation'}</button>
          </div>
        </Modal>
      )}
    </Card>
  )
}
