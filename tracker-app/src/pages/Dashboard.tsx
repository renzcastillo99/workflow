import { useState } from 'react'
import { useData } from '../lib/data'
import { CourtChart, MonthlyChart, StatusChart } from '../components/Charts'
import { Card, Kpi } from '../components/ui'
import FilterBar from '../components/FilterBar'
import DocTable from '../components/DocTables'
import DocDrawer from '../components/DocDrawer'
import type { DocC } from '../lib/logic'
import { statusMatrix, type GroupBy } from '../lib/matrix'

export function LinkButtons({ projectId }: { projectId: string }) {
  const { links } = useData()
  const l = links.get(projectId)
  if (!l || (!l.excel_url && !l.folder_url)) return <span className="text-xs text-slate-400">no links</span>
  const cls = 'rounded border border-navy-mid px-2 py-1 text-xs font-semibold text-navy-mid hover:bg-navy-mid hover:text-white'
  return (
    <span className="flex gap-2">
      {l.excel_url && <a className={cls} href={l.excel_url} target="_blank" rel="noopener noreferrer">📗 Open Excel file</a>}
      {l.folder_url && <a className={cls} href={l.folder_url} target="_blank" rel="noopener noreferrer">📁 Open folder</a>}
    </span>
  )
}

export default function Dashboard() {
  const { summary: s, projects, links, filter, dueSoon, counts, docs, statuses } = useData()
  const [by, setBy] = useState<GroupBy>('sub_area')
  const matrix = statusMatrix(docs, statuses, by)
  const maxCell = Math.max(1, ...matrix.rows.flatMap((r) => r.counts))
  const [open, setOpen] = useState<DocC | null>(null)
  const sums = new Map<string, number>()
  for (const c of counts) if (filter.project === 'All' || c.project_id === filter.project) sums.set(c.label, (sums.get(c.label) ?? 0) + c.count)
  const shown = [...sums.entries()].sort((a, b) => b[1] - a[1])
  const shownTotal = shown.reduce((n, x) => n + x[1], 0)
  const withLinks = projects.filter((p) => links.get(p.id)?.excel_url || links.get(p.id)?.folder_url)
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterBar />
        {filter.project !== 'All' && <LinkButtons projectId={filter.project} />}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi tone="navy" label="TOTAL SUBMITTED" value={s.kpi.total} caption="documents submitted to client" />
        <Kpi tone="mid" label="AWAITING CLIENT" value={s.kpi.client} caption="client reply / response pending" />
        <Kpi tone="mid" label="AWAITING EGIS" value={s.kpi.egis} caption="our reply / resubmission pending" />
        <Kpi tone="red" label="OVERDUE" value={s.kpi.overdue} caption="past due date, still open" />
        <Kpi tone="amber" label="DUE SOON" value={s.kpi.dueSoon} caption={`due within ${dueSoon} days`} />
        <Kpi tone="green" label="CLOSED" value={s.kpi.closed} caption="approved / no revision / cancelled" />
      </div>
      <p className="text-center text-xs font-semibold text-slate-600">
        Average delay in reply — client: {s.avgDelayClient.toFixed(1)} days &nbsp;|&nbsp; EGIS: {s.avgDelayEgis.toFixed(1)} days (completed replies only)
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Documents by status"><StatusChart data={s.statusCounts} /></Card>
        <Card title="Submissions vs responses received (last 12 months)"><MonthlyChart data={s.months} /></Card>
        <Card title="Open items: whose court & timing"><CourtChart data={s.courtBreakdown} /></Card>
        <Card title={<span className="text-amber-600">DUE WITHIN {dueSoon} DAYS</span>}>
          <DocTable rows={s.dueSoonList} mode="soon" limit={8} onOpen={setOpen} compact />
        </Card>
      </div>

      <Card title={<span className="text-red-600">TOP OVERDUE ITEMS (most days late first)</span>}>
        <DocTable rows={s.overdueList} mode="overdue" limit={10} onOpen={setOpen} showProject />
      </Card>

      <Card title="Number of documents by status and discipline">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <label className="font-semibold text-slate-600" htmlFor="matrix-by">Rows:</label>
          <select id="matrix-by" className="rounded border border-slate-300 bg-white px-2 py-1 text-sm" value={by} onChange={(e) => setBy(e.target.value as GroupBy)}>
            <option value="sub_area">Discipline / sub-area</option>
            <option value="doc_type">Document type</option>
          </select>
          <span className="text-xs text-slate-500">Follows the Project / Person filter above.</span>
        </div>
        {matrix.rows.length === 0 ? <p className="text-sm text-slate-500">No documents yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] border-collapse text-sm">
              <thead>
                <tr className="bg-navy text-white">
                  <th className="p-1.5 text-left">{by === 'sub_area' ? 'Discipline' : 'Document type'}</th>
                  {matrix.columns.map((c) => <th key={c} className="p-1.5 text-center text-xs">{c}</th>)}
                  <th className="p-1.5 text-center">Total</th>
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map((r) => (
                  <tr key={r.label} className="border-b">
                    <td className="p-1.5 font-semibold">{r.label}</td>
                    {r.counts.map((n, i) => (
                      <td key={i} className="p-1.5 text-center" style={n ? { background: `rgba(30,58,95,${0.08 + 0.45 * (n / maxCell)})`, color: n / maxCell > 0.6 ? '#fff' : undefined } : undefined}>
                        {n || <span className="text-slate-300">·</span>}
                      </td>
                    ))}
                    <td className="bg-slate-100 p-1.5 text-center font-bold">{r.total}</td>
                  </tr>
                ))}
                <tr className="bg-slate-100 font-bold">
                  <td className="p-1.5">Total</td>
                  {matrix.totals.map((n, i) => <td key={i} className="p-1.5 text-center">{n}</td>)}
                  <td className="p-1.5 text-center">{matrix.grand}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {shown.length > 0 && (
        <Card title={`Other files in the folder (counted only): ${shownTotal.toLocaleString()}`}>
          <p className="mb-2 text-xs text-slate-500">These files are outside the folder that carries the document status, so they are only counted.</p>
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {shown.map(([label, n]) => (
              <li key={label} className="flex justify-between border-b py-1 text-sm"><span className="truncate pr-2">{label}</span><b>{n.toLocaleString()}</b></li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Excel files & folders">
        {withLinks.length === 0 ? (
          <p className="text-sm text-slate-500">No links have been added for your projects yet. An admin can add them under Admin → Projects.</p>
        ) : (
          <ul className="divide-y">
            {withLinks.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>{p.name}</span>
                <LinkButtons projectId={p.id} />
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-500">These open in OneDrive / SharePoint. You can only open a file there if it has also been shared with you.</p>
      </Card>
      {open && <DocDrawer doc={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
