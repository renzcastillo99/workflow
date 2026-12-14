import { describe, expect, it } from 'vitest'
import { statusMatrix } from './matrix'

const st = [{ name: 'Submitted', sort_order: 1 }, { name: 'Approved', sort_order: 2 }, { name: 'Cancelled', sort_order: 3 }]
const d = (status: string, sub_area: string | null, doc_type: string | null = null) => ({ status, sub_area, doc_type })

describe('statusMatrix', () => {
  const docs = [d('Approved', 'ELC'), d('Approved', 'ELC'), d('Submitted', 'ELC'), d('Submitted', 'HSE'), d('', 'HSE'), d('Weird', null), d('Approved', ' ')]
  const m = statusMatrix(docs, st, 'sub_area')
  it('columns follow the status order, then unknown statuses, then "No status"', () => {
    expect(m.columns).toEqual(['Submitted', 'Approved', 'Weird', '(No status yet)'])
  })
  it('rows are sorted by size, "(not set)" last, and totals add up', () => {
    expect(m.rows.map((r) => [r.label, r.total])).toEqual([['ELC', 3], ['HSE', 2], ['(not set)', 2]])
    expect(m.rows[0].counts).toEqual([1, 2, 0, 0])
    expect(m.totals).toEqual([2, 3, 1, 1])
    expect(m.grand).toBe(docs.length)
  })
  it('can group by document type', () => {
    expect(statusMatrix([d('Approved', 'X', 'Procedure'), d('Approved', 'Y', 'Procedure')], st, 'doc_type').rows).toEqual([{ label: 'Procedure', counts: [2], total: 2 }])
  })
  it('empty input gives an empty table', () => {
    expect(statusMatrix([], st, 'sub_area')).toEqual({ columns: [], rows: [], totals: [], grand: 0 })
  })
})
