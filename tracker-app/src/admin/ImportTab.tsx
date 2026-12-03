import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { parseTrackerFile, type ImportPayload } from '../lib/excel'
import { useData } from '../lib/data'
import { fmtDateTime } from '../lib/format'
import { btn2Cls, btnCls, Card, Notice } from '../components/ui'
import type { ImportLog } from '../lib/types'

interface Preview { added: number; updated: number; removed: number; status_changes: number; new_projects: number; total: number; first_load: boolean }

export default function ImportTab() {
  const { reload, lastImport } = useData()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [payload, setPayload] = useState<ImportPayload | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [history, setHistory] = useState<ImportLog[]>([])

  useEffect(() => {
    api<{ imports: ImportLog[] }>('imports').then((r) => setHistory(r.imports)).catch(() => undefined)
  }, [lastImport])

  function clear() {
    setPayload(null); setErrors([]); setWarnings([]); setPreview(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  async function pick(file: File | undefined) {
    if (!file) return
    clear(); setDone(null); setBusy(true)
    try {
      const res = await parseTrackerFile(await file.arrayBuffer(), file.name)
      setWarnings(res.warnings)
      if (res.errors.length) return setErrors(res.errors)
      const data = await api<Preview & { ok: boolean; errors?: string[] }>('import', { payload: res.payload, dry_run: true })
      if (!data.ok) return setErrors(data.errors ?? ['The file could not be imported.'])
      setPayload(res.payload)
      setPreview(data)
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)])
    } finally {
      setBusy(false)
    }
  }

  async function apply() {
    if (!payload) return
    setBusy(true)
    let data: { ok: boolean; errors?: string[]; added: number; updated: number; removed: number; status_changes: number }
    try {
      data = await api('import', { payload, dry_run: false })
    } catch (e) {
      setBusy(false)
      return setErrors([e instanceof Error ? e.message : String(e)])
    }
    setBusy(false)
    if (!data.ok) return setErrors(data.errors ?? ['The file could not be imported.'])
    setDone(`Done. ${data.added} added, ${data.updated} changed, ${data.removed} removed, ${data.status_changes} status changes recorded.`)
    clear()
    await reload()
  }

  return (
    <div className="space-y-4">
      <Card title="Update the web app from the Excel tracker">
        <ol className="mb-3 list-decimal pl-5 text-sm text-slate-600">
          <li>Owners keep updating the Excel tracker as usual (Excel stays the source of truth).</li>
          <li>Choose the updated <b>.xlsx</b> file below. You will see a preview first; nothing changes until you confirm.</li>
          <li>Everyone sees the new data right away. Status changes since the last upload are added to each document's history.</li>
        </ol>
        {done && <Notice kind="ok">{done}</Notice>}
        {errors.length > 0 && (
          <Notice kind="error">
            <b>This file was not imported ({errors.length} problem{errors.length > 1 ? 's' : ''}). Fix the Excel file and try again:</b>
            <ul className="mt-1 list-disc pl-5">{errors.slice(0, 30).map((e, i) => <li key={i}>{e}</li>)}</ul>
            {errors.length > 30 && <p>…and {errors.length - 30} more.</p>}
          </Notice>
        )}
        <input ref={fileRef} type="file" accept=".xlsx" disabled={busy} className="block text-sm" onChange={(e) => void pick(e.target.files?.[0])} />
        {busy && <p className="mt-2 text-sm text-slate-500">Working…</p>}

        {preview && payload && (
          <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-3">
            <h4 className="mb-2 text-sm font-bold text-navy">Preview — {payload.file_name}</h4>
            {preview.first_load && <Notice kind="info">First upload: this becomes the starting point. No status history is created for it.</Notice>}
            <ul className="mb-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
              {([['Rows in file', preview.total], ['New', preview.added], ['Changed', preview.updated], ['Removed', preview.removed], ['Status changes', preview.status_changes]] as [string, number][]).map(([k, v]) => (
                <li key={k} className="rounded bg-white p-2 text-center shadow-sm"><div className="text-2xl font-bold text-navy">{v}</div><div className="text-xs text-slate-500">{k}</div></li>
              ))}
            </ul>
            {preview.new_projects > 0 && <p className="mb-2 text-sm text-amber-700">{preview.new_projects} new project(s) will be created. Remember to give users access to them.</p>}
            {preview.removed > 0 && <p className="mb-2 text-sm text-amber-700">⚠ {preview.removed} document(s) are in the app but no longer in the file; they will be removed (and their history).</p>}
            <div className="flex gap-2">
              <button className={btnCls} disabled={busy} onClick={() => void apply()}>Confirm &amp; update the app</button>
              <button className={btn2Cls} disabled={busy} onClick={clear}>Cancel</button>
            </div>
          </div>
        )}
        {warnings.length > 0 && (
          <details className="mt-3 text-sm text-amber-800"><summary>{warnings.length} note(s)</summary>
            <ul className="list-disc pl-5">{warnings.slice(0, 20).map((w, i) => <li key={i}>{w}</li>)}</ul></details>
        )}
      </Card>

      <Card title="Upload history">
        <table className="w-full text-xs">
          <thead><tr className="bg-slate-100 text-left"><th className="p-1">When</th><th className="p-1">By</th><th className="p-1">File</th><th className="p-1">Rows</th><th className="p-1">New</th><th className="p-1">Changed</th><th className="p-1">Removed</th><th className="p-1">Status changes</th></tr></thead>
          <tbody>
            {history.length === 0 && <tr><td colSpan={8} className="p-3 text-center text-slate-400">No uploads yet.</td></tr>}
            {history.map((h) => (
              <tr key={h.id} className="border-b"><td className="p-1">{fmtDateTime(h.imported_at)}</td><td className="p-1">{h.imported_by_name}</td><td className="p-1">{h.file_name}</td>
                <td className="p-1">{h.total_rows}</td><td className="p-1">{h.added}</td><td className="p-1">{h.updated}</td><td className="p-1">{h.removed}</td><td className="p-1">{h.status_changes}</td></tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
