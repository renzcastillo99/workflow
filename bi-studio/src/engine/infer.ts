import type { Cell, ColType, Column, Dataset, Grain, Key, Row } from '../types';
import { dateKey, dateKeyLabel } from './dates';

const NULLS = new Set(['', 'na', 'n/a', 'null', 'nan', '#n/a', '-', 'none']);

/** Parse a US- or day-first slash date, an ISO date, or "12 Mar 2024". Returns UTC ms or null. */
export function parseDate(s: string): number | null {
  const t = s.trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(t);
  if (m) return validDate(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(t);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return a > 12 ? validDate(y, b, a) : validDate(y, a, b); // 13/02/2024 is day-first, 02/13/2024 month-first
  }
  m = /^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s-,]*(\d{4})$/.exec(t);
  if (m) {
    const mi = monthIndex(m[2]);
    return mi < 0 ? null : validDate(+m[3], mi + 1, +m[1]);
  }
  m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(t);
  if (m) {
    const mi = monthIndex(m[1]);
    return mi < 0 ? null : validDate(+m[3], mi + 1, +m[2]);
  }
  return null;
}
function monthIndex(name: string): number {
  return ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(
    name.slice(0, 3).toLowerCase(),
  );
}
function validDate(y: number, mo: number, d: number): number | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1000 || y > 9999) return null;
  const ms = Date.UTC(y, mo - 1, d);
  const chk = new Date(ms);
  return chk.getUTCMonth() === mo - 1 ? ms : null;
}

export function parseNumber(s: string): number | null {
  let t = s.trim();
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) {
    neg = true;
    t = t.slice(1, -1);
  }
  let pct = false;
  if (t.endsWith('%')) {
    pct = true;
    t = t.slice(0, -1);
  }
  t = t.replace(/^[₱$€£¥]|^(PHP|USD|EUR)\s?/i, '').replace(/[,\s]/g, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  let n = Number(t);
  if (!Number.isFinite(n)) return null;
  if (neg) n = -n;
  return pct ? n / 100 : n;
}

function isBlank(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === 'string' && NULLS.has(v.trim().toLowerCase()));
}

function toUtcDay(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Detect the best column type from raw cells (strings, numbers, booleans or Dates). */
export function inferType(raw: unknown[]): ColType {
  let n = 0;
  let nums = 0;
  let dates = 0;
  let bools = 0;
  for (const v of raw) {
    if (isBlank(v)) continue;
    n++;
    if (v instanceof Date) dates++;
    else if (typeof v === 'number') nums++;
    else if (typeof v === 'boolean') bools++;
    else if (typeof v === 'string') {
      const t = v.trim().toLowerCase();
      if (t === 'true' || t === 'false') bools++;
      else if (parseNumber(v) !== null && !/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(t)) nums++;
      else if (parseDate(v) !== null) dates++;
    }
    if (n >= 2000) break;
  }
  if (n === 0) return 'text';
  const need = n * 0.95;
  if (nums >= need) return 'number';
  if (dates >= need) return 'date';
  if (bools >= need) return 'boolean';
  return 'text';
}

export function coerce(v: unknown, type: ColType): Cell {
  if (isBlank(v)) return null;
  switch (type) {
    case 'number': {
      if (typeof v === 'number') return Number.isFinite(v) ? v : null;
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (v instanceof Date) return v.getTime();
      return parseNumber(String(v));
    }
    case 'date': {
      if (v instanceof Date) return toUtcDay(v);
      if (typeof v === 'number') return v > 1e11 ? Math.floor(v / 86_400_000) * 86_400_000 : excelSerial(v);
      return parseDate(String(v));
    }
    case 'boolean': {
      if (typeof v === 'boolean') return v;
      const t = String(v).trim().toLowerCase();
      return t === 'true' || t === '1' || t === 'yes' ? true : t === 'false' || t === '0' || t === 'no' ? false : null;
    }
    default:
      return v instanceof Date ? new Date(toUtcDay(v)).toISOString().slice(0, 10) : String(v).trim();
  }
}
function excelSerial(n: number): number {
  return Date.UTC(1899, 11, 30) + Math.floor(n) * 86_400_000;
}

/** Make unique, non-empty column names. */
export function cleanHeaders(headers: unknown[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((h, i) => {
    let name = isBlank(h) ? `Column${i + 1}` : String(h).trim();
    name = name.replace(/[[\]]/g, '');
    const c = seen.get(name) ?? 0;
    seen.set(name, c + 1);
    return c ? `${name} (${c + 1})` : name;
  });
}

export function buildDataset(name: string, headers: unknown[], raw: unknown[][]): Dataset {
  const names = cleanHeaders(headers);
  const columns: Column[] = names.map((n, ci) => ({ name: n, type: inferType(raw.map((r) => r[ci])) }));
  const rows: Row[] = raw.map((r) => {
    const row: Row = {};
    columns.forEach((c, ci) => (row[c.name] = coerce(r[ci], c.type)));
    return row;
  });
  return { name, columns, rows: rows.filter((r) => Object.values(r).some((v) => v !== null)) };
}

/** Group key of a cell: dates are bucketed by grain; booleans become "True"/"False". */
export function keyOf(cell: Cell | undefined, col: Column | undefined, grain?: Grain): Key {
  if (cell === null || cell === undefined) return null;
  if (col?.type === 'date' && typeof cell === 'number') return dateKey(cell, grain ?? 'day');
  if (typeof cell === 'boolean') return cell ? 'True' : 'False';
  return cell;
}
export function labelOf(key: Key, col: Column | undefined, grain?: Grain): string {
  if (key === null) return '(Blank)';
  if (col?.type === 'date' && typeof key === 'number') return dateKeyLabel(key, grain ?? 'day');
  return String(key);
}
