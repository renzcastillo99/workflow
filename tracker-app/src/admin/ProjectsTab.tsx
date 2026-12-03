import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useData } from '../lib/data'
import { btn2Cls, btnCls, Card, Field, inputCls, Modal, Notice } from '../components/ui'
import type { Project } from '../lib/types'

interface Draft { id?: string; name: string; code: string; client: string; category: Project['category']; excel_url: string; folder_url: string; external_visible: boolean }
const blank: Draft = { name: '', code: '', client: '', category: 'ACTIVE', excel_url: '', folder_url: '', external_visible: false }

export default function ProjectsTab() {
  const { projects, links, reload, all } = useData()
  const [edit, setEdit] = useState<Draft | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const count = (id: string) => all.filter((d) => d.project_id === id).length

  function open(p?: Project) {
    setErr('')
    if (!p) return setEdit({ ...blank })
    const l = links.get(p.id)
    setEdit({ id: p.id, name: p.name, code: p.code ?? '', client: p.client ?? '', category: p.category, excel_url: l?.excel_url ?? '', folder_url: l?.folder_url ?? '', external_visible: l?.external_visible ?? false })
  }

  async function save() {
    if (!edit) return
    const name = edit.name.trim()
    if (!name) return setErr('Project name is required.')
    for (const u of [edit.excel_url, edit.folder_url]) if (u.trim() && !/^https?:\/\//i.test(u.trim())) return setErr('Links must start with https://')
    setBusy(true); setErr('')
    const row = { name, code: edit.code.trim() || null, client: edit.client.trim() || null, category: edit.category }
    let id = edit.id
    if (id) {
      const { error } = await supabase.from('projects').update(row).eq('id', id)
      if (error) { setBusy(false); return setErr(error.message) }
    } else {
      const { data, error } = await supabase.from('projects').insert(row).select('id').single()
      if (error || !data) { setBusy(false); return setErr(error?.message ?? 'Could not create the project.') }
      id = data.id as string
    }
    const excel = edit.excel_url.trim() || null, folder = edit.folder_url.trim() || null
    const { error: le } = excel || folder || edit.external_visible
      ? await supabase.from('project_links').upsert({ project_id: id, excel_url: excel, folder_url: folder, external_visible: edit.external_visible })
      : await supabase.from('project_links').delete().eq('project_id', id)
    setBusy(false)
    if (le) return setErr(le.message)
    setEdit(null)
    await reload()
  }

  async function remove(p: Project) {
    if (!window.confirm(`Delete "${p.name}"? This only works if it has no documents.`)) return
    const { error } = await supabase.from('projects').delete().eq('id', p.id)
    if (error) return window.alert(/foreign key|violates/i.test(error.message) ? 'This project still has documents. Remove them from the Excel file and upload again first.' : error.message)
    await reload()
  }

  return (
    <Card title="Projects, and the links to each project's Excel file and folder">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm text-slate-600">Projects are also created / updated automatically from the Excel file's Projects tab. Links are added here.</p>
        <button className={btnCls} onClick={() => open()}>+ Add project</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="bg-navy text-left text-white"><th className="p-1.5">Project</th><th className="p-1.5">Code</th><th className="p-1.5">Client</th><th className="p-1.5">Category</th><th className="p-1.5">Docs</th><th className="p-1.5">Excel link</th><th className="p-1.5">Folder link</th><th className="p-1.5">External can see links</th><th /></tr></thead>
          <tbody>
            {projects.map((p) => {
              const l = links.get(p.id)
              return (
                <tr key={p.id} className="border-b hover:bg-slate-50">
                  <td className="p-1.5">{p.name}</td><td className="p-1.5">{p.code}</td><td className="p-1.5">{p.client}</td><td className="p-1.5">{p.category}</td>
                  <td className="p-1.5 text-center">{count(p.id)}</td>
                  <td className="p-1.5">{l?.excel_url ? '✓' : '—'}</td><td className="p-1.5">{l?.folder_url ? '✓' : '—'}</td>
                  <td className="p-1.5">{l?.external_visible ? 'Yes' : 'No'}</td>
                  <td className="whitespace-nowrap p-1.5 text-right">
                    <button className="mr-2 text-navy-mid underline" onClick={() => open(p)}>Edit</button>
                    <button className="text-red-600 underline" onClick={() => void remove(p)}>Delete</button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {edit && (
        <Modal title={edit.id ? 'Edit project' : 'Add project'} onClose={() => setEdit(null)}>
          {err && <Notice kind="error">{err}</Notice>}
          <Field label="Project name *"><input className={inputCls} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Project code"><input className={inputCls} value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field>
            <Field label="Category">
              <select className={inputCls} value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value as Project['category'] })}>
                <option>ACTIVE</option><option>INACTIVE</option><option>SPARES</option>
              </select>
            </Field>
          </div>
          <Field label="Client"><input className={inputCls} value={edit.client} onChange={(e) => setEdit({ ...edit, client: e.target.value })} /></Field>
          <Field label="Link to the Excel file (OneDrive / SharePoint)"><input className={inputCls} placeholder="https://…" value={edit.excel_url} onChange={(e) => setEdit({ ...edit, excel_url: e.target.value })} /></Field>
          <Field label="Link to the project folder"><input className={inputCls} placeholder="https://…" value={edit.folder_url} onChange={(e) => setEdit({ ...edit, folder_url: e.target.value })} /></Field>
          <label className="mb-3 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={edit.external_visible} onChange={(e) => setEdit({ ...edit, external_visible: e.target.checked })} />
            <span>Show these links to <b>external</b> users too<br /><span className="text-xs text-slate-500">Internal users with access always see them. A link only opens for people who also have access in OneDrive / SharePoint. A shared Excel file may contain other projects' data, so think before sharing it with externals.</span></span>
          </label>
          <div className="flex justify-end gap-2"><button className={btn2Cls} onClick={() => setEdit(null)}>Cancel</button><button className={btnCls} disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button></div>
        </Modal>
      )}
    </Card>
  )
}
