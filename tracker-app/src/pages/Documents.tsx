import { useMemo, useState } from 'react'
import { useData } from '../lib/data'
import { csvCell, fmtDate } from '../lib/format'
import type { DocC } from '../lib/logic'
import FilterBar from '../components/FilterBar'
import DocDrawer from '../components/DocDrawer'
import { btn2Cls, FlagBadge, inputCls } from '../components/ui'
import type { Flag } from '../lib/types'

type Col = { key: string; label: string; get: (d: DocC, project: string) => string | number | null; date?: boolean; wide?: boolean }

const FLAGS: Flag[] = ['OVERDUE', 'Due soon', 'On track', 'Actioned', 'Update status', 'No due date', 'Closed', 'No status']

export default function Documents() {
  const { docs, all, statuses, projectName } = useData()
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('All')
  const [flag, setFlag] = useState('All')
  const [court, setCourt] = useState('All')
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: 'sort_order', dir: 1 })
  const [open, setOpen] = useState<DocC | null>(null)

  // running number in Excel order (the Excel row number would look odd)
  const numberOf = useMemo(() => new Map([...all].sort((a, b) => a.sort_order - b.sort_order).map((d, i) => [d.id, i + 1] as const)), [all])
  const cols: Col[] = useMemo(() => [
    { key: 'sort_order', label: 'No.', get: (d) => numberOf.get(d.id) ?? d.sort_order },
    { key: 'project', label: 'Project', get: (_d, p) => p, wide: true },
    { key: 'doc_ref', label: 'Document Ref. No.', get: (d) => d.doc_ref, wide: true },
    { key: 'title', label: 'Document Title', get: (d) => d.title, wide: true },
    { key: 'revision', label: 'Rev', get: (d) => d.revision },
    { key: 'doc_type', label: 'Type', get: (d) => d.doc_type },
    { key: 'sub_area', label: 'Area', get: (d) => d.sub_area },
    { key: 'transmittal_no', label: 'Transmittal', get: (d) => d.transmittal_no },
    { key: 'submission_date', label: 'Submitted', get: (d) => d.submission_date, date: true },
    { key: 'issued_for', label: 'Issued for', get: (d) => d.issued_for },
    { key: 'comments_due_date', label: 'Comments due', get: (d) => d.comments_due_date, date: true },
    { key: 'response_date', label: 'Response', get: (d) => d.response_date, date: true },
    { key: 'delayClient', label: 'Delay (client)', get: (d) => d.delayClient },
    { key: 'status', label: 'Status', get: (d) => d.status, wide: true },
    { key: 'reply_due_date', label: 'Reply due', get: (d) => d.reply_due_date, date: true },
    { key: 'reply_date', label: 'Reply (EGIS)', get: (d) => d.reply_date, date: true },
    { key: 'delayEgis', label: 'Delay (EGIS)', get: (d) => d.delayEgis },
    { key: 'update_target_date', label: 'Update target', get: (d) => d.update_target_date, date: true },
    { key: 'owner', label: 'Owner', get: (d) => d.owner },
    { key: 'members', label: 'Members', get: (d) => d.members },
    { key: 'flag', label: 'Flag', get: (d) => d.flag },
  ], [numberOf])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const list = docs.filter((d) =>
      (status === 'All' || d.status === status) && (flag === 'All' || d.flag === flag) &&
      (court === 'All' || d.court === court) &&
      (!needle || [d.doc_ref, d.title, d.transmittal_no, d.remarks, d.owner, d.members].some((v) => (v ?? '').toLowerCase().includes(needle))))
    const col = cols.find((c) => c.key === sort.key) ?? cols[0]
    return [...list].sort((a, b) => {
      const x = col.get(a, projectName(a.project_id)), y = col.get(b, projectName(b.project_id))
      if (x === y) return 0
      if (x === null || x === '') return 1
      if (y === null || y === '') return -1
      return (x < y ? -1 : 1) * sort.dir
    })
  }, [docs, q, status, flag, court, sort, cols, projectName])

  function exportCsv() {
    const lines = [cols.map((c) => csvCell(c.label)).join(',')]
    for (const d of rows) lines.push(cols.map((c) => csvCell(c.get(d, projectName(d.project_id)))).join(','))
    const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'documents.csv' })
    a.click()
    URL.revokeObjectURL(url)
  }

  const rowCls = (f: Flag) => (f === 'OVERDUE' ? 'bg-red-100 text-red-900' : f === 'Due soon' ? 'bg-amber-50' : f === 'Closed' ? 'text-slate-500' : '')
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <FilterBar />
        <label className="min-w-[200px] flex-1 text-xs font-bold text-navy">SEARCH
          <input className={`${inputCls} mt-1`} placeholder="ref, title, transmittal, remarks…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="text-xs font-bold text-navy">STATUS
          <select className={`${inputCls} mt-1`} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option>All</option>{statuses.map((s) => <option key={s.name}>{s.name}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold text-navy">FLAG
          <select className={`${inputCls} mt-1`} value={flag} onChange={(e) => setFlag(e.target.value)}>
            <option>All</option>{FLAGS.map((f) => <option key={f}>{f}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold text-navy">WAITING ON
          <select className={`${inputCls} mt-1`} value={court} onChange={(e) => setCourt(e.target.value)}>
            <option value="All">All</option><option value="client">Client</option><option value="egis">EGIS</option><option value="closed">Closed</option>
          </select>
        </label>
        <button className={btn2Cls} onClick={exportCsv}>⬇ Export CSV</button>
      </div>
      <p className="text-xs text-slate-500">{rows.length} of {docs.length} documents · click a row for details and status history · click a column title to sort</p>

      <div className="max-h-[70vh] overflow-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10">
            <tr className="bg-navy text-white">
              {cols.map((c) => (
                <th key={c.key} onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? (s.dir === 1 ? -1 : 1) : 1 }))}
                  className={`cursor-pointer select-none whitespace-nowrap border border-white/20 px-2 py-1.5 text-left font-semibold ${c.wide ? 'min-w-[160px]' : ''}`}>
                  {c.label}{sort.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={cols.length} className="p-6 text-center text-slate-400">No documents match.</td></tr>}
            {rows.map((d) => (
              <tr key={d.id} onClick={() => setOpen(d)} className={`cursor-pointer border-b border-slate-200 hover:brightness-95 ${rowCls(d.flag)}`}>
                {cols.map((c) => {
                  const v = c.get(d, projectName(d.project_id))
                  return (
                    <td key={c.key} className={`border border-slate-200 px-2 py-1 ${c.date || typeof v === 'number' ? 'whitespace-nowrap text-center' : ''}`}>
                      {c.key === 'flag' ? <FlagBadge flag={d.flag} /> : c.date ? fmtDate(v as string | null) : v ?? ''}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && <DocDrawer doc={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
