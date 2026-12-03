// Compares the files found in a folder (and all its subfolders) with the tracker.
// Only file NAMES and FOLDER names are used. Nothing is uploaded or opened.
import type { DocC } from './logic'

export interface FileEntry { path: string; name: string; folders: string[] }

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
  for (const f of files) {
    const hit = refsIn(f.name, refs)
    if (hit.length === 0) { orphans.push(f); continue }
    const cands = hit.flatMap((h) => byRef.get(h) ?? [])
    let chosen = cands
    if (cands.length > 1) {
      const byRev = cands.filter((d) => revisionMatches(f.name, d.revision))
      if (byRev.length === 1) chosen = byRev
      else { ambiguous.push({ file: f, candidates: cands }); continue }
    }
    for (const d of chosen) attached.set(d.id, [...(attached.get(d.id) ?? []), f])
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
