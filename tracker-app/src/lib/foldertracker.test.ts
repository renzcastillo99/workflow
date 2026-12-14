import { describe, expect, it } from 'vitest'
import { buildTrackerFromFiles, detectTrackFolder, folderStatus, parseStatusRules, statusOfName, readFileName, type ScannedFile } from './foldertracker'

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime()
const f = (path: string, modified = at(2026, 3, 5)): ScannedFile => ({ path, size: 100, modified })

describe('readFileName', () => {
  it('finds ref, revision and title', () => {
    expect(readFileName('MLFF-NLEX-ELC-001_RevA_Cable Layout.pdf')).toEqual({ doc_ref: 'MLFF-NLEX-ELC-001', title: 'Cable Layout', revision: 'A' })
    expect(readFileName('MMSP_ELC_002 Method Statement R2.docx')).toMatchObject({ doc_ref: 'MMSP-ELC-002', revision: '2' })
  })
  it('uses the name itself when there is no ref', () => {
    expect(readFileName('Monthly Progress Report.pdf')).toEqual({ doc_ref: 'Monthly Progress Report', title: 'Monthly Progress Report', revision: '' })
    expect(readFileName('Site Review Notes.pdf').revision).toBe('')
    expect(readFileName('Revised Schedule.xlsx').revision).toBe('')
  })
  it('reads "Rev 3" and "(Rev B)"', () => {
    expect(readFileName('Layout plan Rev 3.pdf')).toMatchObject({ title: 'Layout plan', revision: '3' })
    expect(readFileName('Layout plan (Rev B).pdf')).toMatchObject({ title: 'Layout plan', revision: 'B' })
  })
})

describe('folderStatus', () => {
  it('maps folder names to a status', () => {
    expect(folderStatus('Approved')).toBe('Approved')
    expect(folderStatus('03_Approved')).toBe('Approved')
    expect(folderStatus('Not Approved')).toBe('Not approved')
    expect(folderStatus('Approved with comments')).toBe('Approved with comments')
    expect(folderStatus('Superseded')).toBe('Cancelled')
    expect(folderStatus('Approvals')).toBeNull() // the "Approvals" folder of the contract is an ordinary folder
    expect(folderStatus('Technical Documents')).toBeNull()
  })
})

describe('buildTrackerFromFiles', () => {
  const files = [
    f('MLFF/01_Pre Award/01_Bid Documents/ITB/ITB Notice.pdf'),
    f('MLFF/02_Post Award/04_Technical Documents/Design/DOC-001_RevB_Layout.pdf', at(2026, 4, 1)),
    f('MLFF/02_Post Award/04_Technical Documents/Approved/Design/DOC-002_Plan.pdf'),
    f('MLFF/02_Post Award/05_Correspondences/Not Approved/Letter 1.pdf'),
    f('MLFF/02_Post Award/05_Correspondences/Thumbs.db'),
    f('MLFF/~$draft.docx'),
    f('MLFF/readme.txt'),
  ]
  it('one project from the chosen folder; status from folders; temp files ignored', () => {
    const r = buildTrackerFromFiles(files)
    expect(r.errors).toEqual([])
    expect(r.projects).toEqual(['MLFF'])
    expect(r.used).toBe(5)
    expect(r.ignored).toBe(2)
    const by = (ref: string) => r.payload.rows.find((x) => x.doc_ref === ref)!
    expect(by('DOC-001')).toMatchObject({ revision: 'B', status: 'Submitted', sub_area: 'Post Award', doc_type: 'Technical Documents', submission_date: '2026-04-01' })
    expect(by('DOC-002')).toMatchObject({ status: 'Approved', sub_area: 'Post Award', doc_type: 'Technical Documents' })
    expect(by('Letter 1').status).toBe('Not approved')
    expect(by('readme').doc_type).toBe('TXT')
    expect(by('DOC-002').remarks).toBe('Folder: 02_Post Award / 04_Technical Documents / Approved / Design')
    expect(Object.fromEntries(r.byStatus)).toEqual({ Submitted: 3, Approved: 1, 'Not approved': 1 })
  })
  it('project name can be typed', () => {
    expect(buildTrackerFromFiles(files, { project: 'MLFF-NLEX' }).projects).toEqual(['MLFF-NLEX'])
  })
  it('each subfolder can be its own project', () => {
    const r = buildTrackerFromFiles([f('All/Alpha/a.pdf'), f('All/Alpha/Sub/b.pdf'), f('All/Beta/c.pdf'), f('All/loose.pdf')], { perSubfolder: true })
    expect(r.projects.sort()).toEqual(['All', 'Alpha', 'Beta'])
    expect(r.payload.rows.find((x) => x.doc_ref === 'b')!.sub_area).toBe('Sub')
  })
  it('empty folder is an error', () => {
    expect(buildTrackerFromFiles([]).errors[0]).toMatch(/No files/)
    expect(buildTrackerFromFiles([f('X/Thumbs.db')]).errors[0]).toMatch(/Only temporary/)
  })
  it('the generated rows pass the real server import', async () => {
    const { runImport, emptyData } = await import('../../netlify/lib/importer')
    const r = buildTrackerFromFiles(files)
    const out = runImport(emptyData(), r.payload as never, { name: 'T' }, new Date('2026-05-01'), () => 'id')
    expect(out.ok).toBe(true)
    if (out.ok) {
      expect(out.summary.total).toBe(5)
      expect(out.summary.new_statuses.map((s) => s.name)).toEqual(['Not approved'])
    }
  })
  it('moving a file into Approved is recorded as a status change on the next scan', async () => {
    const { runImport, emptyData } = await import('../../netlify/lib/importer')
    const a = buildTrackerFromFiles([f('P/Design/DOC-001_Layout.pdf')])
    const first = runImport(emptyData(), a.payload as never, { name: 'T' }, new Date('2026-05-01'), () => 'id')
    if (!first.ok) throw new Error('first import failed')
    const b = buildTrackerFromFiles([f('P/Approved/Design/DOC-001_Layout.pdf')])
    const second = runImport(first.data, b.payload as never, { name: 'T' }, new Date('2026-05-02'), () => 'id2')
    expect(second.ok && second.summary.status_changes).toBe(1)
  })
})

describe('only the Document Transmittal folder carries the status; other files are counted', () => {
  const T = 'MLFF/C_DOCUMENT_CONTROL/C04_TRANSMITTALS/04_Outgoing/NLEX'
  const files = [
    f(`${T}/2. Document Transmittal/Approved/EHSS/MLFF-EGIS-001_RevA_Plan.pdf`),
    f(`${T}/2. Document Transmittal/Submitted/MLFF-EGIS-002_Report.pdf`),
    f(`${T}/2. Document Transmittal/Not Approved/Letter.pdf`),
    f(`${T}/1. Cover Letters/Letter 1.pdf`),
    f(`${T}/1. Cover Letters/Letter 2.pdf`),
    f(`${T}/3. Drafts/Approved/Draft.pdf`),
    f('MLFF/C_DOCUMENT_CONTROL/C05_Other/x.pdf'),
  ]
  it('detects the folder name', () => {
    expect(detectTrackFolder(files)).toBe('Document Transmittal')
    expect(detectTrackFolder([f('A/B/c.pdf')])).toBe('')
  })
  it('tracks only files inside it, counts the rest, ignores numbering in the name', () => {
    const r = buildTrackerFromFiles(files, { trackFolder: 'document transmittal' })
    expect(r.errors).toEqual([])
    expect(r.used).toBe(3)
    expect(r.countedTotal).toBe(4)
    const by = (ref: string) => r.payload.rows.find((x) => x.doc_ref === ref)!
    expect(by('MLFF-EGIS-001')).toMatchObject({ status: 'Approved', sub_area: 'EHSS', revision: 'A' })
    expect(by('MLFF-EGIS-002').status).toBe('Submitted')
    expect(by('Letter').status).toBe('Not approved')
    // an "Approved" folder OUTSIDE the transmittal folder gives no status: the file is only counted
    expect(r.payload.rows.some((x) => x.doc_ref === 'Draft')).toBe(false)
    const labels = Object.fromEntries(r.counted.map((c) => [c.label, c.count]))
    expect(labels['C_DOCUMENT_CONTROL / C04_TRANSMITTALS']).toBe(3)
    expect(labels['C_DOCUMENT_CONTROL / C05_Other']).toBe(1)
    expect(r.payload.counts).toEqual(r.counted)
  })
  it('reports every step so the numbers can be checked: total = tracked + counted only + skipped', () => {
    const more = [...files, f(`${T}/2. Document Transmittal/Approved/Thumbs.db`), f(`${T}/1. Cover Letters/~$x.docx`)]
    const r = buildTrackerFromFiles(more, { trackFolder: 'Document Transmittal' })
    expect(r.total).toBe(9) // step 1: every file
    expect(r.insideTotal).toBe(4) // step 2: 3 tracked + 1 temp file inside the transmittal folder
    expect(r.ignoredInside).toBe(1)
    expect(r.used + r.countedTotal + r.ignored).toBe(r.total)
    expect(r.trackedFolders).toEqual([['C_DOCUMENT_CONTROL / C04_TRANSMITTALS / 04_Outgoing / NLEX / 2. Document Transmittal', 3]])
    expect(Object.fromEntries(r.byStatus)).toEqual({ Approved: 1, Submitted: 1, 'Not approved': 1 })
    // folder tree for checking against Explorer: cumulative counts, status folder marked, one log line per file
    const tt = Object.fromEntries(r.tree.map((x) => [x.path, x]))
    expect(tt['MLFF'].total).toBe(9)
    expect(tt['MLFF / C_DOCUMENT_CONTROL / C04_TRANSMITTALS / 04_Outgoing / NLEX / 2. Document Transmittal']).toMatchObject({ total: 4, direct: 0, inStatus: true })
    expect(tt['MLFF / C_DOCUMENT_CONTROL / C04_TRANSMITTALS / 04_Outgoing / NLEX / 1. Cover Letters']).toMatchObject({ total: 3, inStatus: false })
    expect(r.log).toHaveLength(9)
    expect(r.log.filter((l) => l.result === 'skipped')).toHaveLength(2)
    expect(r.byExt[0]).toEqual(['PDF', 7])
    expect(buildTrackerFromFiles(files).insideTotal).toBeNull() // without a status folder there is no step 2 subset
  })
  it('errors with a clear message when no file is inside such a folder', () => {
    expect(buildTrackerFromFiles(files, { trackFolder: 'Nonexistent' }).errors[0]).toMatch(/None of the 7 files/)
  })
  it('counts are stored per project, replaced on rescan, and hidden from users without access', async () => {
    const { runImport, emptyData } = await import('../../netlify/lib/importer')
    const a = buildTrackerFromFiles(files, { trackFolder: 'Document Transmittal' })
    const first = runImport(emptyData(), a.payload as never, { name: 'T' }, new Date('2026-05-01'), () => 'pid')
    if (!first.ok) throw new Error('import failed')
    expect(first.data.counts!.pid.reduce((n, c) => n + c.count, 0)).toBe(4)
    const b = buildTrackerFromFiles(files.slice(0, 4), { trackFolder: 'Document Transmittal' })
    const second = runImport(first.data, b.payload as never, { name: 'T' }, new Date('2026-05-02'), () => 'pid2')
    if (!second.ok) throw new Error('import failed')
    expect(second.data.counts!.pid.reduce((n, c) => n + c.count, 0)).toBe(1)
  })
})

describe('status from the file name and from your own rules', () => {
  const T = 'MLFF/Out/NLEX/2. Document Transmittal'
  it('reads built-in status words in the file name, also with underscores', () => {
    const r = buildTrackerFromFiles([
      f(`${T}/MLFF-EGIS-001_Plan_Approved.pdf`), f(`${T}/MLFF-EGIS-002_Plan_Not_Approved.pdf`), f(`${T}/MLFF-EGIS-003_Plan.pdf`),
      f(`${T}/Approved/MLFF-EGIS-004_Plan.pdf`),
    ], { trackFolder: 'Document Transmittal' })
    const st = (ref: string) => r.payload.rows.find((x) => x.doc_ref === ref)!.status
    expect(st('MLFF-EGIS-001')).toBe('Approved')
    expect(st('MLFF-EGIS-002')).toBe('Not approved')
    expect(st('MLFF-EGIS-003')).toBe('Submitted')
    expect(st('MLFF-EGIS-004')).toBe('Approved')
  })
  it('the file name can be switched off', () => {
    const r = buildTrackerFromFiles([f(`${T}/DOC-001_Plan_Approved.pdf`)], { trackFolder: 'Document Transmittal', statusFromName: false })
    expect(r.payload.rows[0].status).toBe('Submitted')
  })
  it('own rules win, match whole words only, and work in folder names', () => {
    const { rules, bad } = parseStatusRules('AWC = Approved with comments\n# a comment\nreturned -> Not approved\nbroken line\n')
    expect(bad).toEqual(['broken line'])
    expect(statusOfName('Plan_AWC_RevA', rules)).toBe('Approved with comments')
    expect(statusOfName('Awcraft plan', rules)).toBeNull()
    const r = buildTrackerFromFiles([f(`${T}/DOC-010_Plan_AWC.pdf`), f(`${T}/Returned/DOC-011_Plan.pdf`), f(`${T}/DOC-012_Approved_AWC.pdf`)], { trackFolder: 'Document Transmittal', statusRules: rules })
    const st = (ref: string) => r.payload.rows.find((x) => x.doc_ref === ref)!.status
    expect(st('DOC-010')).toBe('Approved with comments')
    expect(st('DOC-011')).toBe('Not approved')
    expect(st('DOC-012')).toBe('Approved with comments') // your rule beats the built-in word
    expect(r.payload.rows.find((x) => x.doc_ref === 'DOC-011')!.sub_area).toBe('') // "Returned" is a status folder, not an area
  })
  it('lists the most common words to help writing rules', () => {
    const r = buildTrackerFromFiles([f(`${T}/A-1_Layout_Rejected.pdf`), f(`${T}/A-2_Layout_Rejected.pdf`), f(`${T}/A-3_Cable.pdf`)], { trackFolder: 'Document Transmittal' })
    expect(r.commonWords[0]).toEqual(['layout', 2])
    expect(r.commonWords.map((w) => w[0])).toContain('rejected')
  })
})
