// Builds the tracker from the FILES found in a folder (and all its subfolders).
// Only names, folder paths, sizes and "last modified" dates are used; file contents are never read or uploaded.
import { JUNK } from './foldercheck'
import type { ImportPayload, ImportRow } from './excel'

export interface ScannedFile { path: string; size: number; modified: number }

export interface BuildOptions {
  /** project name for every file (default: the name of the chosen folder) */
  project?: string
  /** the chosen folder holds several projects: each direct subfolder is one project */
  perSubfolder?: boolean
  /**
   * Only files inside a folder with this name get a status and become tracker rows (for example
   * "Document Transmittal"). Every other file is only COUNTED. Empty = every file is a tracker row.
   */
  trackFolder?: string
}

/** "2. Document Transmittal" and "document   transmittal" are the same folder name */
const normFolder = (f: string) => f.toLowerCase().replace(/^\d+[\s._-]+/, '').replace(/[_\s]+/g, ' ').trim()

/** If the scanned files contain a "Document Transmittal" folder, suggest it as the folder that carries the status. */
export function detectTrackFolder(files: { path: string }[]): string {
  for (const f of files) {
    const parts = f.path.split('/')
    if (parts.slice(0, -1).some((x) => normFolder(x).includes('document transmittal'))) return 'Document Transmittal'
  }
  return ''
}

export interface Sample { path: string; doc_ref: string; title: string; revision: string; status: string; sub_area: string; doc_type: string }
export interface BuildResult {
  payload: ImportPayload
  root: string
  projects: string[]
  /** files turned into tracker rows / files left out (temp files, hidden files) */
  used: number
  ignored: number
  /** step 1: EVERY file in the chosen folder (tracked + counted + skipped) */
  total: number
  /** step 2: files inside the status folder (with all subfolders), temporary files included; null when no status folder is set */
  insideTotal: number | null
  /** of the skipped temporary/hidden files, how many are inside the status folder */
  ignoredInside: number
  /** the folders that matched the status folder name, with the tracked files in each */
  trackedFolders: [string, number][]
  /** files outside the tracker folder: only counted (by folder) */
  counted: { project: string; label: string; count: number }[]
  countedTotal: number
  byStatus: [string, number][]
  samples: Sample[]
  /** rough size of what will be sent to the server */
  bytes: number
  errors: string[]
}

// ---- status comes from the FOLDER the file sits in (nearest folder first) -------------------
const STATUS_FOLDERS: [RegExp, string][] = [
  [/not[\s_-]*approved|un-?approved|reject|for[\s_-]*revision|revise|resubmit/i, 'Not approved'],
  [/approved[\s_-]*(with|w\/?)[\s_-]*comments?/i, 'Approved with comments'],
  [/\bapproved\b|^approved|[\s_\-.]approved$/i, 'Approved'],
  [/cancel|void|superseded|obsolete|withdrawn/i, 'Cancelled'],
]
export const DEFAULT_FILE_STATUS = 'Submitted'
/** the status a folder name stands for, or null when it is an ordinary folder */
export function folderStatus(folder: string): string | null {
  const f = folder.trim()
  for (const [re, status] of STATUS_FOLDERS) if (re.test(f)) return status
  return null
}

// ---- reading a file name -------------------------------------------------------------------
const stemOf = (name: string) => name.replace(/\.[A-Za-z0-9]{1,5}$/, '')
const extOf = (name: string) => (/\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1] ?? '').toUpperCase()
/** "01_Pre Award" → "Pre Award" */
const cleanFolder = (f: string) => f.replace(/^\d+[\s_.-]+/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim()
const tidy = (s: string) => s.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-.,]+|[\s\-.,]+$/g, '').trim()

// "Rev A", "rev_2", "R1", "V3", "(Rev B)": not "Review" or "Revised"
const REV_RE = /(?:^|[\s_\-.(])(?:rev(?:ision)?|r|v)[\s_.-]?([A-Za-z]?\d{1,2}|[A-Za-z])(?:\)|(?=$|[\s_\-.]))/i

/** A reference number looks like MLFF-NLEX-ELC-001: capitals/digits, at least two parts, at least one digit. */
function leadingRef(stem: string): string {
  const parts = stem.split(/[\s_-]+/).filter(Boolean)
  const out: string[] = []
  for (const p of parts) {
    if (!/^[A-Z0-9]+$/.test(p)) break
    if (out.length > 0 && /^(REV|R\d{1,2}|V\d{1,2})$/.test(p)) break
    out.push(p)
  }
  return out.length >= 2 && out.some((p) => /\d/.test(p)) ? out.join('-') : ''
}

export function readFileName(name: string): { doc_ref: string; title: string; revision: string } {
  let stem = stemOf(name)
  let revision = ''
  const m = REV_RE.exec(stem)
  if (m) {
    revision = m[1].toUpperCase()
    stem = stem.slice(0, m.index) + ' ' + stem.slice(m.index + m[0].length)
  }
  const ref = leadingRef(tidy(stem).replace(/ /g, '_'))
  if (ref) {
    const rest = tidy(stem).split(/[\s_-]+/).slice(ref.split('-').length).join(' ')
    return { doc_ref: ref, title: tidy(rest) || ref, revision }
  }
  const t = tidy(stem) || stemOf(name)
  return { doc_ref: t, title: t, revision }
}

const isoLocal = (ms: number) => {
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return null
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function buildTrackerFromFiles(files: ScannedFile[], opts: BuildOptions = {}): BuildResult {
  const errors: string[] = []
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }))
  const root = sorted[0]?.path.split('/')[0] ?? ''
  const typed = (opts.project ?? '').trim()

  const rows: ImportRow[] = []
  const paths: string[] = []
  const projects = new Set<string>()
  const byStatus = new Map<string, number>()
  const outside = new Map<string, Map<string, number>>() // project -> folder label -> files
  const track = normFolder(opts.trackFolder ?? '')
  let ignored = 0
  let ignoredInside = 0
  let countedTotal = 0
  const trackedFolders = new Map<string, number>()

  for (const f of sorted) {
    const parts = f.path.split('/').filter(Boolean)
    const name = parts[parts.length - 1] ?? ''
    const folders = parts.slice(0, -1) // the first one is the chosen folder itself
    const base = opts.perSubfolder ? 2 : 1 // folders above this are the chosen folder (and the project folder)

    // where is the status folder in this path? (-1 = the file is outside it)
    let at = -1
    if (track) for (let i = base; i < folders.length; i++) if (normFolder(folders[i]).includes(track)) { at = i; break }
    const isInside = !track || at >= 0

    if (!name || name.startsWith('.') || JUNK.test(name)) { ignored++; if (track && isInside) ignoredInside++; continue }

    let project: string
    if (opts.perSubfolder) project = folders.length >= 2 ? folders[1] : folders[0] ?? root
    else project = typed || folders[0] || root
    if (!project) project = 'Documents'
    let inside = folders.slice(base)

    if (track) {
      // only files inside the status folder are tracked; the folders below it are used for status / areas
      if (at < 0) {
        const label = folders.slice(base, base + 2).join(' / ') || '(main folder)'
        const m = outside.get(project) ?? new Map<string, number>()
        m.set(label, (m.get(label) ?? 0) + 1)
        outside.set(project, m)
        countedTotal++
        continue
      }
      inside = folders.slice(at + 1)
      const key = folders.slice(base, at + 1).join(' / ')
      trackedFolders.set(key, (trackedFolders.get(key) ?? 0) + 1)
    }

    // status: nearest folder with a status meaning wins; those folders are not "areas"
    let status = DEFAULT_FILE_STATUS
    for (let i = inside.length - 1; i >= 0; i--) {
      const s = folderStatus(inside[i])
      if (s) { status = s; break }
    }
    const areas = inside.filter((x) => !folderStatus(x)).map(cleanFolder).filter(Boolean)
    const { doc_ref, title, revision } = readFileName(name)

    rows.push({
      ord: rows.length + 1, project, doc_ref, title, revision, copy_type: '',
      doc_type: areas[1] ?? extOf(name), sub_area: areas[0] ?? '', transmittal_no: '',
      submission_date: isoLocal(f.modified), issued_for: '', comments_due_date: null, response_date: null,
      status, reply_due_date: null, reply_date: null, update_target_date: null, owner: '', members: '',
      remarks: folders.length > base ? `Folder: ${folders.slice(base).join(' / ')}` : '',
    })
    paths.push(f.path)
    projects.add(project)
    byStatus.set(status, (byStatus.get(status) ?? 0) + 1)
  }

  if (sorted.length === 0) errors.push('No files were found in that folder.')
  else if (rows.length === 0 && countedTotal > 0) errors.push(`None of the ${countedTotal.toLocaleString()} files is inside a folder called “${opts.trackFolder}”. Check the name, or clear it to use every file.`)
  else if (rows.length === 0) errors.push('Only temporary or hidden files were found in that folder.')

  // counts only for projects that have tracker rows; many small folders are merged so the list stays short
  const counted: { project: string; label: string; count: number }[] = []
  for (const [proj, m] of outside) {
    if (!projects.has(proj)) continue
    const list = [...m.entries()].sort((a, b) => b[1] - a[1])
    for (const [label, count] of list.slice(0, 40)) counted.push({ project: proj, label, count })
    const rest = list.slice(40)
    if (rest.length) counted.push({ project: proj, label: `Other (${rest.length} more folders)`, count: rest.reduce((n, x) => n + x[1], 0) })
  }

  const payload: ImportPayload = {
    file_name: `Folder: ${root || 'scan'}`,
    due_soon_days: null,
    projects: [...projects].map((name) => ({ code: '', name, client: '', category: 'ACTIVE' })),
    statuses: [],
    rows,
    ...(track ? { counts: counted } : {}),
  }
  const bytes = JSON.stringify(payload).length
  // one request can carry about 6 MB
  if (bytes > 5_500_000) {
    errors.push(`This folder has too many files to send in one go (${rows.length} files, about ${(bytes / 1e6).toFixed(1)} MB). Choose a smaller folder, or tick “each subfolder is a separate project” and scan the project folders one at a time.`)
  }
  const samples: Sample[] = rows.slice(0, 8).map((r, i) => ({
    path: paths[i],
    doc_ref: r.doc_ref, title: r.title, revision: r.revision, status: r.status, sub_area: r.sub_area, doc_type: r.doc_type,
  }))
  return {
    payload, root, projects: [...projects], used: rows.length, ignored, counted, countedTotal,
    total: sorted.length, ignoredInside, insideTotal: track ? rows.length + ignoredInside : null,
    trackedFolders: [...trackedFolders.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12),
    byStatus: [...byStatus.entries()].sort((a, b) => b[1] - a[1]), samples, bytes, errors,
  }
}
