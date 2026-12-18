import type { Cell, Dataset, Filter, FormatKind, Key, Report, Row, ValueField, Visual } from '../types';
import { dimLabel, valueFormat, valueLabel } from './format';
import { filterRows, runQuery, type Group, type QueryOut, type QuerySpec } from './query';
import { keyOf, labelOf } from './infer';
import type { Env } from './expr';

export interface ValDef {
  id: string;
  label: string;
  fmt: FormatKind;
}

export function visualSpec(v: Visual, ds: Dataset): QuerySpec {
  const o = v.options;
  const axis = v.dims.axis ?? [];
  const legend = v.dims.legend ?? [];
  const values = v.vals.values ?? [];
  const isDateAxis = axis[0] ? ds.columns.find((c) => c.name === axis[0].field)?.type === 'date' : false;
  const common = { sortBy: o.sortBy, sortDir: o.sortDir, topN: o.topN };
  switch (v.type) {
    case 'column':
    case 'bar':
    case 'line':
    case 'area':
      return {
        ...common,
        dims: [...axis.slice(0, 1), ...legend.slice(0, 1)],
        vals: legend.length ? values.slice(0, 1) : values,
        defaultSort: v.type === 'line' || v.type === 'area' || isDateAxis ? 'axis' : 'value',
      };
    case 'pie':
    case 'donut':
    case 'treemap':
      return { ...common, dims: axis.slice(0, 1), vals: values.slice(0, 1), defaultSort: 'value' };
    case 'scatter':
      return { dims: axis.slice(0, 1), vals: [...(v.vals.x ?? []), ...(v.vals.y ?? []), ...(v.vals.size ?? [])] };
    case 'card':
      return { dims: [], vals: values.slice(0, 1) };
    case 'table':
      return { dims: v.dims.dims ?? [], vals: values, topN: undefined, defaultSort: 'axis' };
    default:
      return { dims: [], vals: [] };
  }
}

export function valDefs(vals: ValueField[], report: Report): ValDef[] {
  return vals.map((v) => ({ id: v.id, label: valueLabel(v, report), fmt: valueFormat(v, report) }));
}

export function autoTitle(v: Visual, report: Report): string {
  if (v.title.trim()) return v.title;
  const spec = visualSpec(v, { name: '', columns: [], rows: [] });
  const vals = valDefs(v.type === 'scatter' ? spec.vals : (v.vals.values ?? []), report).map((d) => d.label);
  switch (v.type) {
    case 'card':
      return vals[0] ?? '';
    case 'slicer':
      return v.dims.axis?.[0] ? dimLabel(v.dims.axis[0]) : 'Slicer';
    case 'scatter':
      return vals.slice(0, 2).join(' vs ');
    case 'table':
    case 'text':
      return '';
    default: {
      const dims = (v.dims.axis ?? []).map(dimLabel);
      if (!vals.length) return dims[0] ?? '';
      const lg = v.dims.legend?.[0] ? ` and ${dimLabel(v.dims.legend[0])}` : '';
      return `${vals.join(' and ')}${dims.length ? ` by ${dims[0]}${lg}` : ''}`;
    }
  }
}

export interface VisualResult {
  out: QueryOut;
  spec: QuerySpec;
  defs: ValDef[];
  rowCount: number;
  /** Grand-total row for tables. */
  totals?: Record<string, Cell>;
}

export function queryVisual(v: Visual, ds: Dataset, report: Report, env: Env, ambient: Filter[]): VisualResult {
  const spec = visualSpec(v, ds);
  let rows: Row[];
  try {
    rows = filterRows(ds, v.filters?.length ? [...ambient, ...v.filters] : ambient, v.id, env.cols);
  } catch (e) {
    return { out: { groups: [], error: e instanceof Error ? e.message : String(e) }, spec, defs: valDefs(spec.vals, report), rowCount: 0 };
  }
  const out = runQuery(report, env, rows, spec);
  let totals: Record<string, Cell> | undefined;
  if (v.type === 'table' && v.options.totals !== false && spec.vals.length && !out.error) {
    totals = runQuery(report, env, rows, { dims: [], vals: spec.vals }).groups[0]?.vals;
  }
  return { out, spec, defs: valDefs(spec.vals, report), rowCount: rows.length, totals };
}

/** Distinct values for a slicer (filtered by everything except the slicer itself). */
export interface SlicerItem {
  key: Exclude<Key, null>;
  label: string;
  count: number;
}
export function slicerItems(v: Visual, ds: Dataset, env: Env, ambient: Filter[]): SlicerItem[] {
  const d = v.dims.axis?.[0];
  if (!d) return [];
  const col = env.cols.get(d.field);
  let rows: Row[];
  try {
    rows = filterRows(ds, ambient, v.id, env.cols);
  } catch {
    return [];
  }
  const m = new Map<string, SlicerItem>();
  for (const r of rows) {
    const k = keyOf(r[d.field], col, d.grain);
    if (k === null) continue;
    const id = `${typeof k}:${k}`;
    const e = m.get(id);
    if (e) e.count++;
    else m.set(id, { key: k, label: labelOf(k, col, d.grain), count: 1 });
  }
  return [...m.values()].sort((a, b) =>
    typeof a.key === 'number' && typeof b.key === 'number'
      ? a.key - b.key
      : a.label.localeCompare(b.label, undefined, { numeric: true }),
  );
}

export function groupsToCsv(groups: Group[], dimNames: string[], defs: ValDef[]): string {
  const esc = (s: Cell | undefined) => {
    const t = s === null || s === undefined ? '' : String(s);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const head = [...dimNames, ...defs.map((d) => d.label)].map(esc).join(',');
  const body = groups.map((g) => [...g.labels, ...defs.map((d) => g.vals[d.id])].map(esc).join(','));
  return [head, ...body].join('\n');
}
