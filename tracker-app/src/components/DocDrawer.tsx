import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtDate, fmtDateTime } from '../lib/format'
import { useData } from '../lib/data'
import type { DocC } from '../lib/logic'
import type { HistoryRow } from '../lib/types'
import { FlagBadge, Modal } from './ui'
import { LinkButtons } from '../pages/Dashboard'

export default function DocDrawer({ doc, onClose }: { doc: DocC; onClose: () => void }) {
  const { projectName } = useData()
  const [hist, setHist] = useState<HistoryRow[] | null>(null)
  useEffect(() => {
    let live = true
    api<{ history: HistoryRow[] }>('history', { doc_id: doc.id })
      .then((r) => live && setHist(r.history))
      .catch(() => live && setHist([]))
    return () => { live = false }
  }, [doc.id])

  const rows: [string, string][] = [
    ['Project', projectName(doc.project_id)], ['Document Ref. No.', doc.doc_ref], ['Revision', doc.revision ?? ''],
    ['Document type', doc.doc_type ?? ''], ['Sub-project area', doc.sub_area ?? ''], ['Copy', doc.copy_type ?? ''],
    ['Transmittal No.', doc.transmittal_no ?? ''], ['Issued for', doc.issued_for ?? ''],
    ['Submission date to client', fmtDate(doc.submission_date)], ['Comments due date', fmtDate(doc.comments_due_date)],
    ['Response date (client)', fmtDate(doc.response_date)], ['Delay – client (days)', doc.delayClient === null ? '' : String(doc.delayClient)],
    ['Reply due date', fmtDate(doc.reply_due_date)], ['Reply date (EGIS)', fmtDate(doc.reply_date)],
    ['Delay – EGIS (days)', doc.delayEgis === null ? '' : String(doc.delayEgis)], ['Update target date', fmtDate(doc.update_target_date)],
    ['Owner', doc.owner ?? ''], ['Members', doc.members ?? ''],
  ]
  return (
    <Modal title={doc.title || doc.doc_ref} onClose={onClose} wide>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <span className="rounded bg-slate-100 px-2 py-1 text-sm font-semibold">{doc.status}</span>
        <FlagBadge flag={doc.flag} />
        {doc.daysToDue !== null && <span className="text-sm text-slate-600">{doc.daysToDue < 0 ? `${-doc.daysToDue} days late` : `${doc.daysToDue} days left`} · waiting on {doc.court === 'egis' ? 'EGIS' : 'client'}</span>}
        <span className="ml-auto"><LinkButtons projectId={doc.project_id} /></span>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 border-b border-slate-100 py-1">
            <dt className="text-slate-500">{k}</dt><dd className="text-right font-medium">{v || '—'}</dd>
          </div>
        ))}
      </dl>
      {doc.remarks && <p className="mt-3 rounded bg-slate-50 p-2 text-sm"><b>Remarks:</b> {doc.remarks}</p>}
      <h4 className="mb-1 mt-4 text-sm font-bold text-navy">Status history</h4>
      {hist === null ? <p className="text-sm text-slate-400">Loading…</p> : hist.length === 0 ? (
        <p className="text-sm text-slate-500">No status changes recorded yet. Changes are captured each time an admin scans the folder again.</p>
      ) : (
        <table className="w-full text-xs">
          <thead><tr className="bg-slate-100 text-left"><th className="p-1">When (upload)</th><th className="p-1">From</th><th className="p-1">To</th><th className="p-1">Uploaded by</th></tr></thead>
          <tbody>{hist.map((h) => (
            <tr key={h.id} className="border-b"><td className="p-1">{fmtDateTime(h.changed_at)}</td><td className="p-1">{h.old_status ?? '(new document)'}</td><td className="p-1 font-semibold">{h.new_status}</td><td className="p-1">{h.changed_by_name}</td></tr>
          ))}</tbody>
        </table>
      )}
      <p className="mt-4 text-xs text-slate-500">This page is view-only. The tracker is built from the files in the folder: move or add files there, then an admin scans the folder again.</p>
    </Modal>
  )
}
