import { useData } from '../lib/data'
import { CourtChart, StatusChart } from '../components/Charts'
import { btnCls, Card } from '../components/ui'
import FilterBar from '../components/FilterBar'
import DocTable from '../components/DocTables'
import { fmtDate, fmtDateTime } from '../lib/format'

export default function Report() {
  const { summary: s, projects, filter, lastImport, dueSoon, today } = useData()
  const projectLabel = filter.project === 'All' ? 'All projects' : projects.find((p) => p.id === filter.project)?.name ?? ''
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
        <FilterBar />
        <button className={btnCls} onClick={() => window.print()}>🖨 Print / Save as PDF</button>
      </div>

      <div className="rounded-lg bg-navy px-4 py-3 text-white print:rounded-none">
        <h1 className="text-lg font-bold">DOCUMENT SUBMISSION &amp; RESPONSE – STATUS REPORT</h1>
        <p className="text-xs text-white/80">
          Report date: {fmtDate(today)} &nbsp;|&nbsp; Project: {projectLabel} &nbsp;|&nbsp; Owner/Member: {filter.person === 'All' ? 'Everyone' : filter.person}
          &nbsp;|&nbsp; Data as of: {lastImport ? fmtDateTime(lastImport.imported_at) : '—'}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 print:grid-cols-3">
        <Card title="SUMMARY">
          <table className="w-full text-sm">
            <tbody>
              {([
                ['Total documents submitted', s.kpi.total], ['Awaiting client reply', s.kpi.client], ['Awaiting EGIS action', s.kpi.egis],
                ['OVERDUE', s.kpi.overdue], [`Due within ${dueSoon} days`, s.kpi.dueSoon], ['Closed (approved / no revision / cancelled)', s.kpi.closed],
                ['Avg client reply delay (days)', s.avgDelayClient.toFixed(1)], ['Avg EGIS reply delay (days)', s.avgDelayEgis.toFixed(1)],
              ] as [string, number | string][]).map(([k, v]) => (
                <tr key={k} className="border-b"><td className={`py-1 ${k === 'OVERDUE' ? 'font-bold' : ''}`}>{k}</td>
                  <td className={`py-1 text-right font-bold ${k === 'OVERDUE' ? 'text-red-600' : 'text-navy'}`}>{v}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="Documents by status"><StatusChart data={s.statusCounts} fixedWidth={300} /></Card>
        <Card title="Open items: whose court & timing" ><CourtChart data={s.courtBreakdown} fixedWidth={300} /></Card>
      </div>

      <div className="break-before-page" />
      <Card title={<span className="text-red-600">A. OVERDUE ITEMS – {s.overdueList.length}</span>}>
        <DocTable rows={s.overdueList} mode="overdue" showProject />
      </Card>
      <Card title={<span className="text-amber-600">B. DUE WITHIN {dueSoon} DAYS – {s.dueSoonList.length}</span>}>
        <DocTable rows={s.dueSoonList} mode="soon" showProject />
      </Card>
    </div>
  )
}
