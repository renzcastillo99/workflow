import { dateKeyLabel } from '../dates';
import type { Model } from './model';
import type { Tok } from './text';

export interface TimeSpan {
  label: string;
  /** Inclusive UTC ms range. */
  min: number;
  max: number;
  kind: 'year' | 'quarter' | 'month' | 'range';
  /** year / quarter key / month key, for working out the previous period. */
  key?: number;
  /** Open-ended ("since March") — has no comparable previous period. */
  open?: boolean;
}

export interface TimeParse {
  spans: TimeSpan[];
  consumed: boolean[];
  notes: string[];
  /** The words said "between … and …" / "from … to …" and were merged into one range. */
  merged: boolean;
}

const MONTH_WORDS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
  aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};
const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const DAY = 86_400_000;

const monthStart = (k: number) => Date.UTC(Math.floor(k / 12), k % 12, 1);
const monthEnd = (k: number) => Date.UTC(Math.floor(k / 12), (k % 12) + 1, 1) - 1;
const yearStart = (y: number) => Date.UTC(y, 0, 1);
const yearEnd = (y: number) => Date.UTC(y + 1, 0, 1) - 1;
const quarterStart = (q: number) => monthStart(Math.floor(q / 4) * 12 + (q % 4) * 3);
const quarterEnd = (q: number) => monthEnd(Math.floor(q / 4) * 12 + (q % 4) * 3 + 2);

export const monthSpan = (k: number): TimeSpan => ({ label: dateKeyLabel(k, 'month'), min: monthStart(k), max: monthEnd(k), kind: 'month', key: k });
export const yearSpan = (y: number): TimeSpan => ({ label: String(y), min: yearStart(y), max: yearEnd(y), kind: 'year', key: y });
export const quarterSpan = (q: number): TimeSpan => ({ label: `Q${(q % 4) + 1} ${Math.floor(q / 4)}`, min: quarterStart(q), max: quarterEnd(q), kind: 'quarter', key: q });

const isYear = (w: string) => /^(19|20)\d{2}$/.test(w);

/** The period right before `s` (same length), or undefined if there isn't a meaningful one. */
export function previousSpan(s: TimeSpan): TimeSpan | undefined {
  if (s.open) return undefined;
  if (s.kind === 'year' && s.key !== undefined) return yearSpan(s.key - 1);
  if (s.kind === 'quarter' && s.key !== undefined) return quarterSpan(s.key - 1);
  if (s.kind === 'month' && s.key !== undefined) return monthSpan(s.key - 1);
  const d0 = new Date(s.min);
  const d1 = new Date(s.max + 1);
  if (d0.getUTCDate() === 1 && d1.getUTCDate() === 1) {
    // whole months: step back by the same number of months
    const first = d0.getUTCFullYear() * 12 + d0.getUTCMonth();
    const n = d1.getUTCFullYear() * 12 + d1.getUTCMonth() - first;
    const pf = first - n;
    return { label: `the ${n} months before (${dateKeyLabel(pf, 'month')} to ${dateKeyLabel(first - 1, 'month')})`, min: monthStart(pf), max: monthEnd(first - 1), kind: 'range' };
  }
  const len = s.max - s.min + 1;
  return { label: `the ${Math.round(len / DAY)} days before`, min: s.min - len, max: s.min - 1, kind: 'range' };
}

export function parseTime(toks: Tok[], model: Model): TimeParse {
  const consumed = new Array<boolean>(toks.length).fill(false);
  const notes: string[] = [];
  const out: { span: TimeSpan; start: number; end: number }[] = [];
  const dt = model.date;
  const W = toks.map((t) => t.w);
  const at = (i: number) => W[i] ?? '';

  const explicitYears = W.filter(isYear).map(Number);
  const latestYear = dt ? Math.floor(dt.cov.keys[dt.cov.keys.length - 1] / 12) : new Date().getUTCFullYear();
  /** Resolve a month name with no year: the question's year, else the latest year that has that month. */
  const yearForMonth = (m: number, noteName: string): number => {
    if (explicitYears.length) return explicitYears[explicitYears.length - 1];
    if (dt) {
      for (const y of [...dt.years].reverse()) if (dt.cov.keys.includes(y * 12 + m)) {
        if (dt.years.length > 1) notes.push(`Taking "${noteName}" to mean ${dateKeyLabel(y * 12 + m, 'month')}, the latest one in your data.`);
        return y;
      }
    }
    return latestYear;
  };

  const push = (span: TimeSpan, start: number, end: number) => {
    for (let k = start; k < end; k++) consumed[k] = true;
    out.push({ span, start, end });
  };
  const free = (i: number, n = 1) => i >= 0 && i + n <= toks.length && consumed.slice(i, i + n).every((c) => !c);

  for (let i = 0; i < toks.length; i++) {
    if (consumed[i]) continue;
    const w = at(i);
    const n1 = at(i + 1);
    const n2 = at(i + 2);

    // ---- relative phrases ----
    if (/^(last|previous|prior|latest|recent|past|this|current|most)$/.test(w)) {
      const j = w === 'most' && n1 === 'recent' ? i + 1 : i;
      const unit = at(j + 1);
      const numTok = at(j + 1);
      const nWord = /^\d+$/.test(numTok) ? Number(numTok) : NUM_WORDS[numTok];
      // "last 3 months", "past 7 days"
      if (nWord && /^(month|day|week|year|quarter)s?$/.test(at(j + 2)) && free(i, j + 3 - i)) {
        const u = at(j + 2).replace(/s$/, '');
        if (dt) {
          if (u === 'month') {
            const last = dt.latestMonth;
            const first = last - nWord + 1;
            push({ label: `the last ${nWord} months (${dateKeyLabel(first, 'month')} to ${dateKeyLabel(last, 'month')})`, min: monthStart(first), max: monthEnd(last), kind: 'range' }, i, j + 3);
          } else if (u === 'quarter') {
            const lastQ = Math.floor(dt.latestMonth / 3);
            const first = lastQ - nWord + 1;
            push({ label: `the last ${nWord} quarters`, min: quarterStart(first), max: quarterEnd(lastQ), kind: 'range' }, i, j + 3);
          } else if (u === 'year') {
            const y = Math.floor(dt.latestMonth / 12);
            push({ label: `the last ${nWord} years`, min: yearStart(y - nWord + 1), max: yearEnd(y), kind: 'range' }, i, j + 3);
          } else {
            const days = u === 'week' ? nWord * 7 : nWord;
            push({ label: `the last ${nWord} ${u}${nWord > 1 ? 's' : ''} of data (to ${new Date(dt.cov.max).toISOString().slice(0, 10)})`, min: dt.cov.max - (days - 1) * DAY, max: dt.cov.max, kind: 'range' }, i, j + 3);
          }
        }
        i = j + 2;
        continue;
      }
      if (/^(month)$/.test(unit) && free(i, j + 2 - i)) {
        if (dt) {
          const k = dt.latestMonth;
          push(monthSpan(k), i, j + 2);
          notes.push(`"${W.slice(i, j + 2).join(' ')}" means ${dateKeyLabel(k, 'month')}, the latest complete month in your data.`);
        }
        i = j + 1;
        continue;
      }
      if (/^(year)$/.test(unit) && free(i, j + 2 - i)) {
        if (dt) {
          const y = Math.floor(dt.latestMonth / 12);
          const prior = /^(last|previous|prior)$/.test(w);
          const yr = prior && dt.years.includes(y - 1) ? y - 1 : y;
          push(yearSpan(yr), i, j + 2);
          notes.push(`"${W.slice(i, j + 2).join(' ')}" means ${yr}${prior && yr === y ? ' (the data has no earlier year)' : ' in your data'}.`);
        }
        i = j + 1;
        continue;
      }
      if (/^(quarter)$/.test(unit) && free(i, j + 2 - i)) {
        if (dt) {
          let q = Math.floor(dt.latestMonth / 3);
          // only a quarter whose three months are all complete
          while (q > Math.floor(dt.cov.keys[0] / 3) && ![0, 1, 2].every((o) => dt.cov.complete.includes(q * 3 + o))) q--;
          push(quarterSpan(q), i, j + 2);
          notes.push(`"${W.slice(i, j + 2).join(' ')}" means ${dateKeyLabel(q, 'quarter')}, the latest complete quarter in your data.`);
        }
        i = j + 1;
        continue;
      }
    }
    if ((w === 'ytd' || (w === 'year' && n1 === 'to' && n2 === 'date')) && free(i, w === 'ytd' ? 1 : 3)) {
      if (dt) {
        const y = Math.floor(dt.cov.keys[dt.cov.keys.length - 1] / 12);
        push({ label: `${y} year to date (to ${new Date(dt.cov.max).toISOString().slice(0, 10)})`, min: yearStart(y), max: dt.cov.max, kind: 'range' }, i, i + (w === 'ytd' ? 1 : 3));
      }
      continue;
    }

    // ---- quarters: "Q3 2024", "q3" ----
    const q = /^q([1-4])$/.exec(w);
    if (q) {
      const y = isYear(n1) ? Number(n1) : explicitYears.length ? explicitYears[explicitYears.length - 1] : latestYear;
      const len = isYear(n1) ? 2 : 1;
      if (free(i, len)) push(quarterSpan(y * 4 + Number(q[1]) - 1), i, i + len);
      continue;
    }

    // ---- month names ("Nov", "November 2024") ----
    if (w in MONTH_WORDS) {
      const prev = at(i - 1);
      const mayAsVerb = w === 'may' && !isYear(n1) && !/^(in|of|for|during|since|from|to|and|vs|versus|than|between|through|until|by|last|this)$/.test(prev);
      if (!mayAsVerb && free(i)) {
        const m = MONTH_WORDS[w];
        if (isYear(n1) && free(i, 2)) push(monthSpan(Number(n1) * 12 + m), i, i + 2);
        else push(monthSpan(yearForMonth(m, w) * 12 + m), i, i + 1);
        continue;
      }
    }

    // ---- bare years ----
    if (isYear(w) && free(i)) push(yearSpan(Number(w)), i, i + 1);
  }

  out.sort((a, b) => a.start - b.start);
  let spans = out.map((o) => o.span);

  // "since March", "from March", "after 2023": open-ended up to the end of the data
  // "between March and June", "from Jan to Mar": one merged range
  let merged = false;
  const cmp = W.some((w) => /^(vs|versus|compare|compared|difference|against|growth|change)$/.test(w));
  const resolved: TimeSpan[] = [];
  for (let k = 0; k < out.length; k++) {
    const cur = out[k];
    const before = at(cur.start - 1);
    const next = out[k + 1];
    const between = at(cur.start - 1) === 'between' || at(cur.start - 1) === 'from';
    if (next && between && !cmp && /^(and|to|through|until)$/.test(at(cur.end)) && next.start === cur.end + 1) {
      resolved.push({ label: `${cur.span.label} to ${next.span.label}`, min: cur.span.min, max: next.span.max, kind: 'range' });
      merged = true;
      k++;
      continue;
    }
    if (/^(since|after)$/.test(before) && dt) {
      resolved.push({ label: `since ${cur.span.label}`, min: cur.span.min, max: dt.cov.max, kind: 'range', open: true });
      continue;
    }
    resolved.push(cur.span);
  }
  spans = resolved;
  return { spans, consumed, notes, merged };
}
