import { describe, expect, it } from 'vitest';
import { buildDataset, coerce, inferType, parseDate, parseNumber } from '../engine/infer';
import { check, computeColumn, evaluate, makeEnv, parse } from '../engine/expr';
import { filterRows, runQuery } from '../engine/query';
import { buildSampleDataset, buildSampleReport } from '../engine/sample';
import { formatValue } from '../engine/format';
import type { Dataset, Measure, Report } from '../types';

const ds: Dataset = {
  name: 't',
  columns: [
    { name: 'Region', type: 'text' },
    { name: 'Product', type: 'text' },
    { name: 'Date', type: 'date' },
    { name: 'Units', type: 'number' },
    { name: 'Revenue', type: 'number' },
    { name: 'Cost', type: 'number' },
  ],
  rows: [
    { Region: 'A', Product: 'x', Date: Date.UTC(2023, 0, 15), Units: 1, Revenue: 100, Cost: 60 },
    { Region: 'A', Product: 'y', Date: Date.UTC(2023, 1, 3), Units: 2, Revenue: 300, Cost: 200 },
    { Region: 'B', Product: 'x', Date: Date.UTC(2024, 0, 9), Units: 3, Revenue: 600, Cost: 300 },
    { Region: 'B', Product: 'y', Date: Date.UTC(2024, 4, 9), Units: 4, Revenue: null, Cost: 50 },
  ],
};
const measures: Measure[] = [
  { id: 'rev', name: 'Rev', expr: 'SUM([Revenue])', format: 'currency' },
  { id: 'prof', name: 'Profit', expr: '[Rev] - SUM([Cost])', format: 'currency' },
];
const report = { measures } as Report;
const env = makeEnv(ds, measures);

function val(src: string, rows = ds.rows, allRows = ds.rows) {
  return evaluate(parse(src), { ...env, rows, allRows, depth: 0 });
}

describe('inference', () => {
  it('parses numbers with currency, commas, percent and brackets', () => {
    expect(parseNumber('₱1,234.50')).toBe(1234.5);
    expect(parseNumber('12%')).toBeCloseTo(0.12);
    expect(parseNumber('(500)')).toBe(-500);
    expect(parseNumber('abc')).toBeNull();
    expect(parseNumber('2024-01-02')).toBeNull();
  });
  it('parses dates in common formats and disambiguates day-first', () => {
    expect(parseDate('2024-03-05')).toBe(Date.UTC(2024, 2, 5));
    expect(parseDate('13/02/2024')).toBe(Date.UTC(2024, 1, 13));
    expect(parseDate('02/13/2024')).toBe(Date.UTC(2024, 1, 13));
    expect(parseDate('5 Mar 2024')).toBe(Date.UTC(2024, 2, 5));
    expect(parseDate('Mar 5, 2024')).toBe(Date.UTC(2024, 2, 5));
    expect(parseDate('2024-02-31')).toBeNull();
  });
  it('infers column types', () => {
    expect(inferType(['1', '2', '3.5', ''])).toBe('number');
    expect(inferType(['2024-01-01', '2024-02-01'])).toBe('date');
    expect(inferType(['true', 'false'])).toBe('boolean');
    expect(inferType(['a', '1', 'b'])).toBe('text');
    expect(inferType([new Date(), new Date()])).toBe('date');
    expect(inferType(['', null])).toBe('text');
  });
  it('treats numeric ids with leading text as text and keeps blanks null', () => {
    const d = buildDataset('x', ['id', 'amt', 'when'], [
      ['SO-1', '₱100', '2024-01-01'],
      ['SO-2', '', '2024-01-02'],
    ]);
    expect(d.columns.map((c) => c.type)).toEqual(['text', 'number', 'date']);
    expect(d.rows[1].amt).toBeNull();
  });
  it('dedupes headers', () => {
    const d = buildDataset('x', ['a', 'a', ''], [[1, 2, 3]]);
    expect(d.columns.map((c) => c.name)).toEqual(['a', 'a (2)', 'Column3']);
  });
  it('coerces when changing a column type', () => {
    expect(coerce('42', 'number')).toBe(42);
    expect(coerce('nope', 'number')).toBeNull();
    expect(coerce(5, 'text')).toBe('5');
  });
});

describe('formulas', () => {
  it('aggregates over the group', () => {
    expect(val('SUM([Units])')).toBe(10);
    expect(val('AVERAGE([Revenue])')).toBeCloseTo(333.333, 2); // blank ignored
    expect(val('COUNT([Revenue])')).toBe(3);
    expect(val('COUNTROWS()')).toBe(4);
    expect(val('DISTINCTCOUNT([Region])')).toBe(2);
    expect(val('MEDIAN([Units])')).toBe(2.5);
    expect(val('MAX([Cost])')).toBe(300);
  });
  it('supports row expressions inside aggregates (SUMX style)', () => {
    expect(val('SUM([Units] * 10)')).toBe(100);
    expect(val('SUM([Revenue] - [Cost])')).toBe(40 + 100 + 300 + -50);
  });
  it('resolves measures by name', () => {
    expect(val('[Profit]')).toBe(1000 - 610);
  });
  it('DIVIDE handles zero and blank safely', () => {
    expect(val('DIVIDE(1, 0)')).toBeNull();
    expect(val('DIVIDE(1, 0, -1)')).toBe(-1);
    expect(val('DIVIDE(10, 4)')).toBe(2.5);
  });
  it('IF, comparison, text and precedence', () => {
    expect(val('IF(SUM([Units]) > 5, "big", "small")')).toBe('big');
    expect(val('2 + 3 * 4 ^ 2')).toBe(50);
    expect(val('-2 ^ 2')).toBe(4); // unary binds tighter, same as Excel
    expect(val('"a" & "b"')).toBe('ab');
    expect(val('ROUND(2.567, 2)')).toBe(2.57);
    expect(val('MAX(3, 9)')).toBe(9);
  });
  it('CALCULATE narrows by condition; ALL() clears the group', () => {
    const groupA = ds.rows.filter((r) => r.Region === 'A');
    expect(val('CALCULATE(SUM([Revenue]), [Product] = "x")', groupA)).toBe(100);
    expect(val('SUM([Revenue])', groupA)).toBe(400);
    expect(val('CALCULATE(SUM([Revenue]), ALL())', groupA)).toBe(1000);
    expect(val('DIVIDE(SUM([Revenue]), CALCULATE(SUM([Revenue]), ALL()))', groupA)).toBeCloseTo(0.4);
  });
  it('reports an unknown column inside an aggregate', () => {
    expect(check('SUM([Nope])', ds, measures, 'measure').error).toMatch(/Unknown column or measure \[Nope\]/);
  });
  it('flags unknown names, bare columns, bad syntax, self reference', () => {
    expect(check('[Nope] + 1', ds, measures, 'measure').error).toMatch(/Unknown column or measure \[Nope\]/);
    expect(check('[Revenue] + 1', ds, measures, 'measure').error).toMatch(/is a column/);
    expect(check('SUM(', ds, measures, 'measure').error).toBeTruthy();
    expect(check('FOO(1)', ds, measures, 'measure').error).toMatch(/Unknown function FOO/);
    expect(check('"abc', ds, measures, 'measure').error).toMatch(/Unterminated/);
    const loop: Measure[] = [{ id: 'a', name: 'A', expr: '[A] + 1', format: 'auto' }];
    expect(check('[A]', ds, loop, 'measure').error).toMatch(/itself/);
  });
  it('calculated columns evaluate per row', () => {
    const rows = computeColumn(ds, measures, { name: 'Profit', type: 'number', calc: '[Revenue] - [Cost]' });
    expect(rows.map((r) => r.Profit)).toEqual([40, 100, 300, -50]);
    const yrs = computeColumn(ds, measures, { name: 'Y', type: 'number', calc: 'YEAR([Date])' });
    expect(yrs.map((r) => r.Y)).toEqual([2023, 2023, 2024, 2024]);
  });
});

describe('query', () => {
  const val1 = { id: 'v1', field: 'Revenue', fn: 'sum' as const };
  it('groups, aggregates and sorts by value desc by default for categories', () => {
    const out = runQuery(report, env, ds.rows, { dims: [{ field: 'Product' }], vals: [val1], defaultSort: 'value' });
    expect(out.groups.map((g) => [g.labels[0], g.vals.v1])).toEqual([
      ['x', 700],
      ['y', 300],
    ]);
  });
  it('buckets dates by grain and sorts chronologically', () => {
    const out = runQuery(report, env, ds.rows, { dims: [{ field: 'Date', grain: 'year' }], vals: [val1] });
    expect(out.groups.map((g) => g.labels[0])).toEqual(['2023', '2024']);
    const m = runQuery(report, env, ds.rows, { dims: [{ field: 'Date', grain: 'month' }], vals: [val1] });
    expect(m.groups.map((g) => g.labels[0])).toEqual(['Jan 2023', 'Feb 2023', 'Jan 2024', 'May 2024']);
  });
  it('keeps categories together with a legend and applies top N to categories', () => {
    const out = runQuery(report, env, ds.rows, {
      dims: [{ field: 'Product' }, { field: 'Region' }],
      vals: [val1],
      sortBy: 'value',
      topN: 1,
    });
    expect(out.groups.map((g) => g.labels.join('/'))).toEqual(['x/A', 'x/B']);
  });
  it('evaluates measures per group and surfaces measure errors', () => {
    const out = runQuery(report, env, ds.rows, { dims: [{ field: 'Region' }], vals: [{ id: 'p', measure: 'prof' }] });
    expect(out.groups.map((g) => g.vals.p)).toEqual([400 - 260, 600 - 350]);
    const bad = runQuery({ measures: [{ id: 'b', name: 'B', expr: 'SUM(', format: 'auto' }] } as Report, env, ds.rows, {
      dims: [],
      vals: [{ id: 'z', measure: 'b' }],
    });
    expect(bad.error).toBeTruthy();
  });
  it('a card with no dims yields one group', () => {
    const out = runQuery(report, env, ds.rows, { dims: [], vals: [val1] });
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0].vals.v1).toBe(1000);
  });
});

describe('filters', () => {
  it('list filters on text, on date grain, and ranges', () => {
    expect(filterRows(ds, [{ id: 'f', field: 'Region', kind: 'in', values: ['B'] }])).toHaveLength(2);
    expect(filterRows(ds, [{ id: 'f', field: 'Date', grain: 'year', kind: 'in', values: [2024] }])).toHaveLength(2);
    expect(filterRows(ds, [{ id: 'f', field: 'Units', kind: 'range', min: 2, max: 3 }])).toHaveLength(2);
    expect(filterRows(ds, [{ id: 'f', field: 'Units', kind: 'range', min: 2, max: null }])).toHaveLength(3);
  });
  it('a slicer is not filtered by its own selection', () => {
    const f = { id: 'f', field: 'Region', kind: 'in' as const, values: ['B'], sourceId: 's1' };
    expect(filterRows(ds, [f], 's1')).toHaveLength(4);
    expect(filterRows(ds, [f], 's2')).toHaveLength(2);
  });
  it('ignores empty filters', () => {
    expect(filterRows(ds, [{ id: 'f', field: 'Region', kind: 'in', values: [] }])).toHaveLength(4);
  });
});

describe('format', () => {
  it('formats currency, percent and compact', () => {
    expect(formatValue(1234567, 'currency', '₱')).toBe('₱1,234,567');
    expect(formatValue(1234567, 'currency', '₱', true)).toBe('₱1.2M');
    expect(formatValue(0.1234, 'percent', '₱')).toBe('12.3%');
    expect(formatValue(null, 'auto', '₱')).toBe('');
    expect(formatValue(-50, 'currency', '₱')).toBe('-₱50');
  });
});

describe('sample report', () => {
  const sample = buildSampleDataset();
  const rep = buildSampleReport();
  const senv = makeEnv(sample, rep.measures);
  it('has a realistic dataset', () => {
    expect(sample.rows.length).toBeGreaterThan(1200);
    expect(sample.rows.every((r) => (r.Cost as number) < (r.Revenue as number))).toBe(true);
  });
  it('every sample measure and visual query evaluates without error', () => {
    for (const page of rep.pages) {
      for (const v of page.visuals) {
        const vals = Object.values(v.vals).flat();
        const dims = Object.values(v.dims).flat();
        if (!vals.length) continue;
        const out = runQuery(rep, senv, sample.rows, { dims, vals });
        expect(out.error, `${page.name} / ${v.title}`).toBeUndefined();
        expect(out.groups.length).toBeGreaterThan(0);
      }
    }
  });
  it('share of total sums to 100% across categories', () => {
    const share = rep.measures.find((m) => m.id === 'm_share')!;
    const out = runQuery(rep, senv, sample.rows, {
      dims: [{ field: 'Category' }],
      vals: [{ id: 's', measure: share.id }],
    });
    const total = out.groups.reduce((a, g) => a + (g.vals.s as number), 0);
    expect(total).toBeCloseTo(1, 6);
  });
});
