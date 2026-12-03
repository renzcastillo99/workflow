// Compares the files found in a folder (and all its subfolders) with the tracker.
// Only file NAMES and FOLDER names are used. Nothing is uploaded or opened.
import type { DocC } from './logic'

export interface FileEntry { path: string; name: string; folders: string[]; via?: 'ref' | 'title' }

export type State = 'approved-ok' | 'move' | 'early' | 'in-progress' | 'no-file' | 'skipped'
export interface DocResult { doc: DocC; files: FileEntry[]; state: State }
export interface Ambiguous { file: FileEntry; candidates: DocC[] }
export interface Analysis {
  results: DocResult[]
  orphans: FileEntry[]
  ambiguous: Ambiguous[]
  ignored: number
  scanned: number
}
export interface Options {
  /** a folder whose name contains this text counts as the Approved folder */
  approvedKeyword: string
  /** tracker statuses that mean "approved": the file should then sit in the Approved folder */
  approvedStatuses: Set<string>
  /** when the file name has no Document Ref. No., try to match the document TITLE instead */
  matchTitle?: boolean
}

const JUNK = /^(thumbs\.db|desktop\.ini|\.ds_store|~\$.*|.*\.tmp|\.\_.*)$/i

export function toEntry(relativePath: string): FileEntry {
  const parts = relativePath.split('/').filter(Boolean)
  const name = parts[parts.length - 1] ?? relativePath
  return { path: parts.join('/'), name, folders: parts.slice(0, -1) }
}

/** "MMSP_ELC 001" and "mmsp-elc-001" become the same text */
const norm = (s: string) => s.toLowerCase().replace(/[\s_\-./\\]+/g, '-').replace(/^-+|-+$/g, '')
const stem = (name: string) => name.replace(/\.[A-Za-z0-9]{1,5}$/, '')

export function inApprovedFolder(f: FileEntry, keyword: string): boolean {
  const k = keyword.trim().toLowerCase()
  if (!k) return false
  return f.folders.some((seg) => {
    const s = seg.toLowerCase()
    return s.includes(k) && !/(not|un|non)[\s_-]*approved/.test(s)
  })
}

/** Which tracker references appear in this file name? Longest reference wins ("DOC-10" beats "DOC-1"). */
function refsIn(fileName: string, refs: Map<string, string>): string[] {
  const text = norm(stem(fileName))
  let best: string[] = []
  let bestLen = 0
  for (const [n, original] of refs) {
    if (!n) continue
    let from = 0
    let hit = false
    for (;;) {
      const i = text.indexOf(n, from)
      if (i < 0) break
      const before = i === 0 ? '' : text[i - 1]
      const after = text[i + n.length] ?? ''
      // "DOC-1" must not match inside "DOC-10" or "XDOC-1"; letters after it ("DOC-001A") are fine (revision)
      if (!/[a-z0-9]/.test(before) && !/[0-9]/.test(after)) { hit = true; break }
      from = i + 1
    }
    if (!hit) continue
    if (n.length > bestLen) { best = [original]; bestLen = n.length }
    else if (n.length === bestLen) best.push(original)
  }
  return best
}

// ---- matching by title (for file names that do not contain the reference number)
const STOP = new Set(['the', 'of', 'and', 'for', 'to', 'in', 'on', 'at', 'a', 'an', 'pdf', 'doc', 'docx', 'xlsx', 'dwg', 'rev', 'revision', 'copy', 'final', 'signed', 'scan', 'scanned'])
export function tokens(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1 && !STOP.has(t))
}
/** 0..1: how well the file name stands for this title (either one may be a shortened form of the other) */
export function titleScore(fileName: string, title: string): number {
  const T = [...new Set(tokens(title))]
  const F = [...new Set(tokens(stem(fileName)))]
  if (T.length === 0 || F.length === 0) return 0
  const fset = new Set(F), tset = new Set(T)
  const common = T.filter((t) => fset.has(t)).length
  const coverTitle = common / T.length     // file name contains the whole title
  const coverFile = common / F.length      // title contains the whole file name
  if (T.length >= 2 && coverTitle >= 0.8) return coverTitle
  if (F.length >= 3 && coverFile >= 0.9 && common >= 3) return coverFile * 0.95
  void tset
  return 0
}

function revisionMatches(fileName: string, revision: string | null): boolean {
  if (!revision) return false
  const rv = norm(revision).replace(/^rev(ision)?-?/, '')
  if (!rv) return false
  const tokens = norm(stem(fileName)).split('-')
  return tokens.some((t) => t === rv || t.replace(/^rev(ision)?/, '') === rv)
}

export function analyze(entries: FileEntry[], docs: DocC[], opt: Options): Analysis {
  const files = entries.filter((f) => !JUNK.test(f.name))
  const byRef = new Map<string, DocC[]>()
  const refs = new Map<string, string>()
  for (const d of docs) {
    const n = norm(d.doc_ref)
    if (!n) continue
    refs.set(n, n)
    byRef.set(n, [...(byRef.get(n) ?? []), d])
  }

  const attached = new Map<string, FileEntry[]>()
  const orphans: FileEntry[] = []
  const ambiguous: Ambiguous[] = []
  const attach = (d: DocC, f: FileEntry, via: 'ref' | 'title') => attached.set(d.id, [...(attached.get(d.id) ?? []), { ...f, via }])
  const withRevision = (f: FileEntry, cands: DocC[]): DocC[] | null => {
    if (cands.length === 1) return cands
    const byRev = cands.filter((d) => revisionMatches(f.name, d.revision))
    return byRev.length === 1 ? byRev : null
  }
  for (const f of files) {
    const hit = refsIn(f.name, refs)
    if (hit.length > 0) {
      const cands = hit.flatMap((h) => byRef.get(h) ?? [])
      const chosen = withRevision(f, cands)
      if (!chosen) { ambiguous.push({ file: f, candidates: cands }); continue }
      for (const d of chosen) attach(d, f, 'ref')
      continue
    }
    if (opt.matchTitle !== false) {
      let best = 0
      let top: DocC[] = []
      for (const d of docs) {
        const sc = titleScore(f.name, d.title)
        if (sc === 0) continue
        if (sc > best + 1e-9) { best = sc; top = [d] } else if (Math.abs(sc - best) <= 1e-9) top.push(d)
      }
      if (top.length > 0) {
        const chosen = withRevision(f, top)
        if (!chosen) { ambiguous.push({ file: f, candidates: top }); continue }
        for (const d of chosen) attach(d, f, 'title')
        continue
      }
    }
    orphans.push(f)
  }

  const results: DocResult[] = docs.map((doc) => {
    const fs = attached.get(doc.id) ?? []
    const wantsApproved = opt.approvedStatuses.has(doc.status)
    const someApproved = fs.some((f) => inApprovedFolder(f, opt.approvedKeyword))
    let state: State
    if (fs.length === 0) state = /cancel/i.test(doc.status) ? 'skipped' : 'no-file'
    else if (wantsApproved) state = someApproved ? 'approved-ok' : 'move'
    else state = someApproved ? 'early' : 'in-progress'
    return { doc, files: fs, state }
  })
  return { results, orphans, ambiguous, ignored: entries.length - files.length, scanned: files.length }
}
