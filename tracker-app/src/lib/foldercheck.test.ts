import { describe, expect, it } from 'vitest'
import { analyze, inApprovedFolder, toEntry } from './foldercheck'
import type { DocC } from './logic'

const doc = (id: string, ref: string, status: string, revision: string | null = null): DocC =>
  ({ id, doc_ref: ref, status, revision, title: 't' + id, project_id: 'p' }) as unknown as DocC
const opt = { approvedKeyword: 'approved', approvedStatuses: new Set(['Approved', 'No revision needed']) }
const f = (p: string) => toEntry(p)
const state = (a: ReturnType<typeof analyze>, id: string) => a.results.find((r) => r.doc.id === id)!.state

describe('folder check', () => {
  it('reads files in every subfolder and matches them by reference', () => {
    const docs = [doc('1', 'MMSP-ELC-001', 'Submitted'), doc('2', 'MMSP-ELC-002', 'Approved'), doc('3', 'MMSP-ELC-003', 'Submitted')]
    const a = analyze([
      f('Root/Submitted/Electrical/MMSP-ELC-001_RevA.pdf'),
      f('Root/Approved/MMSP-ELC-002_RevB.pdf'),
      f('Root/random/notes.docx'),
      f('Root/Thumbs.db'),
    ], docs, opt)
    expect(a.scanned).toBe(3)
    expect(a.ignored).toBe(1)
    expect(state(a, '1')).toBe('in-progress')
    expect(state(a, '2')).toBe('approved-ok')
    expect(state(a, '3')).toBe('no-file')
    expect(a.orphans.map((x) => x.name)).toEqual(['notes.docx'])
  })
  it('flags approved documents whose file has not been moved to the Approved folder', () => {
    const a = analyze([f('R/Working/MMSP-001.pdf')], [doc('1', 'MMSP-001', 'Approved')], opt)
    expect(state(a, '1')).toBe('move')
  })
  it('flags files already in the Approved folder while the tracker is not approved', () => {
    const a = analyze([f('R/04 Approved/MMSP-001.pdf')], [doc('1', 'MMSP-001', 'Pending Response from client')], opt)
    expect(state(a, '1')).toBe('early')
  })
  it('does not mix up DOC-1 and DOC-10, and ignores separators and case', () => {
    const docs = [doc('1', 'DOC-1', 'Submitted'), doc('10', 'DOC-10', 'Submitted'), doc('x', 'MMSP_ELC 7', 'Submitted')]
    const a = analyze([f('r/DOC-10 Rev0.pdf'), f('r/mmsp-elc-7.pdf')], docs, opt)
    expect(state(a, '10')).toBe('in-progress')
    expect(state(a, '1')).toBe('no-file')
    expect(state(a, 'x')).toBe('in-progress')
    expect(analyze([f('r/DOC-1A.pdf')], docs, opt).results.find((r) => r.doc.id === '1')!.files).toHaveLength(1)
  })
  it('uses the revision to pick between rows with the same reference, else asks for a check', () => {
    const docs = [doc('a', 'DOC-5', 'Approved', 'A'), doc('b', 'DOC-5', 'Submitted', 'B')]
    const a = analyze([f('r/Approved/DOC-5_RevA.pdf'), f('r/DOC-5_B.pdf'), f('r/DOC-5.pdf')], docs, opt)
    expect(state(a, 'a')).toBe('approved-ok')
    expect(state(a, 'b')).toBe('in-progress')
    expect(a.ambiguous.map((x) => x.file.name)).toEqual(['DOC-5.pdf'])
  })
  it('a cancelled document without a file is not flagged; the Approved keyword is configurable and not fooled by "Not approved"', () => {
    const a = analyze([], [doc('1', 'X-1', 'Cancelled')], opt)
    expect(state(a, '1')).toBe('skipped')
    expect(inApprovedFolder(f('r/Not Approved/x.pdf'), 'approved')).toBe(false)
    expect(inApprovedFolder(f('r/Final/x.pdf'), 'final')).toBe(true)
    expect(inApprovedFolder(f('x.pdf'), 'approved')).toBe(false)
  })
  it('matches by TITLE when the file name has no reference number', () => {
    const docs = [
      { ...doc('1', 'MMSP-001', 'Submitted'), title: 'Control Cable Schedule' },
      { ...doc('2', 'MMSP-002', 'Approved'), title: 'Power Load Calculation for Substation' },
      { ...doc('3', 'MMSP-003', 'Submitted'), title: 'Method Statement for Trenching' },
    ] as DocC[]
    const a = analyze([
      f('R/Submitted/Control Cable Schedule Rev A.pdf'),
      f('R/Approved/Power Load Calculation.pdf'),
      f('R/Misc/lunch menu.pdf'),
    ], docs, { ...opt })
    expect(state(a, '1')).toBe('in-progress')
    expect(a.results.find((r) => r.doc.id === '1')!.files[0].via).toBe('title')
    expect(state(a, '2')).toBe('approved-ok')
    expect(state(a, '3')).toBe('no-file')
    expect(a.orphans.map((x) => x.name)).toEqual(['lunch menu.pdf'])
  })
  it('title matching can be turned off, and a reference number always wins over the title', () => {
    const docs = [{ ...doc('1', 'MMSP-001', 'Submitted'), title: 'Control Cable Schedule' }, { ...doc('2', 'MMSP-002', 'Submitted'), title: 'Control Cable Schedule Layout' }] as DocC[]
    expect(analyze([f('r/Control Cable Schedule.pdf')], docs, { ...opt, matchTitle: false }).orphans).toHaveLength(1)
    const a = analyze([f('r/MMSP-002 Control Cable Schedule.pdf')], docs, opt)
    expect(a.results.find((r) => r.doc.id === '2')!.files[0].via).toBe('ref')
    expect(a.results.find((r) => r.doc.id === '1')!.files).toHaveLength(0)
  })
  it('same title on several revisions: uses the revision in the file name, else asks', () => {
    const docs = [{ ...doc('a', 'X-1', 'Approved', 'A'), title: 'Cable Tray Layout Plan' }, { ...doc('b', 'X-2', 'Submitted', 'B'), title: 'Cable Tray Layout Plan' }] as DocC[]
    const a = analyze([f('r/Approved/Cable Tray Layout Plan Rev A.pdf'), f('r/Cable Tray Layout Plan.pdf')], docs, opt)
    expect(state(a, 'a')).toBe('approved-ok')
    expect(a.ambiguous.map((x) => x.file.name)).toEqual(['Cable Tray Layout Plan.pdf'])
  })
  it('a document with no status yet is not "approved" and not "no file" when it has one', () => {
    const a = analyze([f('r/MMSP-001.pdf')], [doc('1', 'MMSP-001', '')], opt)
    expect(state(a, '1')).toBe('in-progress')
  })
})
