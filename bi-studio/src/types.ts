export type ColType = 'text' | 'number' | 'date' | 'boolean';
export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;

export interface Column {
  name: string;
  type: ColType;
  /** Formula for calculated columns (evaluated once per row). */
  calc?: string;
}
export interface Dataset {
  name: string;
  columns: Column[];
  rows: Row[];
}

export type AggFn = 'sum' | 'avg' | 'count' | 'distinct' | 'min' | 'max' | 'median';
export type Grain = 'year' | 'quarter' | 'month' | 'day';
export type FormatKind = 'auto' | 'number' | 'integer' | 'decimal2' | 'currency' | 'percent';

/** A grouping field (axis, legend, table column). Dates are bucketed by `grain`. */
export interface DimField {
  field: string;
  grain?: Grain;
}
/** A value: either a column aggregated with `fn`, or a reference to a measure. */
export interface ValueField {
  id: string;
  field?: string;
  fn?: AggFn;
  measure?: string;
  format?: FormatKind;
}
export interface Measure {
  id: string;
  name: string;
  expr: string;
  format: FormatKind;
}

export type VisualType =
  | 'card'
  | 'column'
  | 'bar'
  | 'line'
  | 'area'
  | 'pie'
  | 'donut'
  | 'scatter'
  | 'treemap'
  | 'table'
  | 'slicer'
  | 'text';

export interface VisualOptions {
  stacked?: boolean;
  sortBy?: 'axis' | 'value';
  sortDir?: 'asc' | 'desc';
  topN?: number;
  labels?: boolean;
  color?: string;
  text?: string;
  fontSize?: number;
  bold?: boolean;
  totals?: boolean;
  /** Card: abbreviate millions and above (₱36M) so a row of KPI cards reads evenly. */
  compact?: boolean;
  /** Slicer: show choices as horizontal tiles instead of a checkbox list. */
  tiles?: boolean;
  /** Slicer: selected list keys. */
  selected?: (string | number)[];
  /** Slicer: numeric / date range. */
  min?: number | null;
  max?: number | null;
}

export interface Visual {
  id: string;
  type: VisualType;
  title: string;
  showTitle: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  dims: Record<string, DimField[]>;
  vals: Record<string, ValueField[]>;
  options: VisualOptions;
  /** Filters that apply to this visual only (e.g. an answer about "2024" or "Luzon"); page filters and slicers still apply on top. */
  filters?: Filter[];
}

export interface Filter {
  id: string;
  field: string;
  grain?: Grain;
  kind: 'in' | 'range';
  values?: (string | number)[];
  min?: number | null;
  max?: number | null;
  /** Slicer that produced this filter; a slicer is not filtered by itself. */
  sourceId?: string;
}

export interface Page {
  id: string;
  name: string;
  visuals: Visual[];
  filters: Filter[];
}

export type ThemeId = 'classic' | 'ocean' | 'sunset' | 'forest' | 'mono';

export interface Report {
  id: string;
  name: string;
  pages: Page[];
  measures: Measure[];
  filters: Filter[];
  theme: ThemeId;
  currency: string;
}

export type Key = string | number | null;

export interface CrossFilter {
  visualId: string;
  field: string;
  grain?: Grain;
  key: Exclude<Key, null>;
}
