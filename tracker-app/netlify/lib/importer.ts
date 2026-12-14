// Applies an uploaded Excel snapshot to the stored data.
// Same rules as the Excel tracker itself: rows are identified by project + doc ref + revision +
// transmittal (+ a counter for exact duplicates); status changes are written to the history.
import { newId, sha256 } from './crypto'
import type { Doc, ImportLog, Project, ProjectLinks, Status } from '../../src/lib/types'

export type StoredDoc = Doc & { row_key: string }
export interface HistRec { doc_id: string; changed_at: string; changed_by_name: string | null; old_status: string | null; new_status: string }
export interface Data {
  projects: Project[]
  statuses: Status[]
  due_soon_days: number
  documents: StoredDoc[]
  history: HistRec[]
  imports: ImportLog[]
  links: Record<string, ProjectLinks>
  /** files that are only counted (not tracked), per project id */
  counts?: Record<string, { label: string; count: number }[]>
}

export const DEFAULT_STATUSES: Status[] = [
  { name: 'Submitted', court: 'client', sort_order: 1 },
  { name: 'Pending Response from client', court: 'client', sort_order: 2 },
  { name: 'Approved', court: 'closed', sort_order: 3 },
  { name: 'Revised and Resubmit', court: 'egis', sort_order: 4 },
  { name: 'Replied', court: 'egis', sort_order: 5 },
  { name: 'No revision needed', court: 'closed', sort_order: 6 },
  { name: 'Approved with comments', court: 'egis', sort_order: 7 },
  { name: 'Cancelled', court: 'closed', sort_order: 8 },
]
export const emptyData = (): Data => ({
  projects: [], statuses: DEFAULT_STATUSES.map((s) => ({ ...s })), due_soon_days: 7, documents: [], history: [], imports: [], links: {},
})

const FIELDS = [
  'project_id', 'doc_ref', 'title', 'revision', 'copy_type', 'doc_type', 'sub_area', 'transmittal_no', 'submission_date',
  'issued_for', 'comments_due_date', 'response_date', 'status', 'reply_due_date', 'reply_date', 'update_target_date',
  'owner', 'members', 'remarks',
] as const

type Raw = Record<string, unknown>
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())
const nul = (v: unknown) => s(v) || null
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DATE_FIELDS = ['submission_date', 'comments_due_date', 'response_date', 'reply_due_date', 'reply_date', 'update_target_date'] as const

export interface ImportSummary {
  total: number; added: number; updated: number; removed: number; status_changes: number; new_projects: number; first_load: boolean
  /** statuses that were not known yet and were added (with the "whose turn" the app guessed) */
  new_statuses: { name: string; court: string }[]
}

/** best guess of whose turn a new status is, from its name */
export function inferCourt(name: string): 'client' | 'egis' | 'closed' {
  const n = name.toLowerCase()
  if (/not\s+approved|reject|revis|resubmit|comment|repl(y|ied)|re-?issue|rework/.test(n)) return 'egis'
  if (/approved|no revision|cancel|closed|void|supersed|withdrawn|accepted/.test(n)) return 'closed'
  return 'client'
}
export type ImportOutcome =
  | { ok: false; errors: string[]; error_count: number }
  | { ok: true; summary: ImportSummary; data: Data }

export function runImport(current: Data, payload: Raw, actor: { name: string }, now: Date, id: () => string = () => newId('p')): ImportOutcome {
  const errors: string[] = []
  const rowsIn = Array.isArray(payload.rows) ? (payload.rows as Raw[]) : []
  const projIn = Array.isArray(payload.projects) ? (payload.projects as Raw[]) : []
  const stIn = Array.isArray(payload.statuses) ? (payload.statuses as Raw[]) : []

  const filePr = projIn
    .map((p) => ({
      code: nul(p.code), name: s(p.name), client: nul(p.client),
      category: (['ACTIVE', 'INACTIVE', 'SPARES'].includes(s(p.category).toUpperCase()) ? s(p.category).toUpperCase() : 'ACTIVE') as Project['category'],
    }))
    .filter((p) => p.name)
  const fileSt = stIn
    .map((x, i) => ({ name: s(x.name), court: s(x.court).toLowerCase(), sort_order: Number.isFinite(Number(x.sort_order)) && x.sort_order !== null && x.sort_order !== undefined ? Number(x.sort_order) : i + 1 }))
    .filter((x) => x.name)
  const haveSt = fileSt.length > 0

  const rows = rowsIn.map((r, i) => ({
    ord: Number.isFinite(Number(r.ord)) ? Number(r.ord) : i + 1,
    project_name: s(r.project), doc_ref: s(r.doc_ref), title: s(r.title), revision: nul(r.revision), copy_type: nul(r.copy_type),
    doc_type: nul(r.doc_type), sub_area: nul(r.sub_area), transmittal_no: nul(r.transmittal_no),
    submission_date: nul(r.submission_date), issued_for: nul(r.issued_for), comments_due_date: nul(r.comments_due_date),
    response_date: nul(r.response_date), status: s(r.status), reply_due_date: nul(r.reply_due_date), reply_date: nul(r.reply_date),
    update_target_date: nul(r.update_target_date), owner: nul(r.owner), members: nul(r.members), remarks: nul(r.remarks),
  }))

  // ------------------------------------------------------------ validation
  if (rows.length === 0) errors.push('No document rows were found in the file, so nothing was imported.')
  const knownProjects = new Set([...filePr.map((p) => p.name), ...current.projects.map((p) => p.name)])
  const knownStatuses = new Set(fileSt.map((x) => x.name))
  for (const r of rows) {
    if (!r.project_name) errors.push(`Row ${r.ord}: Project is empty`)
    else if (!knownProjects.has(r.project_name)) errors.push(`Row ${r.ord}: project "${r.project_name}" is not in the Projects tab of the Excel file`)
    if (!r.doc_ref) errors.push(`Row ${r.ord}: Document Ref. No. is empty`)
    // an empty Status is allowed: the document has not been submitted yet and is shown as "No status"
    // with no Lists tab in the file, an unknown status is added automatically (see new_statuses)
    if (r.status && haveSt && !knownStatuses.has(r.status)) errors.push(`Row ${r.ord}: status "${r.status}" is not in the Lists tab of the Excel file`)
    for (const f of DATE_FIELDS) if (r[f] && !DATE_RE.test(r[f] as string)) errors.push(`Row ${r.ord}: ${f.replace(/_/g, ' ')} "${r[f]}" is not a valid date`)
  }
  for (const x of fileSt) if (!['client', 'egis', 'closed'].includes(x.court)) errors.push(`Status "${x.name}": whose court must be Client, EGIS or Closed`)
  if (errors.length) return { ok: false, error_count: errors.length, errors: errors.slice(0, 100) }

  // ------------------------------------------------------------ apply (on a copy)
  const data: Data = JSON.parse(JSON.stringify(current))
  const nowIso = now.toISOString()

  let new_projects = 0
  for (const p of filePr) {
    const ex = data.projects.find((x) => x.name === p.name)
    if (ex) Object.assign(ex, { code: p.code, client: p.client, category: p.category })
    else { data.projects.push({ id: id(), ...p }); new_projects++ }
  }
  if (haveSt) {
    for (const x of fileSt) {
      const ex = data.statuses.find((y) => y.name === x.name)
      if (ex) Object.assign(ex, { court: x.court, sort_order: x.sort_order })
      else data.statuses.push({ name: x.name, court: x.court as Status['court'], sort_order: x.sort_order })
    }
  }
  const due = payload.due_soon_days === null || payload.due_soon_days === undefined ? NaN : Number(payload.due_soon_days)
  if (Number.isInteger(due) && due >= 0 && due <= 60) data.due_soon_days = due

  // a status that is not known yet (file without a Lists tab) is added, with a guess of whose turn it is
  const new_statuses: { name: string; court: string }[] = []
  if (!haveSt) {
    for (const name of [...new Set(rows.map((r) => r.status).filter(Boolean))]) {
      if (data.statuses.some((x) => x.name === name)) continue
      const court = inferCourt(name)
      data.statuses.push({ name, court, sort_order: Math.max(0, ...data.statuses.map((x) => x.sort_order)) + 1 })
      new_statuses.push({ name, court })
    }
  }

  const projId = new Map(data.projects.map((p) => [p.name, p.id]))
  const seen = new Map<string, number>()
  const incoming = rows
    .slice()
    .sort((a, b) => a.ord - b.ord)
    .map((r) => {
      const project_id = projId.get(r.project_name)!
      const base = [project_id, r.doc_ref, r.revision ?? '', r.transmittal_no ?? ''].join('|').toLowerCase()
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      const row_key = `${base}|${n}`
      return { row_key, project_id, ord: r.ord, r }
    })

  // A file only replaces the projects it contains. Other projects' documents are left alone,
  // so one Excel file per project can be uploaded one after the other.
  const touched = new Set(incoming.map((i) => i.project_id))
  const firstProjects = new Set([...touched].filter((pid) => !data.documents.some((d) => d.project_id === pid)))
  const first_load = firstProjects.size === touched.size
  const others = data.documents.filter((d) => !touched.has(d.project_id))
  const old = new Map(data.documents.filter((d) => touched.has(d.project_id)).map((d) => [d.row_key, d]))
  const keys = new Set(incoming.map((i) => i.row_key))
  let added = 0, updated = 0, status_changes = 0
  const history = data.history
  const docs: StoredDoc[] = []
  for (const { row_key, project_id, ord, r } of incoming) {
    const vals = { project_id, doc_ref: r.doc_ref, title: r.title, revision: r.revision, copy_type: r.copy_type, doc_type: r.doc_type,
      sub_area: r.sub_area, transmittal_no: r.transmittal_no, submission_date: r.submission_date, issued_for: r.issued_for,
      comments_due_date: r.comments_due_date, response_date: r.response_date, status: r.status, reply_due_date: r.reply_due_date,
      reply_date: r.reply_date, update_target_date: r.update_target_date, owner: r.owner, members: r.members, remarks: r.remarks }
    const ex = old.get(row_key)
    if (!ex) {
      const doc: StoredDoc = { id: 'd_' + sha256(row_key).slice(0, 16), row_key, ...vals, sort_order: ord, updated_at: nowIso }
      docs.push(doc)
      added++
      if (!firstProjects.has(project_id)) history.push({ doc_id: doc.id, changed_at: nowIso, changed_by_name: actor.name, old_status: null, new_status: doc.status })
    } else {
      const changed = FIELDS.some((f) => (ex[f] ?? null) !== (vals[f] ?? null))
      if (changed) updated++
      if (ex.status !== vals.status) {
        status_changes++
        history.push({ doc_id: ex.id, changed_at: nowIso, changed_by_name: actor.name, old_status: ex.status, new_status: vals.status })
      }
      docs.push({ ...ex, ...vals, sort_order: ord, updated_at: changed ? nowIso : ex.updated_at })
    }
  }
  const removedDocs = data.documents.filter((d) => touched.has(d.project_id) && !keys.has(d.row_key))
  const removedIds = new Set(removedDocs.map((d) => d.id))
  data.history = history.filter((h) => !removedIds.has(h.doc_id))
  data.documents = [...others, ...docs]

  // files outside the tracker folder: only counted. Replaced for the projects in this scan.
  if (Array.isArray(payload.counts)) {
    const counts = data.counts ?? (data.counts = {})
    for (const pid of touched) delete counts[pid]
    for (const c of (payload.counts as Raw[]).slice(0, 400)) {
      const pid = projId.get(s(c.project))
      const n = Math.floor(Number(c.count))
      if (!pid || !touched.has(pid) || !Number.isFinite(n) || n < 0) continue
      ;(counts[pid] ??= []).push({ label: s(c.label).slice(0, 200), count: n })
    }
  }

  if (haveSt) {
    const inFile = new Set(fileSt.map((x) => x.name))
    const used = new Set(data.documents.map((d) => d.status))
    data.statuses = data.statuses.filter((x) => inFile.has(x.name) || used.has(x.name))
  }
  data.statuses.sort((a, b) => a.sort_order - b.sort_order)

  const summary: ImportSummary = { total: rows.length, added, updated, removed: removedDocs.length, status_changes, new_projects, first_load, new_statuses }
  return { ok: true, summary, data }
}
