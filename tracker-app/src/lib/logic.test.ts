import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compute, computeAll, dayDiff, matchesPerson, summarize } from './logic'
import { parseTrackerFile } from './excel'
import type { Court, Doc, Status } from './types'

const courtOf = new Map<string, Court>([
  ['Submitted', 'client'], ['Pending Response from client', 'client'], ['Revised and Resubmit', 'egis'],
  ['Replied', 'egis'], ['Approved with comments', 'egis'], ['Approved', 'closed'], ['Cancelled', 'closed'],
])
const doc = (o: Partial<Doc>): Doc => ({
  id: '1', project_id: 'p', doc_ref: 'D', title: 'T', revision: 'A', copy_type: null, doc_type: null, sub_area: null,
  transmittal_no: null, submission_date: '2026-11-01', issued_for: null, comments_due_date: null, response_date: null,
  status: 'Submitted', reply_due_date: null, reply_date: null, update_target_date: null, owner: null, members: null,
  remarks: null, sort_order: 1, updated_at: '', ...o,
})
const TODAY = '2026-12-03'

describe('delay / flag rules', () => {
  it('counts days', () => expect(dayDiff('2026-12-03', '2026-11-26')).toBe(7))
  it('client overdue when due date passed and no response', () => {
    const c = compute(doc({ comments_due_date: '2026-11-26' }), courtOf, 7, TODAY)
    expect(c).toMatchObject({ court: 'client', flag: 'OVERDUE', daysToDue: -7, delayClient: 7 })
  })
  it('due soon / on track around the window', () => {
    expect(compute(doc({ comments_due_date: '2026-12-10' }), courtOf, 7, TODAY).flag).toBe('Due soon')
    expect(compute(doc({ comments_due_date: '2026-12-11' }), courtOf, 7, TODAY).flag).toBe('On track')
    expect(compute(doc({ comments_due_date: '2026-12-03' }), courtOf, 7, TODAY).flag).toBe('Due soon') // due today is not late
  })
  it('closed statuses are never flagged', () => {
    expect(compute(doc({ status: 'Approved', comments_due_date: '2026-01-01' }), courtOf, 7, TODAY).flag).toBe('Closed')
  })
  it('EGIS court uses the reply due date', () => {
    const c = compute(doc({ status: 'Revised and Resubmit', reply_due_date: '2026-11-09', response_date: '2026-10-26', comments_due_date: '2026-10-19' }), courtOf, 7, TODAY)
    expect(c).toMatchObject({ court: 'egis', flag: 'OVERDUE', delayEgis: 24, delayClient: 7 })
  })
  it('replied on time / late is Actioned, delay never negative', () => {
    const late = compute(doc({ status: 'Approved with comments', reply_due_date: '2026-11-13', reply_date: '2026-11-16' }), courtOf, 7, TODAY)
    expect(late).toMatchObject({ flag: 'Actioned', delayEgis: 3 })
    const early = compute(doc({ status: 'Approved with comments', reply_due_date: '2026-11-13', reply_date: '2026-11-01' }), courtOf, 7, TODAY)
    expect(early.delayEgis).toBe(0)
  })
  it('data-quality flags', () => {
    expect(compute(doc({}), courtOf, 7, TODAY).flag).toBe('No due date')
    expect(compute(doc({ comments_due_date: '2026-11-15', response_date: '2026-11-20' }), courtOf, 7, TODAY).flag).toBe('Update status')
    expect(compute(doc({ status: '' }), courtOf, 7, TODAY).flag).toBe('No status')
  })
  it('owner / member filter', () => {
    const d = doc({ owner: 'Joel Lenon', members: 'Jonathan Bautista, Ana' })
    expect(matchesPerson(d, 'joel lenon')).toBe(true)
    expect(matchesPerson(d, 'Jonathan Bautista')).toBe(true)
    expect(matchesPerson(d, 'Maria')).toBe(false)
    expect(matchesPerson(d, 'All')).toBe(true)
  })
})

// Same numbers the Excel tracker's Dashboard showed for its demo data on 03-Dec-2026
describe('parity with the Excel tracker (demo workbook)', () => {
  it('parses the workbook and reproduces the Excel dashboard', async () => {
    const file = readFileSync(fileURLToPath(new URL('./fixtures/demo_tracker.xlsx', import.meta.url)))
    const { payload, errors } = await parseTrackerFile(new Uint8Array(file), 'demo.xlsx')
    expect(errors).toEqual([])
    expect(payload.rows).toHaveLength(14)
    expect(payload.projects.length).toBe(26)
    expect(payload.statuses).toHaveLength(8)
    expect(payload.statuses.find((s) => s.name === 'Replied')?.court).toBe('egis')
    expect(payload.due_soon_days).toBe(7)
    const first = payload.rows[0]
    expect(first).toMatchObject({ doc_ref: 'MMSP-EP-106-ZWD-DWG-TECH-PSD-000001', status: 'Revised and Resubmit', comments_due_date: '2026-10-19', response_date: '2026-10-26', reply_due_date: '2026-11-09', reply_date: null })

    const statuses: Status[] = payload.statuses.map((s) => ({ ...s, court: s.court as Court }))
    const docs = payload.rows.map((r, i) => ({ ...doc({}), ...r, id: String(i), project_id: r.project, sort_order: r.ord })) as unknown as Doc[]
    const dc = computeAll(docs, statuses, 7, TODAY)
    const s = summarize(dc, statuses, TODAY)
    expect(s.kpi).toEqual({ total: 14, client: 6, egis: 4, overdue: 3, dueSoon: 2, closed: 4 })
    expect(s.avgDelayClient).toBeCloseTo(3.2857, 3)
    expect(s.avgDelayEgis).toBe(3)
    expect(s.overdueList.map((d) => d.doc_ref)).toEqual(['TCS-C5-RPT-001', 'MMSP-EP-106-ZWD-DWG-TECH-PSD-000001', 'MMSP-EP-106-ZWD-DWG-TECH-PSD-000001'])
    expect(s.overdueList.map((d) => -(d.daysToDue ?? 0))).toEqual([34, 24, 7])
    expect(s.dueSoonList).toHaveLength(2)
    expect(s.courtBreakdown[0]).toMatchObject({ overdue: 2, dueSoon: 1, onTrack: 2, other: 1 })
    expect(s.courtBreakdown[1]).toMatchObject({ overdue: 1, dueSoon: 1, onTrack: 1, other: 1 })
    expect(s.months.find((m) => m.key === '2026-10')).toMatchObject({ submitted: 7, responses: 3 })
    expect(s.months.find((m) => m.key === '2026-11')).toMatchObject({ submitted: 6, responses: 4 })
  })

  it('rejects a file that is not the tracker', async () => {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('Log').getCell('A1').value = 'hello'
    const buf = await wb.xlsx.writeBuffer()
    const r = await parseTrackerFile(buf as ArrayBuffer, 'x.xlsx')
    expect(r.errors[0]).toMatch(/does not match the tracker template/)
  })
})
