// Reads the Excel tracker (Log / Projects / Lists tabs) in the browser and turns it into the
// JSON that the database function public.import_tracker() expects. Nothing leaves the browser
// until an admin confirms the import.
import type { CellValue } from 'exceljs'

export interface ImportRow {
  ord: number
  project: string
  doc_ref: string
  title: string
  revision: string
  copy_type: string
  doc_type: string
  sub_area: string
  transmittal_no: string
  submission_date: string | null
  issued_for: string
  comments_due_date: string | null
  response_date: string | null
  status: string
  reply_due_date: string | null
  reply_date: string | null
  update_target_date: string | null
  owner: string
  members: string
  remarks: string
}
export interface ImportPayload {
  file_name: string
  due_soon_days: number | null
  projects: { code: string; name: string; client: string; category: string }[]
  statuses: { name: string; court: string; sort_order: number }[]
  rows: ImportRow[]
  /** files that are only counted (not tracked), per project and folder */
  counts?: { project: string; label: string; count: number }[]
}
export interface ParseResult {
  payload: ImportPayload
  errors: string[]
  warnings: string[]
  /** the file has no Project column: the admin must say which project all the rows belong to */
  needsProject?: boolean
  suggestedProject?: string
  /** what was found, so the admin can see how the file was read */
  sheetName?: string
  headerRow?: number
  columns?: { field: string; header: string }[]
  ignoredHeaders?: string[]
}
export interface ParseOptions { project?: string }

type Obj = Record<string, unknown>

export function cellText(v: CellValue | undefined): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (v instanceof Date) return isoDate(v)
  const o = v as unknown as Obj
  if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('').trim()
  if ('result' in o) return cellText(o.result as CellValue)
  if (typeof o.text === 'string') return o.text.trim()
  return ''
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10)

/** returns [isoDate|null, readable] */
export function cellDate(v: CellValue | undefined): [string | null, boolean] {
  if (v === null || v === undefined || v === '') return [null, true]
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? [null, false] : [isoDate(v), true]
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return [null, false]
    return [isoDate(new Date(Date.UTC(1899, 11, 30) + v * 86_400_000)), true]
  }
  if (typeof v === 'object') {
    const o = v as unknown as Obj
    if ('result' in o) return cellDate(o.result as CellValue)
    return [null, cellText(v) === '']
  }
  const s = String(v).trim()
  if (!s) return [null, true]
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return [s, true]
  const t = new Date(s)
  if (Number.isNaN(t.getTime())) return [null, false]
  const p = (n: number) => String(n).padStart(2, '0')
  return [`${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`, true]
}

/**
 * ExcelJS crashes on sheets that contain charts (the tracker's Dashboard / Report tabs do).
 * Charts and pictures are irrelevant for the import, so remove them from the file first.
 */
export async function stripDrawings(buf: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(buf)
  for (const name of Object.keys(zip.files)) {
    if (name.startsWith('xl/drawings/') || name.startsWith('xl/charts/')) {
      zip.remove(name)
    } else if (/^xl\/worksheets\/_rels\/.+\.rels$/.test(name)) {
      const xml = await zip.file(name)!.async('string')
      zip.file(name, xml.replace(/<Relationship\b[^>]*Type="[^"]*\/drawing"[^>]*\/>/g, ''))
    } else if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) {
      const xml = await zip.file(name)!.async('string')
      zip.file(name, xml.replace(/<drawing\b[^>]*\/>/g, ''))
    }
  }
  return zip.generateAsync({ type: 'uint8array' })
}

// ---------------------------------------------------------------------------
// The columns are found by their HEADER TEXT, not by position, so files whose columns are
// moved around, or that have extra columns or a different tab name ("Log", "Outgoing"...) still work.
type Field = keyof ImportRow
const RULES: [Field, RegExp, boolean][] = [
  ['project', /^project( name)?$/, false],
  ['doc_ref', /document ref|doc(ument)? (no|number)|^ref(erence)?( no)?$/, false],
  ['title', /document title|^title$/, false],
  ['revision', /^rev(ision)?( no)?$/, false],
  ['sub_area', /sub ?project|sub ?area/, false],
  ['doc_type', /document type|doc type/, false],
  ['transmittal_no', /^(?!.*date).*transmittal/, false],
  ['comments_due_date', /comment.*due|due.*comment|review.*due|response.*due|due.*response/, true],
  ['reply_due_date', /reply.*due|due.*reply/, true],
  ['submission_date', /(submission|submitted|sent).*date|date.*(submission|submitted|sent)|transmittal date|date of transmittal/, true],
  ['response_date', /response date|date.*response|client response|date received|received date/, true],
  ['reply_date', /reply date|date.*repl|replied/, true],
  ['update_target_date', /update target|target date/, true],
  ['issued_for', /issued for|purpose of issue/, false],
  ['copy_type', /copy|digital|printed/, false],
  ['status', /^((document|review|current) )?status/, false],
  ['owner', /^owner/, false],
  ['members', /^members?\b|^team/, false],
  ['remarks', /remark|^notes?$/, false],
]
const KNOWN_EXTRA = /delay|whose court|next action|days to due|^flag|in filter|rank|^no$|^item$|^#$/
const normHeader = (v: CellValue | undefined) => cellText(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export async function parseTrackerFile(buf: ArrayBuffer | Uint8Array, fileName: string, opts: ParseOptions = {}): Promise<ParseResult> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  const payload: ImportPayload = { file_name: fileName, due_soon_days: null, projects: [], statuses: [], rows: [] }
  try {
    await wb.xlsx.load((await stripDrawings(buf)) as unknown as ArrayBuffer)
  } catch {
    return {
      payload,
      errors: ['This file could not be read. Make sure it is an .xlsx Excel file (not .xls / .csv) and is not password-protected.'],
      warnings: [],
    }
  }
  const sheet = (name: string) => wb.worksheets.find((w) => w.name.trim().toLowerCase() === name.toLowerCase())
  const errors: string[] = []
  const warnings: string[] = []

  // ---- 1) find the tab and the header row: the first row that has a "Document Ref" heading
  const order = [...wb.worksheets].sort((x, y) => {
    const rank = (n: string) => (/^log$/i.test(n.trim()) ? 0 : /outgoing/i.test(n) ? 1 : 2)
    return rank(x.name) - rank(y.name)
  })
  let log: (typeof wb.worksheets)[number] | undefined
  let headerRow = 0
  for (const ws of order) {
    for (let r = 1; r <= Math.min(25, ws.rowCount); r++) {
      let hit = false
      ws.getRow(r).eachCell({ includeEmpty: false }, (c) => { if (RULES[1][1].test(normHeader(c.value))) hit = true })
      if (hit) { log = ws; headerRow = r; break }
    }
    if (log) break
  }
  if (!log) {
    errors.push(`Could not find the document list. No tab in this file has a column heading like "Document Ref. No." in its first 25 rows. Tabs in the file: ${wb.worksheets.map((w) => `"${w.name}"`).join(', ')}.`)
    return { payload, errors, warnings }
  }

  // ---- 2) map the columns by heading text
  const colOf = new Map<Field, number>()
  const used = new Set<number>()
  const headers: { col: number; text: string; norm: string }[] = []
  log.getRow(headerRow).eachCell({ includeEmpty: false }, (c, col) => {
    const text = cellText(c.value).replace(/\s+/g, ' ')
    if (text) headers.push({ col, text, norm: normHeader(c.value) })
  })
  for (const [field, re] of RULES) {
    const h = headers.find((x) => !used.has(x.col) && re.test(x.norm))
    if (h) { colOf.set(field, h.col); used.add(h.col) }
  }
  const columns = RULES.filter(([f]) => colOf.has(f)).map(([f]) => ({ field: f, header: headers.find((x) => x.col === colOf.get(f))!.text }))
  const ignoredHeaders = headers.filter((x) => !used.has(x.col) && !KNOWN_EXTRA.test(x.norm)).map((x) => x.text)
  const hasProject = colOf.has('project')

  // ---- 3) read the rows
  const cellAt = (row: ReturnType<typeof log.getRow>, f: Field) => (colOf.has(f) ? row.getCell(colOf.get(f)!).value : undefined)
  const rows: ImportRow[] = []
  for (let r = headerRow + 1; r <= log.rowCount; r++) {
    const row = log.getRow(r)
    const out: Record<string, unknown> = { ord: r }
    for (const [f, , isDate] of RULES) {
      if (isDate) {
        const raw = cellAt(row, f)
        const [iso, ok] = cellDate(raw)
        if (!ok) warnings.push(`Row ${r}: the date "${cellText(raw)}" (${columns.find((c) => c.field === f)?.header}) could not be read and was left empty.`)
        out[f] = iso
      } else out[f] = cellText(cellAt(row, f))
    }
    const x = out as unknown as ImportRow
    if (!x.doc_ref) {
      if (x.title) warnings.push(`Row ${r}: skipped, it has no Document Ref. No.`)
      continue
    }
    rows.push(x)
  }

  // ---- 4) the project: from the Project column, or typed by the admin when the file has none
  let needsProject = false
  const suggestedProject = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim()
  if (!hasProject) {
    const p = (opts.project ?? '').trim()
    if (!p) needsProject = true
    for (const x of rows) x.project = p
  }
  payload.rows = rows

  const seen = new Map<string, number>()
  for (const x of rows) {
    const k = [x.project, x.doc_ref, x.revision, x.transmittal_no].join('|').toLowerCase()
    if (seen.has(k)) warnings.push(`Rows ${seen.get(k)} and ${x.ord} have the same Document Ref, Revision and Transmittal (kept as separate rows).`)
    else seen.set(k, x.ord)
  }

  // ---- 5) projects and statuses (optional tabs)
  const projects = sheet('Projects')
  if (projects) {
    for (let r = 5; r <= projects.rowCount; r++) {
      const name = cellText(projects.getCell(`C${r}`).value)
      if (!name) continue
      payload.projects.push({
        category: cellText(projects.getCell(`A${r}`).value), code: cellText(projects.getCell(`B${r}`).value),
        name, client: cellText(projects.getCell(`D${r}`).value),
      })
    }
  }
  const known = new Set(payload.projects.map((p) => p.name))
  const added = [...new Set(rows.map((x) => x.project).filter((n) => n && !known.has(n)))]
  for (const name of added) payload.projects.push({ category: 'ACTIVE', code: '', name, client: '' })
  if (added.length) warnings.push(`${added.length} project(s) taken from the document list: ${added.slice(0, 5).join('; ')}${added.length > 5 ? '…' : ''}.`)

  const lists = sheet('Lists')
  if (lists) {
    for (let r = 5; r <= 20; r++) {
      const name = cellText(lists.getCell(`A${r}`).value)
      if (!name) continue
      payload.statuses.push({ name, court: cellText(lists.getCell(`B${r}`).value).toLowerCase(), sort_order: payload.statuses.length + 1 })
    }
    const due = Number(cellText(lists.getCell('J5').value))
    payload.due_soon_days = Number.isFinite(due) && due >= 0 && due <= 60 ? due : null
  }
  if (!colOf.has('status')) warnings.push('No Status column was found, so all documents are shown as "No status".')

  return { payload, errors, warnings, needsProject, suggestedProject, sheetName: log.name, headerRow, columns, ignoredHeaders }
}
