import type { AggFn, Cell, Column, Rollup, Row } from '../types';

/**
 * Summarised data: a file too big to keep row by row is read once and reduced to one row per group
 * (for example per month x region x category). Each group row says how many source rows it stands for, and for
 * every numeric column keeps the group's total, how many values were not blank, and the smallest and largest value.
 * That is enough to give the exact same sum, count, average, minimum and maximum as the original rows would,
 * for any grouping that is coarser than the one chosen at import. Median and distinct count of a number cannot be
 * recovered from totals, and say so instead of guessing.
 */

export class RollupError extends Error {}

export const ROLL_WEIGHT = 'Rows';
export const companion = (name: string, kind: 'n' | 'min' | 'max') => `${name} (${kind === 'n' ? 'count' : kind})`;

/** Wording used wherever a formula needs the original rows. */
export const needsRows = (what: string) =>
  `This data was summarised while it was imported, so ${what}. Use a plain column, for example SUM([Revenue]), or import the original rows.`;

export function isRollColumn(c: Column | undefined): boolean {
  return !!c && (!!c.rollMeasure || !!c.hidden);
}

/** How many source rows a row stands for. */
export function weightOf(roll: Rollup | undefined): (r: Row) => number {
  if (!roll) return () => 1;
  const w = roll.weight;
  return (r) => {
    const v = r[w];
    return typeof v === 'number' ? v : 1;
  };
}

/**
 * Running total for sum / avg / min / max / count of one column of summarised rows.
 * A numeric "measure" column is read through its companions (count, min, max); a plain column (a group-by
 * column) counts every row as many times as it stands for.
 */
export class RollAcc {
  private sum = 0;
  private n = 0;
  private lo = 0;
  private hi = 0;
  private cnt = 0;
  private seen = false;
  private readonly m: Column['rollMeasure'];
  constructor(
    private readonly field: string,
    col: Column | undefined,
    private readonly weight: string,
  ) {
    this.m = col?.rollMeasure;
  }
  addRow(r: Row): void {
    const v = r[this.field];
    if (this.m) {
      if (typeof v === 'number' && Number.isFinite(v)) this.sum += v;
      const n = r[this.m.n];
      if (typeof n === 'number' && n > 0) {
        this.n += n;
        this.cnt += n;
        const a = r[this.m.min];
        const b = r[this.m.max];
        if (typeof a === 'number') this.lo = this.seen ? Math.min(this.lo, a) : a;
        if (typeof b === 'number') this.hi = this.seen ? Math.max(this.hi, b) : b;
        this.seen = true;
      }
      return;
    }
    const wv = r[this.weight];
    const w = typeof wv === 'number' ? wv : 1;
    if (v !== null && v !== undefined && v !== '') this.cnt += w;
    if (typeof v === 'number' && Number.isFinite(v)) {
      this.sum += v * w;
      this.n += w;
      this.lo = this.seen ? Math.min(this.lo, v) : v;
      this.hi = this.seen ? Math.max(this.hi, v) : v;
      this.seen = true;
    }
  }
  result(fn: AggFn): Cell {
    if (fn === 'count') return this.cnt;
    if (fn === 'sum') return this.sum;
    if (!this.n) return null;
    return fn === 'avg' ? this.sum / this.n : fn === 'min' ? this.lo : this.hi;
  }
}

/** Count of source rows in a set of summarised rows. */
export function countRows(rows: Row[], roll: Rollup): number {
  const w = roll.weight;
  let k = 0;
  for (let i = 0; i < rows.length; i++) {
    const v = rows[i][w];
    k += typeof v === 'number' ? v : 1;
  }
  return k;
}

/** median / distinct count of a column that only exists as totals. */
export function checkExact(fn: 'median' | 'distinct', field: string, col: Column | undefined): void {
  if (fn === 'median') throw new RollupError(needsRows(`the median of ${field} cannot be worked out`));
  if (col?.rollMeasure) throw new RollupError(needsRows(`the number of distinct values of ${field} cannot be worked out`));
}
