import type { DocC } from '../lib/logic'
import { fmtDate } from '../lib/format'
import { useData } from '../lib/data'

interface Props {
  rows: DocC[]
  mode: 'overdue' | 'soon'
  onOpen?: (d: DocC) => void
  limit?: number
  showProject?: boolean
  compact?: boolean // hide the title column (narrow cards)
}

/** Overdue / due-soon list. Same columns as the Excel dashboard + report. */
export default function DocTable({ rows, mode, onOpen, limit, showProject, compact }: Props) {
  const { projectName } = useData()
  const shown = limit ? rows.slice(0, limit) : rows
  const last = mode === 'overdue' ? 'Days late' : 'Days left'
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] border-collapse text-xs">
        <thead>
          <tr className="bg-navy text-white">
            {['#', 'Document Ref.', ...(compact ? [] : ['Document Title']), ...(showProject ? ['Project'] : []), 'Status', 'Waiting on', 'Due', last, 'Owner'].map((h) => (
              <th key={h} className="border border-white/20 px-2 py-1 text-left font-semibold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 && (
            <tr><td colSpan={9} className="border border-slate-200 px-2 py-3 text-center text-slate-400">Nothing here 🎉</td></tr>
          )}
          {shown.map((d, i) => (
            <tr key={d.id} className={`border-b border-slate-200 ${onOpen ? 'cursor-pointer hover:bg-slate-50' : ''}`} onClick={() => onOpen?.(d)}>
              <td className="border border-slate-200 px-2 py-1 text-center">{i + 1}</td>
              <td className="border border-slate-200 px-2 py-1 font-mono">{d.doc_ref}{d.revision ? ` · Rev ${d.revision}` : ''}</td>
              {!compact && <td className="border border-slate-200 px-2 py-1">{d.title}</td>}
              {showProject && <td className="border border-slate-200 px-2 py-1">{projectName(d.project_id)}</td>}
              <td className="border border-slate-200 px-2 py-1">{d.status}</td>
              <td className="border border-slate-200 px-2 py-1 text-center">{d.court === 'egis' ? 'EGIS' : 'Client'}</td>
              <td className="border border-slate-200 px-2 py-1 text-center">{fmtDate(d.nextDue)}</td>
              <td className={`border border-slate-200 px-2 py-1 text-center font-bold ${mode === 'overdue' ? 'text-red-600' : ''}`}>
                {d.daysToDue === null ? '' : Math.abs(d.daysToDue)}
              </td>
              <td className="border border-slate-200 px-2 py-1">{d.owner}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {limit && rows.length > limit && <p className="mt-1 text-xs text-slate-500">Showing {limit} of {rows.length}. See the Documents tab (Flag = OVERDUE) or the Report for the full list.</p>}
    </div>
  )
}
