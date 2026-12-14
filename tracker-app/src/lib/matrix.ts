// "Number of documents by status and discipline": a table of counts for the Dashboard.
import type { Status } from './types'

export type GroupBy = 'sub_area' | 'doc_type'
export interface Matrix {
  columns: string[]
  rows: { label: string; counts: number[]; total: number }[]
  totals: number[]
  grand: number
}
export const NO_STATUS = '(No status yet)'
export const NO_GROUP = '(not set)'

export function statusMatrix(
  docs: { status: string; sub_area: string | null; doc_type: string | null }[],
  statuses: Pick<Status, 'name' | 'sort_order'>[],
  by: GroupBy,
): Matrix {
  const order = [...statuses].sort((a, b) => a.sort_order - b.sort_order).map((s) => s.name)
  const seen = new Set(docs.map((d) => d.status || NO_STATUS))
  // known statuses first (in the Excel/Lists order), then any other status that appears, then "No status"
  const columns = [
    ...order.filter((n) => seen.has(n)),
    ...[...seen].filter((n) => n !== NO_STATUS && !order.includes(n)).sort(),
    ...(seen.has(NO_STATUS) ? [NO_STATUS] : []),
  ]
  const col = new Map(columns.map((c, i) => [c, i]))
  const byLabel = new Map<string, number[]>()
  for (const d of docs) {
    const label = (d[by] ?? '').trim() || NO_GROUP
    const counts = byLabel.get(label) ?? new Array<number>(columns.length).fill(0)
    counts[col.get(d.status || NO_STATUS)!]++
    byLabel.set(label, counts)
  }
  const rows = [...byLabel.entries()]
    .map(([label, counts]) => ({ label, counts, total: counts.reduce((n, x) => n + x, 0) }))
    .sort((a, b) => (a.label === NO_GROUP ? 1 : b.label === NO_GROUP ? -1 : b.total - a.total || a.label.localeCompare(b.label)))
  const totals = columns.map((_, i) => rows.reduce((n, r) => n + r.counts[i], 0))
  return { columns, rows, totals, grand: totals.reduce((n, x) => n + x, 0) }
}
