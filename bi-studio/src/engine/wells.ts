import type { AggFn, Column, DimField, Grain, ValueField, Visual, VisualType } from '../types';
import { uid } from './util';

export interface WellDef {
  key: string;
  label: string;
  kind: 'dim' | 'val';
  max?: number;
}

export const WELLS: Record<VisualType, WellDef[]> = {
  column: [
    { key: 'axis', label: 'X-axis', kind: 'dim', max: 1 },
    { key: 'legend', label: 'Legend', kind: 'dim', max: 1 },
    { key: 'values', label: 'Y-axis', kind: 'val' },
  ],
  bar: [
    { key: 'axis', label: 'Y-axis', kind: 'dim', max: 1 },
    { key: 'legend', label: 'Legend', kind: 'dim', max: 1 },
    { key: 'values', label: 'X-axis', kind: 'val' },
  ],
  line: [
    { key: 'axis', label: 'X-axis', kind: 'dim', max: 1 },
    { key: 'legend', label: 'Legend', kind: 'dim', max: 1 },
    { key: 'values', label: 'Y-axis', kind: 'val' },
  ],
  area: [
    { key: 'axis', label: 'X-axis', kind: 'dim', max: 1 },
    { key: 'legend', label: 'Legend', kind: 'dim', max: 1 },
    { key: 'values', label: 'Y-axis', kind: 'val' },
  ],
  pie: [
    { key: 'axis', label: 'Legend', kind: 'dim', max: 1 },
    { key: 'values', label: 'Values', kind: 'val', max: 1 },
  ],
  donut: [
    { key: 'axis', label: 'Legend', kind: 'dim', max: 1 },
    { key: 'values', label: 'Values', kind: 'val', max: 1 },
  ],
  treemap: [
    { key: 'axis', label: 'Category', kind: 'dim', max: 1 },
    { key: 'values', label: 'Values', kind: 'val', max: 1 },
  ],
  scatter: [
    { key: 'axis', label: 'Details', kind: 'dim', max: 1 },
    { key: 'x', label: 'X-axis', kind: 'val', max: 1 },
    { key: 'y', label: 'Y-axis', kind: 'val', max: 1 },
    { key: 'size', label: 'Size', kind: 'val', max: 1 },
  ],
  card: [{ key: 'values', label: 'Value', kind: 'val', max: 1 }],
  table: [
    { key: 'dims', label: 'Columns', kind: 'dim' },
    { key: 'values', label: 'Values', kind: 'val' },
  ],
  slicer: [{ key: 'axis', label: 'Field', kind: 'dim', max: 1 }],
  text: [],
};

export const VISUAL_NAMES: Record<VisualType, string> = {
  column: 'Column chart',
  bar: 'Bar chart',
  line: 'Line chart',
  area: 'Area chart',
  pie: 'Pie chart',
  donut: 'Donut chart',
  treemap: 'Treemap',
  scatter: 'Scatter / bubble',
  card: 'Card (KPI)',
  table: 'Table',
  slicer: 'Slicer',
  text: 'Text box',
};

export type FieldRef = { kind: 'col'; name: string } | { kind: 'measure'; id: string };

export function defaultGrain(type: VisualType): Grain {
  if (type === 'table') return 'day';
  if (type === 'slicer') return 'year';
  return 'month';
}

export function aggChoices(col: Column | undefined): AggFn[] {
  // a total kept by a summary import can be summed, averaged, counted and ranged, but not medianed
  if (col?.rollMeasure) return ['sum', 'avg', 'min', 'max', 'count'];
  return col?.type === 'number'
    ? ['sum', 'avg', 'min', 'max', 'median', 'count', 'distinct']
    : ['count', 'distinct'];
}

export function makeDim(v: Visual, col: Column): DimField {
  return col.type === 'date' ? { field: col.name, grain: defaultGrain(v.type) } : { field: col.name };
}
export function makeVal(ref: FieldRef, col?: Column): ValueField {
  if (ref.kind === 'measure') return { id: uid('f'), measure: ref.id };
  return { id: uid('f'), field: ref.name, fn: col?.type === 'number' ? 'sum' : 'count' };
}

function wellDef(v: Visual, key: string): WellDef | undefined {
  return WELLS[v.type].find((w) => w.key === key);
}

/** Put a field into a specific well (drag & drop). Returns null if the well can't take it. */
export function dropOnWell(v: Visual, key: string, ref: FieldRef, cols: Map<string, Column>): Visual | null {
  const def = wellDef(v, key);
  if (!def) return null;
  if (ref.kind === 'col' && cols.get(ref.name)?.hidden) return null;
  if (def.kind === 'dim') {
    if (ref.kind !== 'col') return null;
    const col = cols.get(ref.name);
    if (!col || col.rollMeasure) return null;
    const cur = v.dims[key] ?? [];
    const item = makeDim(v, col);
    const next = def.max && cur.length >= def.max ? [...cur.slice(0, def.max - 1), item] : [...cur, item];
    return { ...v, dims: { ...v.dims, [key]: next } };
  }
  const col = ref.kind === 'col' ? cols.get(ref.name) : undefined;
  if (ref.kind === 'col' && !col) return null;
  const cur = v.vals[key] ?? [];
  const item = makeVal(ref, col);
  const next = def.max && cur.length >= def.max ? [...cur.slice(0, def.max - 1), item] : [...cur, item];
  return { ...v, vals: { ...v.vals, [key]: next } };
}

/** Tick a field in the Fields pane: choose the most natural well, like Power BI does. */
export function autoPlace(v: Visual, ref: FieldRef, cols: Map<string, Column>): Visual | null {
  const col = ref.kind === 'col' ? cols.get(ref.name) : undefined;
  if (ref.kind === 'col' && (!col || col.hidden)) return null;
  const wells = WELLS[v.type];
  const isNumber = col?.type === 'number';
  const room = (w: WellDef) => {
    const n = w.kind === 'dim' ? (v.dims[w.key]?.length ?? 0) : (v.vals[w.key]?.length ?? 0);
    return !w.max || n < w.max;
  };
  let target: WellDef | undefined;
  if (ref.kind === 'measure' || isNumber) {
    if (v.type === 'slicer') target = wells[0];
    else target = wells.find((w) => w.kind === 'val' && room(w));
    if (!target && v.type === 'card') target = wells.find((w) => w.kind === 'val'); // replace
  } else if (v.type === 'card') {
    target = wells.find((w) => w.kind === 'val');
  } else {
    target = wells.find((w) => w.kind === 'dim' && room(w));
  }
  if (!target) return null;
  return dropOnWell(v, target.key, ref, cols);
}

export function refUsed(v: Visual, ref: FieldRef): boolean {
  if (ref.kind === 'col') {
    return (
      Object.values(v.dims).some((l) => l.some((d) => d.field === ref.name)) ||
      Object.values(v.vals).some((l) => l.some((d) => d.field === ref.name))
    );
  }
  return Object.values(v.vals).some((l) => l.some((d) => d.measure === ref.id));
}

/** Remove every use of a field (used when ticking it off, or deleting a column / measure). */
export function removeRef(v: Visual, ref: FieldRef): Visual {
  const dims: Visual['dims'] = {};
  for (const [k, l] of Object.entries(v.dims)) {
    dims[k] = l.filter((d) => !(ref.kind === 'col' && d.field === ref.name));
  }
  const vals: Visual['vals'] = {};
  for (const [k, l] of Object.entries(v.vals)) {
    vals[k] = l.filter((d) => (ref.kind === 'col' ? d.field !== ref.name : d.measure !== ref.id));
  }
  return { ...v, dims, vals };
}

/** Switch visual type, keeping fields in wells that exist on the new type (and spilling the rest sensibly). */
export function changeType(v: Visual, type: VisualType): Visual {
  const wells = WELLS[type];
  const dims: Visual['dims'] = {};
  const vals: Visual['vals'] = {};
  const dimItems = Object.values(v.dims).flat();
  const valItems = Object.values(v.vals).flat();
  const dimWells = wells.filter((w) => w.kind === 'dim');
  const valWells = wells.filter((w) => w.kind === 'val');
  // keep same-key wells first
  for (const w of wells) {
    if (w.kind === 'dim' && v.dims[w.key]) dims[w.key] = v.dims[w.key].slice(0, w.max ?? 99);
    if (w.kind === 'val' && v.vals[w.key]) vals[w.key] = v.vals[w.key].slice(0, w.max ?? 99);
  }
  const usedD = new Set(Object.values(dims).flat());
  const usedV = new Set(Object.values(vals).flat());
  for (const d of dimItems.filter((d) => !usedD.has(d))) {
    const w = dimWells.find((w) => !w.max || (dims[w.key]?.length ?? 0) < w.max);
    if (w) dims[w.key] = [...(dims[w.key] ?? []), d];
  }
  for (const d of valItems.filter((d) => !usedV.has(d))) {
    const w = valWells.find((w) => !w.max || (vals[w.key]?.length ?? 0) < w.max);
    if (w) vals[w.key] = [...(vals[w.key] ?? []), d];
  }
  return { ...v, type, dims, vals };
}
