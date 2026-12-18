import type { Grain } from '../types';

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86_400_000;

function computeKey(ms: number, grain: Grain): number {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  switch (grain) {
    case 'year':
      return y;
    case 'quarter':
      return y * 4 + Math.floor(m / 3);
    default:
      return y * 12 + m;
  }
}

// A column of a million dates holds only a few thousand distinct days, so remember each answer
// instead of building a Date object for every row.
const memo: Record<'year' | 'quarter' | 'month', Map<number, number>> = { year: new Map(), quarter: new Map(), month: new Map() };
const MEMO_LIMIT = 200_000;

/** A sortable numeric bucket key for a date (UTC ms) at the given grain. */
export function dateKey(ms: number, grain: Grain): number {
  if (grain !== 'year' && grain !== 'quarter' && grain !== 'month') return Math.floor(ms / DAY) * DAY;
  const m = memo[grain];
  let k = m.get(ms);
  if (k === undefined) {
    k = computeKey(ms, grain);
    if (m.size >= MEMO_LIMIT) m.clear();
    m.set(ms, k);
  }
  return k;
}

export function dateKeyLabel(key: number, grain: Grain): string {
  switch (grain) {
    case 'year':
      return String(key);
    case 'quarter':
      return `${Math.floor(key / 4)} Q${(key % 4) + 1}`;
    case 'month':
      return `${MONTHS[key % 12]} ${Math.floor(key / 12)}`;
    default:
      return new Date(key).toISOString().slice(0, 10);
  }
}

/** Inverse of dateKey: the first UTC ms of the bucket (used by range filters). */
export function dateKeyStart(key: number, grain: Grain): number {
  switch (grain) {
    case 'year':
      return Date.UTC(key, 0, 1);
    case 'quarter':
      return Date.UTC(Math.floor(key / 4), (key % 4) * 3, 1);
    case 'month':
      return Date.UTC(Math.floor(key / 12), key % 12, 1);
    default:
      return key;
  }
}

export function toISODate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
export function fromISODate(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}
