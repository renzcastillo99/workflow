import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useData } from '../lib/data'
import { analyze, toEntry, type Analysis, type DocResult, type FileEntry } from '../lib/foldercheck'
import { csvCell, fmtDate } from '../lib/format'
import { btn2Cls, btnCls, Card, Field, inputCls, Notice } from '../components/ui'

const Th = ({ children }: { children: ReactNode }) => <th className="border border-slate-300 bg-navy px-2 py-1 text-left text-xs text-white">{children}</th>
const Td = ({ children, cls = '' }: { children: ReactNode; cls?: string }) => <td className={`border border-slate-200 px-2 py-1 align-top text-xs ${cls}`}>{children}</td>

function DocRows({ rows, projectName, showFiles }: { rows: DocResult[]; projectName: (id: string) => string; showFiles: boolean }) {
  if (rows.length === 0) return <p className="py-2 text-sm text-slate-400">Nothing here 🎉</p>
  return (
    <table className="w-full border-collapse">
      <thead><tr><Th>#</Th><Th>Document Ref.</Th><Th>Title</Th><Th>Project</Th><Th>Rev</Th><Th>Tracker status</Th><Th>{showFiles ? 'Where the file is now' : 'Owner'}</Th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.doc.id}>
            <Td>{i + 1}</Td><Td cls="font-semibold">{r.doc.doc_ref}</Td><Td>{r.doc.title}</Td><Td>{projectName(r.doc.project_id)}</Td>
            <Td>{r.doc.revision}</Td><Td>{r.doc.status}</Td>
            <Td>{showFiles ? r.files.map((f) => <div key={f.path} className="break-all">{f.folders.slice(1).join(' / ') || '(top folder)'} / <b>{f.name}</b>{f.via === 'title' && <span className="ml-1 rounded bg-sky-100 px-1 text-[10px] text-sky-800">matched by title</span>}</div>) : r.doc.owner}</Td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Tile({ label, value, tone }: { label: string; value: number; tone: 'navy' | 'red' | 'amber' | 'green' | 'grey' }) {
  const c = { navy: 'text-navy', red: 'text-red-600', amber: 'text-amber-600', green: 'text-emerald-600', grey: 'text-slate-500' }[tone]
  return <div className="rounded border border-slate-200 bg-white p-2 text-center"><div className={`text-3xl font-bold ${c}`}>{value}</div><div className="text-[11px] text-slate-500">{label}</div></div>
}

const SHOW_MAX = 300
function downloadCsv(files: FileEntry[]) {
  const csv = ['File,Folder', ...files.map((f) => [csvCell(f.name), csvCell(f.folders.join(' / '))].join(','))].join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }))
  a.download = 'files-not-in-tracker.csv'
  a.click()
  URL.revokeObjectURL(a.href)
}
const filesTable = (files: FileEntry[]) =>
  files.length === 0 ? <p className="py-2 text-sm text-slate-400">Nothing here 🎉</p> : (
    <>
      <table className="w-full border-collapse">
        <thead><tr><Th>#</Th><Th>File</Th><Th>Folder</Th></tr></thead>
        <tbody>{files.slice(0, SHOW_MAX).map((f, i) => <tr key={f.path}><Td>{i + 1}</Td><Td cls="break-all font-semibold">{f.name}</Td><Td cls="break-all">{f.folders.join(' / ')}</Td></tr>)}</tbody>
      </table>
      {files.length > SHOW_MAX && (
        <p className="mt-2 text-xs text-slate-600">Showing the first {SHOW_MAX} of {files.length}.{' '}
          <button className="text-navy-mid underline print:hidden" onClick={() => downloadCsv(files)}>Download the full list (CSV)</button></p>
      )}
    </>
  )

export default function FolderCheck() {
  const { all, projects, statuses, projectName, today } = useData()
  const input = useRef<HTMLInputElement>(null)
  const [entries, setEntries] = useState<FileEntry[] | null>(null)
  const [rootName, setRootName] = useState('')
  const [projectId, setProjectId] = useState('All')
  const [keyword, setKeyword] = useState('approved')
  const [matchTitle, setMatchTitle] = useState(true)
  const [approved, setApproved] = useState<Set<string>>(() => new Set(['Approved', 'No revision needed']))

  function pick(list: FileList | null) {
    if (!list || list.length === 0) return
    const es = Array.from(list).map((f) => toEntry((f as File & { webkitRelativePath: string }).webkitRelativePath || f.name))
    setEntries(es)
    setRootName(es[0]?.folders[0] ?? '')
  }

  const docs = useMemo(() => all.filter((d) => projectId === 'All' || d.project_id === projectId), [all, projectId])
  const a: Analysis | null = useMemo(() => (entries ? analyze(entries, docs, { approvedKeyword: keyword, approvedStatuses: approved, matchTitle }) : null), [entries, docs, keyword, approved, matchTitle])
  const by = (s: DocResult['state']) => a?.results.filter((r) => r.state === s) ?? []
  const toggle = (name: string) => setApproved((o) => { const n = new Set(o); if (n.has(name)) n.delete(name); else n.add(name); return n })

  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <Card title="Folder check: compare a folder with the tracker">
          <ol className="mb-3 list-decimal pl-5 text-sm text-slate-600">
            <li>Click <b>Choose folder</b> and pick the main folder. <b>All its subfolders are read too.</b></li>
            <li>The app matches each file to the tracker by the <b>Document Ref. No.</b> in the file name (or by the <b>title</b>, if the name has no ref), and checks whether approved documents are already in the <b>Approved</b> folder.</li>
            <li>Click <b>Print / Save as PDF</b> to get the result as a PDF.</li>
          </ol>
          <Notice kind="info">🔒 <b>Nothing is uploaded.</b> Only the file names and folder names are read, inside your own browser. The files themselves are never opened or sent anywhere.</Notice>
          <div className="grid gap-x-4 sm:grid-cols-3">
            <Field label="Compare with project">
              <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="All">All projects</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field label="Approved folder name contains" hint='Any folder with this text in its name counts as the Approved folder.'>
              <input className={inputCls} value={keyword} onChange={(e) => setKeyword(e.target.value)} />
            </Field>
            <Field label="These tracker statuses mean “approved”" hint="Their files should be in the Approved folder.">
              <div className="max-h-28 overflow-y-auto rounded border border-slate-200 p-2">
                {statuses.map((s) => (
                  <label key={s.name} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={approved.has(s.name)} onChange={() => toggle(s.name)} />{s.name}</label>
                ))}
              </div>
            </Field>
          </div>
          <label className="mb-3 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={matchTitle} onChange={(e) => setMatchTitle(e.target.checked)} />
            <span>Also match by <b>document title</b> when the file name has no Document Ref. No.<br /><span className="text-xs text-slate-500">The title in the tracker must appear (almost) fully in the file name, or the other way round. Matches made this way are tagged “matched by title”, so check them.</span></span>
          </label>
          <input ref={input} type="file" multiple className="hidden" onChange={(e) => pick(e.target.files)}
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} />
          <div className="flex flex-wrap gap-2">
            <button className={btnCls} onClick={() => input.current?.click()}>📁 {entries ? 'Choose another folder' : 'Choose folder'}</button>
            {a && <button className={btn2Cls} onClick={() => window.print()}>🖨 Print / Save as PDF</button>}
          </div>
        </Card>
      </div>

      {a && (
        <>
          <div className="rounded-lg bg-navy px-4 py-3 text-white print:rounded-none">
            <h1 className="text-lg font-bold">FOLDER CHECK – FILES vs TRACKER</h1>
            <p className="text-xs text-white/80">
              Checked on: {fmtDate(today)} &nbsp;|&nbsp; Folder: {rootName || '—'} &nbsp;|&nbsp; Project: {projectId === 'All' ? 'All projects' : projectName(projectId)}
              &nbsp;|&nbsp; Approved folder: “{keyword}”
            </p>
          </div>

          {docs.length === 0 && (
            <Notice kind="error">
              <b>The tracker in the app has no documents{projectId === 'All' ? '' : ' for this project'}, so nothing can be matched.</b>{' '}
              {projectId === 'All' ? 'An admin must first upload the Excel tracker (Admin → Upload Excel). Every file below is listed as “not in the tracker” only because of that.' : 'Choose “All projects”, or pick a project that has documents.'}
            </Notice>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7 print:grid-cols-7">
            <Tile label="Files read" value={a.scanned} tone="navy" />
            <Tile label="Approved & in Approved folder" value={by('approved-ok').length} tone="green" />
            <Tile label="Approved: move the file" value={by('move').length} tone="red" />
            <Tile label="In Approved folder, tracker not approved" value={by('early').length} tone="amber" />
            <Tile label="Tracker row, no file found" value={by('no-file').length} tone="amber" />
            <Tile label="Files not in the tracker" value={a.orphans.length} tone="grey" />
            <Tile label="Needs checking (revision?)" value={a.ambiguous.length} tone="grey" />
          </div>
          {a.ignored > 0 && <p className="text-xs text-slate-500">{a.ignored} system file(s) such as Thumbs.db were skipped.</p>}

          <Card title={<span className="text-red-600">A. APPROVED IN THE TRACKER – MOVE THE FILE TO THE APPROVED FOLDER ({by('move').length})</span>}>
            <DocRows rows={by('move')} projectName={projectName} showFiles />
          </Card>
          <Card title={<span className="text-amber-600">B. IN THE APPROVED FOLDER, BUT THE TRACKER SAYS NOT APPROVED ({by('early').length})</span>}>
            <p className="mb-1 text-xs text-slate-500">Either update the status in the Excel tracker, or the file was moved too early.</p>
            <DocRows rows={by('early')} projectName={projectName} showFiles />
          </Card>
          <Card title={<span className="text-amber-600">C. IN THE TRACKER, BUT NO FILE FOUND ({by('no-file').length})</span>}>
            <DocRows rows={by('no-file')} projectName={projectName} showFiles={false} />
          </Card>
          <Card title={`D. FILES NOT FOUND IN THE TRACKER (${a.orphans.length})`}>
            <p className="mb-1 text-xs text-slate-500">The file name has no Document Ref. No. and no title from the tracker (for the selected project).</p>
            {filesTable(a.orphans)}
          </Card>
          <Card title={`E. NEEDS CHECKING – SEVERAL REVISIONS WITH THE SAME REF. (${a.ambiguous.length})`}>
            {a.ambiguous.length === 0 ? <p className="py-2 text-sm text-slate-400">Nothing here 🎉</p> : (
              <table className="w-full border-collapse">
                <thead><tr><Th>#</Th><Th>File</Th><Th>Folder</Th><Th>Could be revision</Th></tr></thead>
                <tbody>{a.ambiguous.map((x, i) => <tr key={x.file.path}><Td>{i + 1}</Td><Td cls="break-all font-semibold">{x.file.name}</Td><Td cls="break-all">{x.file.folders.join(' / ')}</Td>
                  <Td>{x.candidates.map((d) => `${d.revision ?? '(none)'} – ${d.status}`).join(';  ')}</Td></tr>)}</tbody>
              </table>
            )}
          </Card>
          <Card title={`F. ALL GOOD – APPROVED AND ALREADY IN THE APPROVED FOLDER (${by('approved-ok').length})`}>
            <DocRows rows={by('approved-ok')} projectName={projectName} showFiles />
          </Card>
        </>
      )}
    </div>
  )
}
