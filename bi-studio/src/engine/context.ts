import type { Column, CrossFilter, Filter, Page, Report, Visual } from '../types';
import { crossAsFilter } from './query';

export type SlicerMode = 'list' | 'range';

export function slicerMode(v: Visual, col: Column | undefined): SlicerMode {
  const d = v.dims.axis?.[0];
  if (!col) return 'list';
  if (col.type === 'number') return 'range';
  if (col.type === 'date' && !d?.grain) return 'range';
  return 'list';
}

/** Every filter that applies to the visuals on a page: report + page filters, slicer selections, and the active cross-filter. */
export function ambientFilters(
  report: Report,
  page: Page,
  cols: Map<string, Column>,
  cross: CrossFilter | null,
): Filter[] {
  const out: Filter[] = [...report.filters, ...page.filters];
  for (const v of page.visuals) {
    if (v.type !== 'slicer') continue;
    const d = v.dims.axis?.[0];
    if (!d) continue;
    const mode = slicerMode(v, cols.get(d.field));
    if (mode === 'list' && v.options.selected?.length) {
      out.push({ id: `s_${v.id}`, field: d.field, grain: d.grain, kind: 'in', values: v.options.selected, sourceId: v.id });
    } else if (mode === 'range' && (v.options.min != null || v.options.max != null)) {
      out.push({ id: `s_${v.id}`, field: d.field, kind: 'range', min: v.options.min, max: v.options.max, sourceId: v.id });
    }
  }
  if (cross) out.push(crossAsFilter(cross));
  return out;
}
