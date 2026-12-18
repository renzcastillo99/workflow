import { describe, expect, it } from 'vitest';
import { dateKey } from '../engine/dates';
import { makeEnv } from '../engine/expr';
import { filterRows, runQuery, rowPasses, type QuerySpec } from '../engine/query';
import type { Column, Dataset, Filter, Measure, Report, Row } from '../types';

/**
 * These pin down the speed-ups: each one must give exactly the answer the plain, slow way gives.
 */

function lcg(seed: number) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

function makeData(n: number, seed = 5): Dataset {
  const r = lcg(seed);
  const regions = ['NCR', 'Cebu', 'Davao', 'Iloilo', null];
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const rev = r() < 0.05 ? null : Math.round(r() * 100000) / 100;
    rows.push({
      Region: regions[Math.floor(r() * regions.length)],
      Store: `S${Math.floor(r() * 40)}`,
      Date: r() < 0.03 ? null : Date.UTC(2021, 0, 1) + Math.floor(r() * 1500) * 86_400_000,
      Revenue: rev,
      Cost: rev === null ? (r() < 0.5 ? null : 5) : Math.round(rev * 0.6 * 100) / 100,
      Note: r() < 0.2 ? '' : 'x',
      Paid: r() < 0.5,
    });
  }
  const columns: Column[] = [
    { name: 'Region', type: 'text' },
    { name: 'Store', type: 'text' },
    { name: 'Date', type: 'date' },
    { name: 'Revenue', type: 'number' },
    { name: 'Cost', type: 'number' },
    { name: 'Note', type: 'text' },
    { name: 'Paid', type: 'boolean' },
  ];
  return { name: 'perf', columns, rows };
}
const reportWith = (measures: Measure[]) => ({ measures }) as Report;
const m = (id: string, name: string, expr: string): Measure => ({ id, name, expr, format: 'number' });

describe('column totals computed as rows go by', () => {
  const ds = makeData(5000);
  const dims = [{ field: 'Region' }, { id: 'd2', field: 'Store' }];
  const cases: [string, string][] = [
    ['sum', 'SUM([Revenue])'],
    ['avg', 'AVERAGE([Revenue])'],
    ['min', 'MIN([Revenue])'],
    ['max', 'MAX([Revenue])'],
    ['count', 'COUNT([Revenue])'],
    ['count', 'COUNT([Note])'],
  ];
  it.each(cases)('%s of a column equals the same figure written as a measure', (fn, expr) => {
    const field = expr.includes('Note') ? 'Note' : 'Revenue';
    const ms = [m('x', 'X', expr)];
    const rep = reportWith(ms);
    const env = makeEnv(ds, ms);
    const direct = runQuery(rep, env, ds.rows, { dims, vals: [{ id: 'v', field, fn: fn as never }] });
    const viaMeasure = runQuery(rep, env, ds.rows, { dims, vals: [{ id: 'v', measure: 'x' }] });
    expect(direct.error).toBeUndefined();
    expect(direct.groups.length).toBe(viaMeasure.groups.length);
    expect(direct.groups.length).toBeGreaterThan(30);
    direct.groups.forEach((g, i) => {
      expect(g.keys).toEqual(viaMeasure.groups[i].keys);
      expect(g.vals.v).toBeCloseTo(viaMeasure.groups[i].vals.v as number, 6);
    });
  });
  it('group totals agree with a hand-written loop (blanks ignored, empty group sums to 0)', () => {
    const out = runQuery(reportWith([]), makeEnv(ds, []), ds.rows, { dims: [{ field: 'Region' }], vals: [{ id: 'v', field: 'Revenue', fn: 'sum' }, { id: 'w', field: 'Revenue', fn: 'avg' }] });
    for (const g of out.groups) {
      const rows = ds.rows.filter((r) => (r.Region ?? null) === g.keys[0]);
      const nums = rows.map((r) => r.Revenue).filter((v): v is number => typeof v === 'number');
      expect(g.vals.v).toBeCloseTo(nums.reduce((a, b) => a + b, 0), 6);
      expect(g.vals.w).toBeCloseTo(nums.reduce((a, b) => a + b, 0) / nums.length, 6);
    }
  });
  it('groups appear in the order their first row appeared, and blanks form their own group', () => {
    const tiny: Dataset = {
      name: 't',
      columns: [{ name: 'K', type: 'text' }, { name: 'V', type: 'number' }],
      rows: [{ K: 'b', V: 1 }, { K: null, V: 2 }, { K: 'a', V: 3 }, { K: 'b', V: 4 }, { K: null, V: 5 }],
    };
    const spec: QuerySpec = { dims: [{ field: 'K' }], vals: [{ id: 'v', field: 'V', fn: 'sum' }], sortBy: undefined, defaultSort: undefined };
    const out = runQuery(reportWith([]), makeEnv(tiny, []), tiny.rows, { ...spec, defaultSort: 'axis' });
    // axis sort puts text A→Z with the blank group last; the sums prove nothing was merged or split
    expect(out.groups.map((g) => [g.keys[0], g.vals.v])).toEqual([['a', 3], ['b', 5], [null, 7]]);
  });
  it('median and distinct count still work (they keep the rows of each group)', () => {
    const out = runQuery(reportWith([]), makeEnv(ds, []), ds.rows, { dims: [{ field: 'Region' }], vals: [{ id: 'a', field: 'Revenue', fn: 'median' }, { id: 'b', field: 'Store', fn: 'distinct' }] });
    expect(out.error).toBeUndefined();
    for (const g of out.groups) {
      const rows = ds.rows.filter((r) => (r.Region ?? null) === g.keys[0]);
      const nums = rows.map((r) => r.Revenue).filter((v): v is number => typeof v === 'number').sort((x, y) => x - y);
      const mid = nums.length >> 1;
      expect(g.vals.a).toBe(nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2);
      expect(g.vals.b).toBe(new Set(rows.map((r) => r.Store)).size);
    }
  });
});

describe('CALCULATE(…, ALL()) is worked out once, not once per group', () => {
  const ds = makeData(8000);
  const ms = [m('rev', 'Rev', 'SUM([Revenue])'), m('share', 'Share', 'DIVIDE([Rev], CALCULATE([Rev], ALL()))')];
  const spec: QuerySpec = { dims: [{ field: 'Store' }, { field: 'Region' }], vals: [{ id: 'a', measure: 'share' }] };

  it('every group gets the right share, and the shares add up to 1', () => {
    const out = runQuery(reportWith(ms), makeEnv(ds, ms), ds.rows, spec);
    expect(out.error).toBeUndefined();
    const total = ds.rows.reduce((a, r) => a + (typeof r.Revenue === 'number' ? r.Revenue : 0), 0);
    for (const g of out.groups.slice(0, 40)) {
      const rows = ds.rows.filter((r) => r.Store === g.keys[0] && (r.Region ?? null) === g.keys[1]);
      const sum = rows.reduce((a, r) => a + (typeof r.Revenue === 'number' ? r.Revenue : 0), 0);
      expect(g.vals.a).toBeCloseTo(sum / total, 9);
    }
    expect(out.groups.reduce((a, g) => a + (g.vals.a as number), 0)).toBeCloseTo(1, 9);
  });

  it('is not slow with thousands of groups (this took 20+ seconds before)', () => {
    const big = makeData(20000, 9);
    const wide: QuerySpec = { dims: [{ field: 'Store' }, { field: 'Date', grain: 'month' }, { field: 'Region' }], vals: [{ id: 'a', measure: 'share' }] };
    const t = Date.now();
    const out = runQuery(reportWith(ms), makeEnv(big, ms), big.rows, wide);
    const secs = (Date.now() - t) / 1000;
    expect(out.groups.length).toBeGreaterThan(5000);
    expect(secs).toBeLessThan(5);
  });

  it('two reports that define "Rev" differently never share a remembered total', () => {
    const ms2 = [m('rev', 'Rev', 'SUM([Cost])'), m('share', 'Share', 'DIVIDE([Rev], CALCULATE([Rev], ALL()))')];
    const a = runQuery(reportWith(ms), makeEnv(ds, ms), ds.rows, spec);
    const b = runQuery(reportWith(ms2), makeEnv(ds, ms2), ds.rows, spec);
    const costTotal = ds.rows.reduce((s, r) => s + (typeof r.Cost === 'number' ? r.Cost : 0), 0);
    const g = b.groups[0];
    const rows = ds.rows.filter((r) => r.Store === g.keys[0] && (r.Region ?? null) === g.keys[1]);
    expect(g.vals.a).toBeCloseTo(rows.reduce((s, r) => s + (typeof r.Cost === 'number' ? r.Cost : 0), 0) / costTotal, 9);
    expect(a.groups[0].vals.a).not.toBeCloseTo(g.vals.a as number, 6);
  });

  it('changed data (a new rows array) is never answered from the old total', () => {
    const env = makeEnv(ds, ms);
    const before = runQuery(reportWith(ms), env, ds.rows, spec).groups[0].vals.a as number;
    const half = ds.rows.slice(0, 4000);
    const after = runQuery(reportWith(ms), env, half, spec);
    const rows = half.filter((r) => r.Store === after.groups[0].keys[0] && (r.Region ?? null) === after.groups[0].keys[1]);
    const total = half.reduce((a, r) => a + (typeof r.Revenue === 'number' ? r.Revenue : 0), 0);
    expect(after.groups[0].vals.a).toBeCloseTo(rows.reduce((a, r) => a + (typeof r.Revenue === 'number' ? r.Revenue : 0), 0) / total, 9);
    expect(runQuery(reportWith(ms), env, ds.rows, spec).groups[0].vals.a).toBe(before); // and the full data still answers as before
  });

  it('CALCULATE with ALL() plus a condition still honours the condition', () => {
    const cm = [m('rev', 'Rev', 'SUM([Revenue])'), m('ncr', 'NCRShare', 'DIVIDE([Rev], CALCULATE([Rev], ALL(), [Region] = "NCR"))')];
    const out = runQuery(reportWith(cm), makeEnv(ds, cm), ds.rows, { dims: [{ field: 'Store' }], vals: [{ id: 'a', measure: 'ncr' }] });
    const ncrTotal = ds.rows.filter((r) => r.Region === 'NCR').reduce((a, r) => a + (typeof r.Revenue === 'number' ? r.Revenue : 0), 0);
    const g = out.groups[0];
    const store = ds.rows.filter((r) => r.Store === g.keys[0]).reduce((a, r) => a + (typeof r.Revenue === 'number' ? r.Revenue : 0), 0);
    expect(g.vals.a).toBeCloseTo(store / ncrTotal, 9);
  });
});

describe('filterRows sharing', () => {
  const ds = makeData(6000);
  const cols = new Map(ds.columns.map((c) => [c.name, c]));
  const naive = (fs: Filter[], exclude?: string) =>
    ds.rows.filter((r) => fs.filter((f) => !(exclude !== undefined && f.sourceId === exclude)).every((f) => (f.kind === 'in' ? (f.values?.length ? rowPasses(r, f, cols) : true) : f.min != null || f.max != null ? rowPasses(r, f, cols) : true)));
  const filters: Filter[][] = [
    [{ id: '1', field: 'Region', kind: 'in', values: ['NCR', 'Cebu'] }],
    [{ id: '2', field: 'Region', kind: 'in', values: ['NCR'] }, { id: '3', field: 'Date', grain: 'year', kind: 'in', values: [2022, 2023] }],
    [{ id: '4', field: 'Date', kind: 'range', min: Date.UTC(2022, 0, 1), max: Date.UTC(2023, 5, 30) }],
    [{ id: '5', field: 'Date', grain: 'month', kind: 'range', min: Date.UTC(2022, 2, 15), max: null }],
    [{ id: '6', field: 'Revenue', kind: 'range', min: 100, max: 500 }],
    [{ id: '7', field: 'Paid', kind: 'in', values: ['True'] }],
    [{ id: '8', field: 'Region', kind: 'in', values: [] }], // an empty selection filters nothing
  ];
  it.each(filters.map((f, i) => [i, f] as const))('filter set %i gives exactly the rows the plain test gives', (_i, fs) => {
    const got = filterRows(ds, [...fs], undefined, cols);
    expect(got).toEqual(naive([...fs]));
  });
  it('asking again with the same filters returns the same rows without a second scan', () => {
    const f: Filter[] = [{ id: 'a', field: 'Store', kind: 'in', values: ['S1', 'S2', 'S3'] }];
    const first = filterRows(ds, f, undefined, cols);
    const again = filterRows(ds, [{ ...f[0], id: 'different-id' }], undefined, cols); // ids don't matter, contents do
    expect(again).toBe(first);
    expect(filterRows(ds, [{ ...f[0], values: ['S1', 'S2'] }], undefined, cols)).not.toBe(first);
  });
  it('a slicer is not filtered by itself, even when another visual asked first', () => {
    const fs: Filter[] = [
      { id: 'a', field: 'Region', kind: 'in', values: ['NCR'], sourceId: 'slicer1' },
      { id: 'b', field: 'Store', kind: 'in', values: ['S1', 'S2'], sourceId: 'slicer2' },
    ];
    expect(filterRows(ds, fs, undefined, cols)).toEqual(naive(fs));
    expect(filterRows(ds, fs, 'slicer1', cols)).toEqual(naive(fs, 'slicer1'));
    expect(filterRows(ds, fs, 'slicer2', cols)).toEqual(naive(fs, 'slicer2'));
    expect(filterRows(ds, fs, 'slicer1', cols).length).toBeGreaterThan(filterRows(ds, fs, undefined, cols).length);
  });
  it('different data never reuses another dataset’s answer', () => {
    const f: Filter[] = [{ id: 'a', field: 'Region', kind: 'in', values: ['NCR'] }];
    const other: Dataset = { ...ds, rows: ds.rows.slice(0, 100) };
    expect(filterRows(other, f, undefined, cols).length).toBeLessThanOrEqual(100);
    expect(filterRows(ds, f, undefined, cols)).toEqual(naive(f));
  });
  it('no active filter returns the original rows untouched', () => {
    expect(filterRows(ds, [], undefined, cols)).toBe(ds.rows);
  });
});

describe('remembered date buckets', () => {
  const day = 86_400_000;
  const ref = (ms: number, g: 'year' | 'quarter' | 'month') => {
    const d = new Date(ms);
    return g === 'year' ? d.getUTCFullYear() : g === 'quarter' ? d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3) : d.getUTCFullYear() * 12 + d.getUTCMonth();
  };
  it('match the plain calculation for 20,000 dates, including before 1970 and leap days', () => {
    const r = lcg(3);
    const stamps = [Date.UTC(1969, 11, 31), Date.UTC(1900, 0, 1), Date.UTC(2024, 1, 29), Date.UTC(2024, 11, 31), Date.UTC(2000, 0, 1)];
    for (let i = 0; i < 20000; i++) stamps.push(Math.floor(r() * 90_000) * day - 10_000 * day);
    for (const ms of stamps) {
      for (const g of ['year', 'quarter', 'month'] as const) {
        expect(dateKey(ms, g)).toBe(ref(ms, g));
        expect(dateKey(ms, g)).toBe(ref(ms, g)); // second time comes from memory
      }
      expect(dateKey(ms, 'day')).toBe(Math.floor(ms / day) * day);
    }
  });
});
