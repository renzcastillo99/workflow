import type { Dataset } from '../types';

export interface Coverage {
  /** Every calendar month (year*12+month) that has data, ascending. */
  keys: number[];
  /** Months that can be compared fairly: only the first and last month of the range can be partial. */
  complete: number[];
  /** One date per month (month-level data): there are no month edges to check. */
  monthLevel: boolean;
  /** First / last date in the data (UTC ms). */
  min: number;
  max: number;
}

const DAY = 86_400_000;
const dom = (dayNo: number) => new Date(dayNo * DAY).getUTCDate();
export const monthLen = (k: number) => new Date(Date.UTC(Math.floor(k / 12), (k % 12) + 1, 0)).getUTCDate();

/**
 * Which months of a date column are complete? A month counts when the data actually reaches its edge:
 * the first month must start by day 4 and the last must end within 3 days of month-end.
 */
export function monthCoverage(ds: Dataset, dateCol: string): Coverage | null {
  const m = new Map<number, { min: number; max: number; days: Set<number> }>();
  let min = Infinity;
  let max = -Infinity;
  for (const r of ds.rows) {
    const d = r[dateCol];
    if (typeof d !== 'number') continue;
    if (d < min) min = d;
    if (d > max) max = d;
    const dt = new Date(d);
    const k = dt.getUTCFullYear() * 12 + dt.getUTCMonth();
    const dayNo = Math.floor(d / DAY);
    let e = m.get(k);
    if (!e) m.set(k, (e = { min: dayNo, max: dayNo, days: new Set() }));
    if (dayNo < e.min) e.min = dayNo;
    if (dayNo > e.max) e.max = dayNo;
    e.days.add(dayNo);
  }
  if (!m.size) return null;
  const keys = [...m.keys()].sort((a, b) => a - b);
  const counts = keys.map((k) => m.get(k)!.days.size).sort((a, b) => a - b);
  const monthLevel = counts[counts.length >> 1] <= 2;
  const complete = keys.filter((k) => {
    if (monthLevel) return true;
    const e = m.get(k)!;
    if (k === keys[0] && dom(e.min) > 4) return false;
    if (k === keys[keys.length - 1] && dom(e.max) < monthLen(k) - 3) return false;
    return true;
  });
  return { keys, complete, monthLevel, min, max };
}
