import type {
  AggFn,
  Cell,
  Column,
  CrossFilter,
  Dataset,
  DimField,
  Filter,
  Key,
  Report,
  Row,
  ValueField,
} from '../types';
import { dateKey, dateKeyStart } from './dates';
import { evaluate, makeEnv, parse, type Ctx, type Env } from './expr';
import { keyOf, labelOf } from './infer';
import { RollAcc, RollupError, checkExact, isRollColumn } from './rollup';

export interface Group {
  keys: Key[];
  labels: string[];
  vals: Record<string, Cell>;
}
export interface QueryOut {
  groups: Group[];
  error?: string;
}

export function dimKey(f: { field: string; grain?: string }): string {
  return `${f.field}|${f.grain ?? ''}`;
}

/** Does a row pass a filter? */
export function rowPasses(row: Row, f: Filter, cols: Map<string, Column>): boolean {
  const col = cols.get(f.field);
  const cell = row[f.field];
  if (f.kind === 'in') {
    const set = f.values ?? [];
    if (!set.length) return true;
    const k = keyOf(cell, col, f.grain);
    return k !== null && set.includes(k);
  }
  if (cell === null || cell === undefined || typeof cell === 'boolean') return false;
  if (typeof cell !== 'number') return false;
  // For date range filters with a grain, compare bucket starts so "2024 only" is inclusive.
  const v = col?.type === 'date' && f.grain ? dateKeyStart(dateKey(cell, f.grain), f.grain) : cell;
  if (f.min !== null && f.min !== undefined && v < f.min) return false;
  if (f.max !== null && f.max !== undefined && v > f.max) return false;
  return true;
}

export function crossAsFilter(c: CrossFilter): Filter {
  return { id: 'cross', field: c.field, grain: c.grain, kind: 'in', values: [c.key], sourceId: c.visualId };
}

function compile(f: Filter, cols: Map<string, Column>): (row: Row) => boolean {
  const col = cols.get(f.field);
  const field = f.field;
  if (f.kind === 'in') {
    const set = new Set<Key>(f.values ?? []);
    const grain = f.grain;
    return (row) => {
      const k = keyOf(row[field], col, grain);
      return k !== null && set.has(k);
    };
  }
  const grain = col?.type === 'date' ? f.grain : undefined;
  const min = f.min;
  const max = f.max;
  return (row) => {
    const cell = row[field];
    if (typeof cell !== 'number') return false; // blanks, booleans and text never fall inside a range
    const v = grain ? dateKeyStart(dateKey(cell, grain), grain) : cell;
    if (min !== null && min !== undefined && v < min) return false;
    if (max !== null && max !== undefined && v > max) return false;
    return true;
  };
}

// Every visual on a page is filtered by the same slicers, so remember the answer for the last few filter
// combinations instead of scanning every row once per visual. Keyed by the rows array itself: any change to the
// data makes a new array, which retires its entries.
const filterCache = new WeakMap<Row[], Map<string, Row[]>>();
const CACHE_SLOTS = 8;

/** Rows that pass every filter, ignoring filters produced by `excludeSource` (a slicer isn't filtered by itself). The result may be shared: do not modify it. */
export function filterRows(
  ds: Dataset,
  filters: Filter[],
  excludeSource?: string,
  cols?: Map<string, Column>,
): Row[] {
  const active = filters.filter(
    (f) =>
      !(excludeSource !== undefined && f.sourceId === excludeSource) &&
      (f.kind === 'in' ? (f.values?.length ?? 0) > 0 : f.min != null || f.max != null),
  );
  if (!active.length) return ds.rows;
  const cmap = cols ?? new Map(ds.columns.map((c) => [c.name, c]));
  for (const f of active) if (isRollColumn(cmap.get(f.field))) throw new RollupError(`${f.field} holds totals of summarised data, so it cannot be used as a filter or slicer. Filter by one of the group-by columns instead.`);
  const sig = JSON.stringify(active.map((f) => [f.field, cmap.get(f.field)?.type, f.grain, f.kind, f.values, f.min, f.max]));
  let slots = filterCache.get(ds.rows);
  if (!slots) filterCache.set(ds.rows, (slots = new Map()));
  const hit = slots.get(sig);
  if (hit) return hit;
  const tests = active.map((f) => compile(f, cmap));
  const rows = ds.rows;
  const out: Row[] = [];
  outer: for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    for (let t = 0; t < tests.length; t++) if (!tests[t](r)) continue outer;
    out.push(r);
  }
  if (slots.size >= CACHE_SLOTS) slots.delete(slots.keys().next().value as string);
  slots.set(sig, out);
  return out;
}

function aggColumn(rows: Row[], field: string, fn: AggFn, env?: Env): Cell {
  const n = rows.length;
  if (env?.rollup) {
    const col = env.cols.get(field);
    if (col?.hidden) throw new RollupError(`${field} is a bookkeeping column of the summary and cannot be used.`);
    if (fn === 'median' || fn === 'distinct') checkExact(fn, field, col);
    if (fn !== 'distinct') {
      const a = new RollAcc(field, col, env.rollup.weight);
      for (let i = 0; i < n; i++) a.addRow(rows[i]);
      return a.result(fn);
    }
  }
  if (fn === 'count') {
    let k = 0;
    for (let i = 0; i < n; i++) {
      const v = rows[i][field];
      if (v !== null && v !== undefined && v !== '') k++;
    }
    return k;
  }
  if (fn === 'distinct') {
    const s = new Set<Cell>();
    for (let i = 0; i < n; i++) {
      const v = rows[i][field];
      if (v !== null && v !== undefined) s.add(v);
    }
    return s.size;
  }
  if (fn === 'median') {
    const nums: number[] = [];
    for (let i = 0; i < n; i++) {
      const v = rows[i][field];
      if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
    }
    if (!nums.length) return null;
    nums.sort((a, b) => a - b);
    const mid = nums.length >> 1;
    return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
  }
  const a = new Acc();
  for (let i = 0; i < n; i++) a.add(rows[i][field]);
  return a.result(fn);
}

/** Running totals for sum / avg / min / max / count, so big groups never have to be held as lists of rows. */
class Acc {
  sum = 0;
  n = 0;
  lo = 0;
  hi = 0;
  cnt = 0;
  constructor(private readonly field: string = '') {}
  addRow(r: Row): void {
    this.add(r[this.field]);
  }
  add(v: Cell | undefined): void {
    if (v !== null && v !== undefined && v !== '') this.cnt++;
    if (typeof v === 'number' && Number.isFinite(v)) {
      this.sum += v;
      this.lo = this.n === 0 ? v : v < this.lo ? v : this.lo;
      this.hi = this.n === 0 ? v : v > this.hi ? v : this.hi;
      this.n++;
    }
  }
  result(fn: AggFn): Cell {
    if (fn === 'count') return this.cnt;
    if (fn === 'sum') return this.sum;
    if (!this.n) return null;
    return fn === 'avg' ? this.sum / this.n : fn === 'min' ? this.lo : this.hi;
  }
}

const STREAMABLE = new Set<AggFn | undefined>(['sum', 'avg', 'min', 'max', 'count', undefined]);

export interface QuerySpec {
  dims: DimField[];
  vals: ValueField[];
  sortBy?: 'axis' | 'value';
  sortDir?: 'asc' | 'desc';
  topN?: number;
  /** Default sort when the user hasn't chosen one. */
  defaultSort?: 'axis' | 'value';
}

function cmpKey(a: Key, b: Key): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}
function numVal(c: Cell | undefined): number {
  return typeof c === 'number' ? c : c === null || c === undefined ? -Infinity : Number(c) || 0;
}

/** Group rows by dims and compute every value (column aggregate or measure) for each group. */
export function runQuery(
  report: Report,
  env: Env,
  rows: Row[],
  spec: QuerySpec,
): QueryOut {
  try {
    const cols = env.cols;
    const measureById = new Map(report.measures.map((m) => [m.id, m]));
    const nd = spec.dims.length;
    const dimCols = spec.dims.map((d) => cols.get(d.field));

    interface Bucket {
      keys: Key[];
      rows: Row[];
      accs?: (Acc | RollAcc)[];
    }
    const order: Bucket[] = []; // buckets in the order their first row appeared
    // Plain column totals (sum / avg / min / max / count) are accumulated as rows go by; anything else
    // (measures, distinct count, median) needs the rows of each group.
    const stream = nd > 0 && spec.vals.length > 0 && spec.vals.every((v) => !v.measure && !!v.field && STREAMABLE.has(v.fn ?? 'sum'));
    const roll = env.rollup;
    const mkAcc = (field: string): Acc | RollAcc => {
      if (!roll) return new Acc(field);
      if (cols.get(field)?.hidden) throw new RollupError(`${field} is a bookkeeping column of the summary and cannot be used.`);
      return new RollAcc(field, cols.get(field), roll.weight);
    };

    if (nd === 0) {
      order.push({ keys: [], rows });
    } else {
      const root = new Map<Key, unknown>();
      const keyAt = (r: Row, i: number): Key => keyOf(r[spec.dims[i].field], dimCols[i], spec.dims[i].grain);
      for (let ri = 0; ri < rows.length; ri++) {
        const r = rows[ri];
        let m = root;
        let b: Bucket | undefined;
        const keys: Key[] = nd === 1 ? [] : new Array(nd);
        for (let i = 0; i < nd; i++) {
          const k = keyAt(r, i);
          if (nd > 1) keys[i] = k;
          if (i === nd - 1) {
            b = m.get(k) as Bucket | undefined;
            if (!b) {
              b = { keys: nd === 1 ? [k] : keys, rows: [], accs: stream ? spec.vals.map((v) => mkAcc(v.field as string)) : undefined };
              m.set(k, b);
              order.push(b);
            }
          } else {
            let next = m.get(k) as Map<Key, unknown> | undefined;
            if (!next) m.set(k, (next = new Map()));
            m = next;
          }
        }
        if (stream) {
          const accs = (b as Bucket).accs as (Acc | RollAcc)[];
          for (let v = 0; v < accs.length; v++) accs[v].addRow(r);
        } else (b as Bucket).rows.push(r);
      }
    }
    const base: Ctx = { ...env, rows, allRows: rows, depth: 0 };
    const groups: Group[] = [];
    for (const b of order) {
      const vals: Record<string, Cell> = {};
      for (let vi = 0; vi < spec.vals.length; vi++) {
        const v = spec.vals[vi];
        if (v.measure) {
          const m = measureById.get(v.measure);
          if (!m) throw new Error('A measure used by this visual was deleted');
          vals[v.id] = evaluate(parse(m.expr), { ...base, rows: b.rows });
        } else if (v.field) {
          vals[v.id] = b.accs ? b.accs[vi].result(v.fn ?? 'sum') : aggColumn(b.rows, v.field, v.fn ?? 'sum', env);
        }
      }
      groups.push({
        keys: b.keys,
        labels: b.keys.map((k, i) => labelOf(k, cols.get(spec.dims[i].field), spec.dims[i].grain)),
        vals,
      });
    }
    return { groups: sortGroups(groups, spec) };
  } catch (e) {
    return { groups: [], error: e instanceof Error ? e.message : String(e) };
  }
}

function sortGroups(groups: Group[], spec: QuerySpec): Group[] {
  if (!spec.dims.length) return groups;
  const by = spec.sortBy ?? spec.defaultSort ?? 'axis';
  const dir = spec.sortDir ?? (by === 'value' ? 'desc' : 'asc');
  const sign = dir === 'asc' ? 1 : -1;
  const firstVal = spec.vals[0]?.id;

  // Rank the first dimension (category). With a legend, rank categories by their total so stacks stay together.
  const order = new Map<string, number>();
  const cats = new Map<string, { key: Key; total: number }>();
  for (const g of groups) {
    const id = String(g.keys[0]);
    const c = cats.get(id) ?? { key: g.keys[0], total: 0 };
    if (firstVal) c.total += by === 'value' ? (numVal(g.vals[firstVal]) === -Infinity ? 0 : numVal(g.vals[firstVal])) : 0;
    cats.set(id, c);
  }
  const ranked = [...cats.entries()].sort(([, a], [, b]) =>
    by === 'value' ? sign * (a.total - b.total) : sign * cmpKey(a.key, b.key),
  );
  ranked.forEach(([id], i) => order.set(id, i));
  const top = spec.topN && spec.topN > 0 ? spec.topN : Infinity;
  return groups
    .filter((g) => (order.get(String(g.keys[0])) ?? 0) < top)
    .sort((a, b) => {
      const d = (order.get(String(a.keys[0])) ?? 0) - (order.get(String(b.keys[0])) ?? 0);
      if (d) return d;
      for (let i = 1; i < a.keys.length; i++) {
        const c = cmpKey(a.keys[i], b.keys[i]);
        if (c) return c;
      }
      return 0;
    });
}

export { makeEnv };
