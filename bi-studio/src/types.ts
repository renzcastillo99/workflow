export type ColType = 'text' | 'number' | 'date' | 'boolean';
export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;

export interface Column {
  name: string;
  type: ColType;
  /** Formula for calculated columns (evaluated once per row). */
  calc?: string;
  /** Summarised data: this column holds a group's total, and these companions hold its non-blank count, smallest and largest value. */
  rollMeasure?: { n: string; min: string; max: string };
  /** Bookkeeping column of summarised data (row counts, minimums...). Never shown, never usable on its own. */
  hidden?: boolean;
}
/** Set when the rows are not records but groups made while importing a file too big to hold row by row. */
export interface Rollup {
  /** Column holding how many source rows each group stands for. */
  weight: string;
  /** Rows in the file that were summarised. */
  sourceRows: number;
  /** Date columns were cut to this step (day, month, quarter or year). */
  dateStep: Record<string, Grain>;
  /** What the real dates looked like before they were cut to the step: first day, last day, and how many different days occur. */
  dates?: Record<string, { min: number; max: number; days: number }>;
  /** The file the groups came from. */
  source: string;
}
export interface Dataset {
  name: string;
  columns: Column[];
  rows: Row[];
  rollup?: Rollup;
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
  /** Hand-made placement on narrower screens (used when the page's `manual` flag for that device is on). */
  alt?: { tablet?: Rect; mobile?: Rect };
}

/** A position on the dashboard grid. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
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
  /** Devices whose layout was arranged by hand; the others are worked out from the desktop layout. */
  manual?: { tablet?: boolean; mobile?: boolean };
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
