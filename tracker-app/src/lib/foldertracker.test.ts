import { describe, expect, it } from 'vitest'
import { buildTrackerFromFiles, folderStatus, readFileName, type ScannedFile } from './foldertracker'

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
