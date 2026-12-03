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
}
export interface ParseResult {
  payload: ImportPayload
  errors: string[]
  warnings: string[]
}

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

export async function parseTrackerFile(buf: ArrayBuffer | Uint8Array, fileName: string): Promise<ParseResult> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load((await stripDrawings(buf)) as unknown as ArrayBuffer)
  } catch {
    return {
      payload: { file_name: fileName, due_soon_days: null, projects: [], statuses: [], rows: [] },
      errors: ['This file could not be read. Make sure it is an .xlsx Excel file (not .xls / .csv) and is not password-protected.'],
      warnings: [],
    }
  }
  const sheet = (name: string) => wb.worksheets.find((w) => w.name.trim().toLowerCase() === name.toLowerCase())

  const errors: string[] = []
  const warnings: string[] = []
  const payload: ImportPayload = { file_name: fileName, due_soon_days: null, projects: [], statuses: [], rows: [] }

  const log = sheet('Log')
  if (!log) {
    errors.push('The file has no "Log" tab. Please upload the Document Submission Tracker Excel file.')
    return { payload, errors, warnings }
  }
  const head = (c: string) => cellText(log.getCell(`${c}5`).value).toLowerCase()
  const looksRight =
    head('B') === 'project' && head('C').startsWith('document ref') && head('D') === 'document title' &&
    head('O') === 'status' && head('T') === 'owner'
  if (!looksRight) {
    errors.push('The "Log" tab does not match the tracker template (headers in row 5). Columns must not be moved or renamed.')
    return { payload, errors, warnings }
  }

  const COLS: [keyof ImportRow, string, boolean][] = [
    ['project', 'B', false], ['doc_ref', 'C', false], ['title', 'D', false], ['revision', 'E', false],
    ['copy_type', 'F', false], ['doc_type', 'G', false], ['sub_area', 'H', false], ['transmittal_no', 'I', false],
    ['submission_date', 'J', true], ['issued_for', 'K', false], ['comments_due_date', 'L', true],
    ['response_date', 'M', true], ['status', 'O', false], ['reply_due_date', 'P', true], ['reply_date', 'Q', true],
    ['update_target_date', 'S', true], ['owner', 'T', false], ['members', 'U', false], ['remarks', 'V', false],
  ]
  for (let r = 6; r <= log.rowCount; r++) {
    const row = log.getRow(r)
    const txt = (c: string) => cellText(row.getCell(c).value)
    if (!txt('B') && !txt('C') && !txt('D') && !txt('O')) continue
    const out: Obj = { ord: r }
    for (const [key, col, isDate] of COLS) {
      if (isDate) {
        const [iso, ok] = cellDate(row.getCell(col).value)
        if (!ok) errors.push(`Row ${r}: cannot read the date in column ${col} ("${txt(col)}")`)
        out[key] = iso
      } else out[key] = txt(col)
    }
    payload.rows.push(out as unknown as ImportRow)
  }

  const seen = new Map<string, number>()
  for (const x of payload.rows) {
    const k = [x.project, x.doc_ref, x.revision, x.transmittal_no].join('|').toLowerCase()
    if (seen.has(k)) warnings.push(`Rows ${seen.get(k)} and ${x.ord} have the same Document Ref, Revision and Transmittal (kept as separate rows).`)
    else seen.set(k, x.ord)
  }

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
  } else warnings.push('No "Projects" tab found: only projects that already exist in the app can be used.')

  const lists = sheet('Lists')
  if (lists) {
    for (let r = 5; r <= 20; r++) {
      const name = cellText(lists.getCell(`A${r}`).value)
      if (!name) continue
      payload.statuses.push({ name, court: cellText(lists.getCell(`B${r}`).value).toLowerCase(), sort_order: payload.statuses.length + 1 })
    }
    const due = Number(cellText(lists.getCell('J5').value))
    payload.due_soon_days = Number.isFinite(due) && due >= 0 && due <= 60 ? due : null
  } else warnings.push('No "Lists" tab found: statuses and the due-soon window stay as they are in the app.')

  return { payload, errors, warnings }
}
