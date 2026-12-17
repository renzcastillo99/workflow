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
  const info = ds.rollup?.dates?.[dateCol];
  if (ds.rollup && info && ds.rollup.dateStep[dateCol] !== 'day') return rolledCoverage(ds, dateCol, info);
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

/**
 * Summarised data has lost the day of each date, but the import kept the real first and last day and how many
 * different days occur, which is all the check above needs.
 */
function rolledCoverage(ds: Dataset, dateCol: string, info: { min: number; max: number; days: number }): Coverage | null {
  const ks = new Set<number>();
  for (const r of ds.rows) {
    const d = r[dateCol];
    if (typeof d !== 'number') continue;
    const dt = new Date(d);
    ks.add(dt.getUTCFullYear() * 12 + dt.getUTCMonth());
  }
  if (!ks.size) return null;
  const keys = [...ks].sort((a, b) => a - b);
  const first = keys[0];
  const last = keys[keys.length - 1];
  const monthLevel = info.days / keys.length <= 2;
  const complete = keys.filter((k) => {
    if (monthLevel) return true;
    if (k === first && dom(Math.floor(info.min / DAY)) > 4) return false;
    if (k === last && dom(Math.floor(info.max / DAY)) < monthLen(k) - 3) return false;
    return true;
  });
  return { keys, complete, monthLevel, min: info.min, max: info.max };
}
