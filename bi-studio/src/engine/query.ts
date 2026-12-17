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

/** Rows that pass every filter, ignoring filters produced by `excludeSource` (a slicer isn't filtered by itself). */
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
  return ds.rows.filter((r) => active.every((f) => rowPasses(r, f, cmap)));
}

function aggColumn(rows: Row[], field: string, fn: AggFn): Cell {
  if (fn === 'count') {
    let n = 0;
    for (const r of rows) if (r[field] !== null && r[field] !== undefined && r[field] !== '') n++;
    return n;
  }
  if (fn === 'distinct') {
    const s = new Set<Cell>();
    for (const r of rows) if (r[field] !== null && r[field] !== undefined) s.add(r[field]);
    return s.size;
  }
  const nums: number[] = [];
  for (const r of rows) {
    const v = r[field];
    if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
  }
  if (fn === 'sum') return nums.reduce((a, b) => a + b, 0);
  if (!nums.length) return null;
  if (fn === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (fn === 'min') return nums.reduce((a, b) => (b < a ? b : a));
  if (fn === 'max') return nums.reduce((a, b) => (b > a ? b : a));
  nums.sort((a, b) => a - b);
  const mid = nums.length >> 1;
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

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
    const buckets = new Map<string, { keys: Key[]; rows: Row[] }>();
    if (!spec.dims.length) {
      buckets.set('', { keys: [], rows });
    } else {
      for (const r of rows) {
        const keys = spec.dims.map((d) => keyOf(r[d.field], cols.get(d.field), d.grain));
        const id = keys.map((k) => (k === null ? '\u0000' : typeof k + ':' + k)).join('\u0001');
        let b = buckets.get(id);
        if (!b) buckets.set(id, (b = { keys, rows: [] }));
        b.rows.push(r);
      }
    }
    const measureById = new Map(report.measures.map((m) => [m.id, m]));
    const base: Ctx = { ...env, rows, allRows: rows, depth: 0 };
    const groups: Group[] = [];
    for (const b of buckets.values()) {
      const vals: Record<string, Cell> = {};
      for (const v of spec.vals) {
        if (v.measure) {
          const m = measureById.get(v.measure);
          if (!m) throw new Error('A measure used by this visual was deleted');
          vals[v.id] = evaluate(parse(m.expr), { ...base, rows: b.rows });
        } else if (v.field) {
          vals[v.id] = aggColumn(b.rows, v.field, v.fn ?? 'sum');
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
