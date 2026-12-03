// All delay / overdue rules live here (same rules as the Excel tracker's automatic columns).
import type { Court, Doc, Flag, Status } from './types'

const MS_DAY = 86_400_000

/** whole days a - b, for ISO dates (yyyy-mm-dd) */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / MS_DAY)
}
export function todayISO(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export interface Computed {
  court: Court | null
  delayClient: number | null
  delayEgis: number | null
  nextDue: string | null
  daysToDue: number | null
  flag: Flag
}
export type DocC = Doc & Computed

export function compute(d: Doc, courtOf: Map<string, Court>, dueSoon: number, today: string): Computed {
  const court = d.status ? courtOf.get(d.status) ?? null : null

  let delayClient: number | null = null
  if (d.comments_due_date) {
    delayClient = d.response_date
      ? Math.max(0, dayDiff(d.response_date, d.comments_due_date))
      : court === 'client' ? Math.max(0, dayDiff(today, d.comments_due_date)) : 0
  }
  let delayEgis: number | null = null
  if (d.reply_due_date) {
    delayEgis = d.reply_date
      ? Math.max(0, dayDiff(d.reply_date, d.reply_due_date))
      : court === 'egis' ? Math.max(0, dayDiff(today, d.reply_due_date)) : 0
  }

  let nextDue: string | null = null
  if (court === 'client' && d.comments_due_date && !d.response_date) nextDue = d.comments_due_date
  else if (court === 'egis' && d.reply_due_date && !d.reply_date) nextDue = d.reply_due_date
  const daysToDue = nextDue ? dayDiff(nextDue, today) : null

  let flag: Flag
  if (!d.status) flag = 'No status'
  else if (court === 'closed') flag = 'Closed'
  else if (nextDue !== null && daysToDue !== null) flag = daysToDue < 0 ? 'OVERDUE' : daysToDue <= dueSoon ? 'Due soon' : 'On track'
  else if (court === 'egis' && d.reply_date) flag = 'Actioned'
  else if (court === 'client' && d.response_date) flag = 'Update status'
  else flag = 'No due date'

  return { court, delayClient, delayEgis, nextDue, daysToDue, flag }
}

export function computeAll(docs: Doc[], statuses: Status[], dueSoon: number, today = todayISO()): DocC[] {
  const courtOf = new Map(statuses.map((s) => [s.name, s.court] as const))
  return docs.map((d) => ({ ...d, ...compute(d, courtOf, dueSoon, today) }))
}

/** "Owner / Member" filter: matches the owner or any name inside Members (like the Excel SEARCH) */
export function matchesPerson(d: Doc, person: string): boolean {
  if (!person || person === 'All') return true
  const p = person.toLowerCase()
  return (d.owner ?? '').toLowerCase() === p || (d.members ?? '').toLowerCase().includes(p)
}

export function peopleIn(docs: Doc[]): string[] {
  const set = new Set<string>()
  for (const d of docs) {
    if (d.owner) set.add(d.owner.trim())
    for (const m of (d.members ?? '').split(/[,;/]/)) if (m.trim()) set.add(m.trim())
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

export function summarize(docs: DocC[], statuses: Status[], today = todayISO()) {
  const count = (f: (d: DocC) => boolean) => docs.filter(f).length
  const kpi = {
    total: docs.length,
    client: count((d) => d.court === 'client'),
    egis: count((d) => d.court === 'egis'),
    overdue: count((d) => d.flag === 'OVERDUE'),
    dueSoon: count((d) => d.flag === 'Due soon'),
    closed: count((d) => d.court === 'closed'),
  }
  const avgDelayClient = avg(docs.filter((d) => d.response_date && d.delayClient !== null).map((d) => d.delayClient as number))
  const avgDelayEgis = avg(docs.filter((d) => d.reply_date && d.delayEgis !== null).map((d) => d.delayEgis as number))

  const statusCounts = statuses.map((s) => ({ name: s.name, count: docs.filter((d) => d.status === s.name).length }))
  const noStatus = docs.filter((d) => !d.status).length
  if (noStatus > 0) statusCounts.push({ name: '(No status yet)', count: noStatus })

  const months: { key: string; label: string; submitted: number; responses: number }[] = []
  const t = new Date(today + 'T00:00:00Z')
  for (let i = 11; i >= 0; i--) {
    const m = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i, 1))
    const key = m.toISOString().slice(0, 7)
    months.push({ key, label: m.toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }).replace(' ', '-'), submitted: 0, responses: 0 })
  }
  for (const d of docs) {
    const s = months.find((m) => m.key === d.submission_date?.slice(0, 7))
    if (s) s.submitted++
    const r = months.find((m) => m.key === d.response_date?.slice(0, 7))
    if (r) r.responses++
  }

  const court = (c: Court, label: string) => {
    const list = docs.filter((d) => d.court === c)
    const overdue = list.filter((d) => d.flag === 'OVERDUE').length
    const dueSoon = list.filter((d) => d.flag === 'Due soon').length
    const onTrack = list.filter((d) => d.flag === 'On track').length
    return { label, overdue, dueSoon, onTrack, other: list.length - overdue - dueSoon - onTrack }
  }
  const courtBreakdown = [court('client', 'Awaiting client'), court('egis', 'Awaiting EGIS')]

  const byDue = (a: DocC, b: DocC) => (a.daysToDue ?? 0) - (b.daysToDue ?? 0) || a.sort_order - b.sort_order
  const overdueList = docs.filter((d) => d.flag === 'OVERDUE').sort(byDue)
  const dueSoonList = docs.filter((d) => d.flag === 'Due soon').sort(byDue)

  return { kpi, avgDelayClient, avgDelayEgis, statusCounts, months, courtBreakdown, overdueList, dueSoonList }
}
