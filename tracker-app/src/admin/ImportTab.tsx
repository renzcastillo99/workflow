import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { parseTrackerFile, type ImportPayload, type ParseResult } from '../lib/excel'
import { buildTrackerFromFiles, detectTrackFolder, parseStatusRules, type BuildResult, type ScannedFile } from '../lib/foldertracker'
import { useData } from '../lib/data'
import { fmtDateTime } from '../lib/format'
import { btn2Cls, btnCls, Card, inputCls, Notice } from '../components/ui'
import type { ImportLog } from '../lib/types'

interface Preview { added: number; updated: number; removed: number; status_changes: number; new_projects: number; total: number; first_load: boolean; new_statuses?: { name: string; court: string }[] }
const COURT_LABEL: Record<string, string> = { client: 'waiting on the client', egis: 'waiting on EGIS', closed: 'closed' }

export default function ImportTab() {
  const { reload, lastImport } = useData()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [payload, setPayload] = useState<ImportPayload | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [history, setHistory] = useState<ImportLog[]>([])
  const [file, setFile] = useState<{ buf: ArrayBuffer; name: string } | null>(null)
  const [needProject, setNeedProject] = useState<{ suggested: string } | null>(null)
  const [projectName, setProjectName] = useState('')
  const [readInfo, setReadInfo] = useState<ParseResult | null>(null)
  const folderRef = useRef<HTMLInputElement>(null)
  const [scan, setScan] = useState<{ files: ScannedFile[]; root: string } | null>(null)
  const [folderProject, setFolderProject] = useState('')
  const [perSub, setPerSub] = useState(false)
  const [trackFolder, setTrackFolder] = useState('')
  const [rulesText, setRulesText] = useState(() => { try { return localStorage.getItem('status_rules') ?? '' } catch { return '' } })
  const [fromName, setFromName] = useState(true)
  const [built, setBuilt] = useState<BuildResult | null>(null)

  useEffect(() => {
    api<{ imports: ImportLog[] }>('imports').then((r) => setHistory(r.imports)).catch(() => undefined)
  }, [lastImport])

  function clear() {
    setPayload(null); setErrors([]); setWarnings([]); setPreview(null); setFile(null); setNeedProject(null); setReadInfo(null); setScan(null); setBuilt(null)
    if (fileRef.current) fileRef.current.value = ''
    if (folderRef.current) folderRef.current.value = ''
  }

  async function pick(f: File | undefined) {
    if (!f) return
    clear(); setDone(null)
    const buf = await f.arrayBuffer()
    setFile({ buf, name: f.name })
    await readFile(buf, f.name, undefined)
  }

  /** the admin chose a folder: read every file name in it (nothing is uploaded) */
  async function pickFolder(list: FileList | null) {
    if (!list || list.length === 0) return
    // read the list FIRST: clearing the input empties the (live) FileList
    const files: ScannedFile[] = Array.from(list).map((f) => ({
      path: (f as File & { webkitRelativePath: string }).webkitRelativePath || f.name, size: f.size, modified: f.lastModified,
    }))
    clear(); setDone(null)
    const root = files[0]?.path.split('/')[0] ?? ''
    const track = detectTrackFolder(files)
    setScan({ files, root }); setFolderProject(root); setPerSub(false); setTrackFolder(track)
    await buildFolder(files, root, false, track)
  }

  const rebuild = () => scan && void buildFolder(scan.files, folderProject.trim(), perSub, trackFolder)

  /** turn the files into tracker rows, then ask the server for a preview (nothing is saved yet) */
  async function buildFolder(files: ScannedFile[], project: string, perSubfolder: boolean, track: string) {
    setBusy(true); setErrors([]); setPreview(null); setPayload(null); setWarnings([])
    try {
      try { localStorage.setItem('status_rules', rulesText) } catch { /* ignore */ }
      const { rules, bad } = parseStatusRules(rulesText)
      const res = buildTrackerFromFiles(files, { project, perSubfolder, trackFolder: track.trim(), statusRules: rules, statusFromName: fromName })
      if (bad.length) setWarnings([`${bad.length} status rule line(s) could not be read and were ignored (write them like  AWC = Approved with comments): ${bad.slice(0, 3).join(' | ')}`])
      setBuilt(res)
      if (res.errors.length) return setErrors(res.errors)
      const data = await api<Preview & { ok: boolean; errors?: string[] }>('import', { payload: res.payload, dry_run: true })
      if (!data.ok) return setErrors(data.errors ?? ['The folder could not be turned into a tracker.'])
      setPayload(res.payload)
      setPreview(data)
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)])
    } finally {
      setBusy(false)
    }
  }

  /** read the Excel file in the browser, then ask the server for a preview (nothing is saved yet) */
  async function readFile(buf: ArrayBuffer, name: string, project: string | undefined) {
    setBusy(true); setErrors([]); setPreview(null); setPayload(null)
    try {
      const res = await parseTrackerFile(buf, name, { project })
      setWarnings(res.warnings); setReadInfo(res)
      if (res.errors.length) return setErrors(res.errors)
      if (res.needsProject) {
        setNeedProject({ suggested: res.suggestedProject ?? '' })
        setProjectName((p) => p || res.suggestedProject || '')
        return
      }
      setNeedProject(null)
      const data = await api<Preview & { ok: boolean; errors?: string[] }>('import', { payload: res.payload, dry_run: true })
      if (!data.ok) return setErrors(data.errors ?? ['The file could not be imported.'])
      setPayload(res.payload)
      setPreview(data)
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)])
    } finally {
      setBusy(false)
    }
  }

  /** the full list of what the scan saw, so it can be compared with Windows Explorer (opens in Excel) */
  function downloadScan() {
    if (!built) return
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`
    const csv = ['Path,Size (bytes),Last modified,Result,Status', ...built.log.map((r) => [q(r.path), r.size, r.modified ?? '', r.result, q(r.status)].join(','))].join('\r\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `scan-${built.root || 'folder'}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  async function wipe() {
    const typed = window.prompt('This deletes ALL projects, documents, status history and upload history from the app. Users and logins are kept. Your real files are not touched.\n\nType DELETE to confirm.')
    if (typed === null) return
    setBusy(true); setErrors([])
    try {
      const r = await api<{ projects: number; documents: number }>('delete_all_data', { confirm: typed.trim() })
      clear()
      setDone(`All data deleted: ${r.projects} project(s) and ${r.documents} document(s) removed.`)
      await reload()
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)])
    } finally {
      setBusy(false)
    }
  }

  async function apply() {
    if (!payload) return
    setBusy(true)
    let data: { ok: boolean; errors?: string[]; added: number; updated: number; removed: number; status_changes: number }
    try {
      data = await api('import', { payload, dry_run: false })
    } catch (e) {
      setBusy(false)
      return setErrors([e instanceof Error ? e.message : String(e)])
    }
    setBusy(false)
    if (!data.ok) return setErrors(data.errors ?? ['The file could not be imported.'])
    setDone(`Done. ${data.added} added, ${data.updated} changed, ${data.removed} removed, ${data.status_changes} status changes recorded.`)
    clear()
    await reload()
  }

  return (
    <div className="space-y-4">
      <Card title="Create the tracker from a folder">
        <ol className="mb-3 list-decimal pl-5 text-sm text-slate-600">
          <li>Choose the <b>main folder</b>. The app reads <b>every file in every subfolder</b> and builds the tracker from them.</li>
          <li>Check the preview, then confirm. Everyone sees the new tracker right away.</li>
          <li>To update it later, choose the folder again. Files that were added, removed or moved (for example into an <b>Approved</b> folder) are picked up, and status changes go to each document's history.</li>
        </ol>
        <details className="mb-3 text-sm text-slate-600">
          <summary className="cursor-pointer">How each column is filled in</summary>
          <ul className="mt-1 list-disc pl-5 text-xs">
            <li><b>Folder with the status</b>: when you fill in the box below (for example <i>Document Transmittal</i>), only files inside a folder with that name are tracked and get a status. <b>All other files are only counted</b> (shown on the Dashboard by folder). Leave the box empty to track every file.</li>
            <li><b>Project</b>: the name you give below (the chosen folder by default), or each direct subfolder when you tick the box.</li>
            <li><b>Sub-project / Document type</b>: the first and second subfolder inside the project (numbers like “01_” are dropped). If there is no second subfolder, the file type (PDF, DOCX…) is shown.</li>
            <li><b>Document ref, revision, title</b>: from the file name. A reference like <code>MLFF-NLEX-ELC-001</code> and a revision like <code>Rev A</code>, <code>R2</code> are recognized. When the name has no reference, the file name itself is used.</li>
            <li><b>Submission date</b>: the file's “last modified” date.</li>
            <li><b>Status</b>: from the folder. A folder called <i>Approved</i> → Approved; <i>Approved with comments</i>; <i>Not approved</i> / <i>Rejected</i> / <i>For revision</i> → Not approved; <i>Cancelled</i> / <i>Superseded</i> → Cancelled. Every other file is <b>Submitted</b> (waiting on the client).</li>
            <li><b>Remarks</b>: the folder where the file sits. Temporary files (<code>~$…</code>, <code>Thumbs.db</code>, hidden files) are skipped.</li>
          </ul>
        </details>
        <input ref={folderRef} type="file" multiple className="hidden" disabled={busy} onChange={(e) => void pickFolder(e.target.files)}
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} />
        <button className={btnCls} disabled={busy} onClick={() => folderRef.current?.click()}>📁 {scan ? 'Choose another folder' : 'Choose folder'}</button>
        <span className="ml-3 text-xs text-slate-500">Only file names and dates are read, in your browser. No file is uploaded or changed.</span>
        {busy && <p className="mt-2 text-sm text-slate-500">Working…</p>}

        {scan && (
          <div className="mt-4 space-y-3 rounded border border-slate-200 bg-slate-50 p-3 text-sm">
            {built && (
              <ol className="space-y-2 rounded border border-slate-200 bg-white p-3">
                <li>
                  <b>Step 1 · All files in “{scan.root}”:</b> <span className="text-lg font-bold text-navy">{built.total.toLocaleString()}</span>
                  <span className="ml-1 text-xs text-slate-500">(every file in every subfolder{built.ignored > 0 ? `, including ${built.ignored.toLocaleString()} temporary/hidden file(s) that are skipped` : ''})</span>
                </li>
                <li>
                  {built.insideTotal !== null ? (
                    <>
                      <b>Step 2 · Files inside “{trackFolder.trim()}” (all its subfolders):</b> <span className="text-lg font-bold text-navy">{built.insideTotal.toLocaleString()}</span>
                      <span className="ml-1 text-xs text-slate-500">→ {built.used.toLocaleString()} tracked{built.ignoredInside > 0 ? `, ${built.ignoredInside} skipped (temporary/hidden)` : ''}</span>
                      {built.trackedFolders.length > 0 && (
                        <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">
                          {built.trackedFolders.slice(0, 6).map(([path, n]) => <li key={path}>{path}: <b>{n.toLocaleString()}</b></li>)}
                          {built.trackedFolders.length > 6 && <li>…and {built.trackedFolders.length - 6} more folder(s) with this name</li>}
                        </ul>
                      )}
                      <p className="mt-1 text-xs text-slate-600">Outside it: <b>{built.countedTotal.toLocaleString()}</b> file(s) are only counted{built.counted.length > 0 ? ` (${built.counted.slice(0, 5).map((c) => `${c.label} ${c.count.toLocaleString()}`).join(' · ')}${built.counted.length > 5 ? ' …' : ''})` : ''}.</p>
                    </>
                  ) : (
                    <><b>Step 2 · No status folder set:</b> every file is tracked (<b>{built.used.toLocaleString()}</b>). Type the folder name below (for example <i>Document Transmittal</i>) to track only that folder.</>
                  )}
                </li>
                <li>
                  <b>Step 3 · Status of the tracked files:</b>{' '}
                  {built.byStatus.length === 0 ? '–' : built.byStatus.map(([n, c]) => `${n} ${c.toLocaleString()}`).join(' · ')}
                </li>
                <li className="text-xs">
                  <details>
                    <summary className="cursor-pointer text-slate-600">Folder tree with file counts (compare with Windows Explorer)</summary>
                    <ul className="mt-1 max-h-72 overflow-auto rounded bg-slate-50 p-2 font-mono text-[11px]">
                      {built.tree.map((t) => (
                        <li key={t.path} style={{ paddingLeft: (t.depth - 1) * 14 }} className={t.inStatus ? 'font-bold text-navy' : 'text-slate-600'}>
                          {t.name} <span className="text-slate-500">— {t.total.toLocaleString()} file(s){t.direct !== t.total ? `, ${t.direct.toLocaleString()} directly in it` : ''}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-slate-500">Bold = inside the status folder. File types: {built.byExt.map(([e, n]) => `${e} ${n.toLocaleString()}`).join(' · ')}</p>
                  </details>
                  <button className="mt-1 text-navy-mid underline" onClick={downloadScan}>Download the full file list (CSV)</button>
                </li>
                <li className="text-xs text-slate-500">Check: {built.used.toLocaleString()} tracked + {built.countedTotal.toLocaleString()} counted only + {built.ignored.toLocaleString()} skipped = {(built.used + built.countedTotal + built.ignored).toLocaleString()} {built.used + built.countedTotal + built.ignored === built.total ? '✓ matches Step 1' : '✗ does not match Step 1'}</li>
              </ol>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[14rem] flex-1">
                <label className="mb-1 block text-xs font-semibold text-slate-600">Project name</label>
                <input className={inputCls} value={folderProject} disabled={perSub} onChange={(e) => setFolderProject(e.target.value)} />
              </div>
              <label className="flex items-center gap-2 pb-1.5 text-sm"><input type="checkbox" checked={perSub} onChange={(e) => setPerSub(e.target.checked)} /> Each subfolder is a separate project</label>
              <button className={btn2Cls} disabled={busy || (!perSub && !folderProject.trim())} onClick={rebuild}>Update preview</button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Folder that carries the status (optional)</label>
              <input className={inputCls} value={trackFolder} placeholder="e.g. Document Transmittal" onChange={(e) => setTrackFolder(e.target.value)} />
              <p className="mt-1 text-xs text-slate-500">Only files inside a folder with this name are tracked. Files elsewhere are just counted. Empty = track every file. The number in front (“2. ”) does not matter.</p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Status rules (optional): one per line, <code>word = Status</code></label>
              <textarea className={`${inputCls} font-mono text-xs`} rows={4} value={rulesText} onChange={(e) => setRulesText(e.target.value)}
                placeholder={'AWC = Approved with comments\nreturned = Not approved\nfor approval = Submitted'} />
              <label className="mt-1 flex items-center gap-2 text-xs"><input type="checkbox" checked={fromName} onChange={(e) => setFromName(e.target.checked)} /> Also read the status from the <b>file name</b> (for example “…_Approved.pdf”), not only from the folders</label>
              <p className="mt-1 text-xs text-slate-500">If the word appears in a file or folder name, the file gets that status (your rules first, then the built-in words Approved / Not approved / Cancelled…). Click <b>Update preview</b> to apply. Any file without a match is “Submitted”.</p>
              {built && built.commonWords.length > 0 && (
                <p className="mt-1 text-xs text-slate-600">Common words in the names inside the status folder (to help you write rules): {built.commonWords.map(([w, n]) => `${w} ${n}`).join(' · ')}</p>
              )}
            </div>
            <p className="text-xs text-slate-500">Use the same project name every time you scan this project, so it updates the same project.</p>
            {built && built.samples.length > 0 && (
              <details className="text-xs text-slate-600">
                <summary className="cursor-pointer">Check how the first files were read</summary>
                <div className="mt-1 overflow-x-auto">
                  <table className="w-full">
                    <thead><tr className="bg-slate-100 text-left"><th className="p-1">File</th><th className="p-1">Ref</th><th className="p-1">Title</th><th className="p-1">Rev</th><th className="p-1">Status</th><th className="p-1">Sub-project</th><th className="p-1">Type</th></tr></thead>
                    <tbody>{built.samples.map((x, i) => (
                      <tr key={i} className="border-b"><td className="p-1 text-slate-500">{x.path}</td><td className="p-1">{x.doc_ref}</td><td className="p-1">{x.title}</td><td className="p-1">{x.revision}</td><td className="p-1">{x.status}</td><td className="p-1">{x.sub_area}</td><td className="p-1">{x.doc_type}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              </details>
            )}
          </div>
        )}
      </Card>

      {(done || errors.length > 0 || preview || warnings.length > 0) && (
        <Card title="Result">
        {done && <Notice kind="ok">{done}</Notice>}
        {errors.length > 0 && (
          <Notice kind="error">
            <b>This was not imported ({errors.length} problem{errors.length > 1 ? 's' : ''}). Fix this and try again:</b>
            <ul className="mt-1 list-disc pl-5">{errors.slice(0, 30).map((e, i) => <li key={i}>{e}</li>)}</ul>
            {errors.length > 30 && <p>…and {errors.length - 30} more.</p>}
          </Notice>
        )}
        {preview && payload && (
          <div className="mt-4 rounded border border-slate-200 bg-slate-50 p-3">
            <h4 className="mb-2 text-sm font-bold text-navy">Preview — {payload.file_name}</h4>
            {preview.first_load && <Notice kind="info">First upload for these projects: this becomes the starting point. No status history is created for it.</Notice>}
            <ul className="mb-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
              {([['Rows', preview.total], ['New', preview.added], ['Changed', preview.updated], ['Removed', preview.removed], ['Status changes', preview.status_changes]] as [string, number][]).map(([k, v]) => (
                <li key={k} className="rounded bg-white p-2 text-center shadow-sm"><div className="text-2xl font-bold text-navy">{v}</div><div className="text-xs text-slate-500">{k}</div></li>
              ))}
            </ul>
            {preview.new_statuses && preview.new_statuses.length > 0 && (
              <p className="mb-2 text-sm text-amber-700">New status(es) found in the file and added: {preview.new_statuses.map((x) => `“${x.name}” (${COURT_LABEL[x.court] ?? x.court})`).join(', ')}. The “waiting on” side is a guess from the name.</p>
            )}
            {preview.new_projects > 0 && <p className="mb-2 text-sm text-amber-700">{preview.new_projects} new project(s) will be created. Remember to give users access to them.</p>}
            {preview.removed > 0 && <p className="mb-2 text-sm text-amber-700">⚠ {preview.removed} document(s) are in the app, in the projects of this file, but no longer in the file or folder. They will be removed (and their history).</p>}
            <div className="flex gap-2">
              <button className={btnCls} disabled={busy} onClick={() => void apply()}>Confirm &amp; update the app</button>
              <button className={btn2Cls} disabled={busy} onClick={clear}>Cancel</button>
            </div>
          </div>
        )}
        {warnings.length > 0 && (
          <details className="mt-3 text-sm text-amber-800"><summary>{warnings.length} note(s)</summary>
            <ul className="list-disc pl-5">{warnings.slice(0, 20).map((w, i) => <li key={i}>{w}</li>)}</ul></details>
        )}
        </Card>
      )}

      <details className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
        <summary className="cursor-pointer text-sm font-bold text-navy">Advanced: update from an Excel tracker instead (optional)</summary>
        <div className="mt-3">
        <ol className="mb-3 list-decimal pl-5 text-sm text-slate-600">
          <li>Choose the updated <b>.xlsx</b> file below. The app finds the list of documents by its column headings (the tab can be called “Log”, “Outgoing”…). You will see a preview first; nothing changes until you confirm.</li>
          <li>You can upload <b>one file per project</b>, one after the other. A file only replaces the projects it contains.</li>
          <li>Everyone sees the new data right away. Status changes since the last upload are added to each document's history.</li>
        </ol>
        <input ref={fileRef} type="file" accept=".xlsx" disabled={busy} className="block text-sm" onChange={(e) => void pick(e.target.files?.[0])} />
        {busy && <p className="mt-2 text-sm text-slate-500">Working…</p>}

        {needProject && file && (
          <div className="mt-4 rounded border border-sky-200 bg-sky-50 p-3">
            <p className="mb-2 text-sm"><b>This file has no “Project” column.</b> Which project do all its documents belong to?</p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[16rem] flex-1"><input className={inputCls} value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Project name, e.g. MLFF" /></div>
              <button className={btnCls} disabled={busy || !projectName.trim()} onClick={() => void readFile(file.buf, file.name, projectName.trim())}>Continue</button>
            </div>
            <p className="mt-1 text-xs text-slate-500">Use the same name every time you upload this project's file, so it updates the same project.</p>
          </div>
        )}

        {readInfo && readInfo.columns && (
          <details className="mt-3 text-sm text-slate-600">
            <summary className="cursor-pointer">How the file was read: tab “{readInfo.sheetName}”, headings on row {readInfo.headerRow}, {readInfo.columns.length} columns recognized</summary>
            <ul className="mt-1 grid gap-x-4 pl-5 sm:grid-cols-2">
              {readInfo.columns.map((c) => <li key={c.field} className="list-disc text-xs"><b>{c.field.replace(/_/g, ' ')}</b> ← “{c.header}”</li>)}
            </ul>
            {readInfo.ignoredHeaders && readInfo.ignoredHeaders.length > 0 && <p className="mt-1 text-xs text-slate-500">Not used: {readInfo.ignoredHeaders.map((h) => `“${h}”`).join(', ')}.</p>}
          </details>
        )}

        </div>
      </details>

      <Card title="Delete all data">
        <p className="mb-2 text-sm text-slate-600">Empties the tracker: all projects, documents, status history, counts and upload history. <b>Users and logins are kept</b>, and your real files are never touched. You can scan the folder again afterwards.</p>
        <button className="rounded border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50" disabled={busy} onClick={() => void wipe()}>Delete all data…</button>
      </Card>

      <Card title="Upload history">
        <table className="w-full text-xs">
          <thead><tr className="bg-slate-100 text-left"><th className="p-1">When</th><th className="p-1">By</th><th className="p-1">File</th><th className="p-1">Rows</th><th className="p-1">New</th><th className="p-1">Changed</th><th className="p-1">Removed</th><th className="p-1">Status changes</th></tr></thead>
          <tbody>
            {history.length === 0 && <tr><td colSpan={8} className="p-3 text-center text-slate-400">No uploads yet.</td></tr>}
            {history.map((h) => (
              <tr key={h.id} className="border-b"><td className="p-1">{fmtDateTime(h.imported_at)}</td><td className="p-1">{h.imported_by_name}</td><td className="p-1">{h.file_name}</td>
                <td className="p-1">{h.total_rows}</td><td className="p-1">{h.added}</td><td className="p-1">{h.updated}</td><td className="p-1">{h.removed}</td><td className="p-1">{h.status_changes}</td></tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
