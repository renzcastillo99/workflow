import { describe, expect, it } from 'vitest'
import { analyze, toEntry } from './foldercheck'
import type { DocC } from './logic'

const doc = (id: string, ref: string, status: string, revision: string | null = null, title = 't' + id): DocC =>
  ({ id, doc_ref: ref, status, revision, title, project_id: 'p' }) as unknown as DocC
const f = (p: string) => toEntry(p)
const state = (a: ReturnType<typeof analyze>, id: string) => a.results.find((r) => r.doc.id === id)!.state
const filesOf = (a: ReturnType<typeof analyze>, id: string) => a.results.find((r) => r.doc.id === id)!.files

describe('folder check', () => {
  it('reads files in every subfolder and matches them by reference', () => {
    const docs = [doc('1', 'MMSP-ELC-001', 'Submitted'), doc('2', 'MMSP-ELC-002', 'Approved'), doc('3', 'MMSP-ELC-003', '')]
    const a = analyze([
      f('Root/Submitted/Electrical/MMSP-ELC-001_RevA.pdf'),
      f('Root/A/B/C/D/MMSP-ELC-002_RevB.pdf'),
      f('Root/random/notes.docx'),
      f('Root/Thumbs.db'),
    ], docs, {})
    expect(a.scanned).toBe(3)
    expect(a.ignored).toBe(1)
    expect(state(a, '1')).toBe('matched')
    expect(state(a, '2')).toBe('matched')
    expect(state(a, '3')).toBe('no-file')
    expect(filesOf(a, '2')[0].folders).toEqual(['Root', 'A', 'B', 'C', 'D'])
    expect(a.orphans.map((x) => x.name)).toEqual(['notes.docx'])
  })
  it('does not mix up DOC-1 and DOC-10, and ignores separators and case', () => {
    const docs = [doc('1', 'DOC-1', 'Submitted'), doc('10', 'DOC-10', 'Submitted'), doc('x', 'MMSP_ELC 7', 'Submitted')]
    const a = analyze([f('r/DOC-10 Rev0.pdf'), f('r/mmsp-elc-7.pdf')], docs, {})
    expect(state(a, '10')).toBe('matched')
    expect(state(a, '1')).toBe('no-file')
    expect(state(a, 'x')).toBe('matched')
    expect(filesOf(analyze([f('r/DOC-1A.pdf')], docs, {}), '1')).toHaveLength(1)
  })
  it('uses the revision to pick between rows with the same reference, else asks for a check', () => {
    const docs = [doc('a', 'DOC-5', 'Approved', 'A'), doc('b', 'DOC-5', 'Submitted', 'B')]
    const a = analyze([f('r/DOC-5_RevA.pdf'), f('r/DOC-5_B.pdf'), f('r/DOC-5.pdf')], docs, {})
    expect(filesOf(a, 'a').map((x) => x.name)).toEqual(['DOC-5_RevA.pdf'])
    expect(filesOf(a, 'b').map((x) => x.name)).toEqual(['DOC-5_B.pdf'])
    expect(a.ambiguous.map((x) => x.file.name)).toEqual(['DOC-5.pdf'])
  })
  it('matches by TITLE when the file name has no reference number', () => {
    const docs = [
      doc('1', 'MMSP-001', 'Submitted', null, 'Control Cable Schedule'),
      doc('2', 'MMSP-002', '', null, 'Power Load Calculation for Substation'),
      doc('3', 'MMSP-003', 'Submitted', null, 'Method Statement for Trenching'),
    ]
    const a = analyze([f('R/Submitted/Control Cable Schedule Rev A.pdf'), f('R/Power Load Calculation.pdf'), f('R/Misc/lunch menu.pdf')], docs, {})
    expect(filesOf(a, '1')[0].via).toBe('title')
    expect(state(a, '2')).toBe('matched')
    expect(state(a, '3')).toBe('no-file')
    expect(a.orphans.map((x) => x.name)).toEqual(['lunch menu.pdf'])
  })
  it('title matching can be turned off, and a reference number always wins over the title', () => {
    const docs = [doc('1', 'MMSP-001', 'Submitted', null, 'Control Cable Schedule'), doc('2', 'MMSP-002', 'Submitted', null, 'Control Cable Schedule Layout')]
    expect(analyze([f('r/Control Cable Schedule.pdf')], docs, { matchTitle: false }).orphans).toHaveLength(1)
    const a = analyze([f('r/MMSP-002 Control Cable Schedule.pdf')], docs, {})
    expect(filesOf(a, '2')[0].via).toBe('ref')
    expect(filesOf(a, '1')).toHaveLength(0)
  })
  it('same title on several revisions: uses the revision in the file name, else asks', () => {
    const docs = [doc('a', 'X-1', 'Approved', 'A', 'Cable Tray Layout Plan'), doc('b', 'X-2', 'Submitted', 'B', 'Cable Tray Layout Plan')]
    const a = analyze([f('r/Cable Tray Layout Plan Rev A.pdf'), f('r/Cable Tray Layout Plan.pdf')], docs, {})
    expect(state(a, 'a')).toBe('matched')
    expect(state(a, 'b')).toBe('no-file')
    expect(a.ambiguous.map((x) => x.file.name)).toEqual(['Cable Tray Layout Plan.pdf'])
  })
  it('a cancelled document without a file is not flagged', () => {
    expect(state(analyze([], [doc('1', 'X-1', 'Cancelled')], {}), '1')).toBe('skipped')
  })
})
