import { describe, expect, it } from 'vitest';
import { analyze, type Analysis } from '../engine/autodash';
import { buildDataset } from '../engine/infer';
import { check, makeEnv } from '../engine/expr';
import { queryVisual } from '../engine/visualQuery';
import { buildSampleDataset } from '../engine/sample';
import { profileDataset } from '../engine/profile';
import type { Dataset, Report } from '../types';

/** Every visual of every design must run without error and show data. */
function assertDesignsWork(ds: Dataset, a: Analysis) {
  const report = { measures: a.measures, currency: '₱' } as Report;
  const env = makeEnv(ds, a.measures);
  for (const m of a.measures) {
    const r = check(m.expr, ds, a.measures, 'measure');
    expect(r.ok, `measure ${m.name}: ${r.error}`).toBe(true);
  }
  for (const d of a.designs) {
    expect(d.pages.length).toBeGreaterThan(0);
    for (const page of d.pages) {
      expect(page.visuals.length, `${d.id}/${page.name} has visuals`).toBeGreaterThan(0);
      for (const v of page.visuals) {
        expect(v.x + v.w, `${d.id}/${v.title} fits 24 cols`).toBeLessThanOrEqual(24);
        expect(v.w).toBeGreaterThanOrEqual(2);
        if (['text', 'slicer'].includes(v.type)) continue;
        const res = queryVisual(v, ds, report, env, []);
        expect(res.out.error, `${d.id}/${page.name}/${v.title || v.type}`).toBeUndefined();
        expect(res.out.groups.length, `${d.id}/${v.title || v.type} has data`).toBeGreaterThan(0);
      }
      // no two visuals overlap on the grid
      for (const a1 of page.visuals) {
        for (const b of page.visuals) {
          if (a1 === b) continue;
          const overlap = a1.x < b.x + b.w && b.x < a1.x + a1.w && a1.y < b.y + b.h && b.y < a1.y + a1.h;
          expect(overlap, `${d.id}/${page.name}: "${a1.title}" overlaps "${b.title}"`).toBe(false);
        }
      }
    }
  }
}

describe('profile: sample sales data', () => {
  const ds = buildSampleDataset();
  const p = profileDataset(ds);
  it('recognises date, headline, cost and entity', () => {
    expect(p.date).toBe('Date');
    expect(p.primary).toBe('Revenue');
    expect(p.cost).toBe('Cost');
    expect(p.entity.singular).toBe('Order');
    expect(p.entity.plural).toBe('Orders');
    expect(p.entity.repeats).toBe(false);
  });
  it('treats ids as identifiers and Unit Price as an average, not a sum', () => {
    const role = (n: string) => p.cols.find((c) => c.name === n)!;
    expect(role('Order ID').role).toBe('identifier');
    expect(role('Unit Price').kind).toBe('unitprice');
    expect(role('Units').kind).toBe('quantity');
    expect(role('Cost').kind).toBe('cost');
  });
  it('ranks small categorical columns as the best dimensions', () => {
    expect(p.dims.slice(0, 3)).toEqual(expect.arrayContaining(['Region', 'Channel', 'Category']));
    expect(p.dims).not.toContain('Order ID');
  });
});

describe('auto-analyst on the sample data', () => {
  const ds = buildSampleDataset();
  const a = analyze(ds, { currency: '₱' });
  it('writes the analyst measures', () => {
    const names = a.measures.map((m) => m.name);
    expect(names).toEqual(expect.arrayContaining(['Total Revenue', 'Total Cost', 'Profit', 'Margin %', 'Orders', 'Revenue Share %']));
    expect(a.measures.find((m) => m.name === 'Profit')!.expr).toBe('[Total Revenue] - [Total Cost]');
    expect(a.measures.find((m) => m.name === 'Margin %')!.format).toBe('percent');
    expect(names.some((n) => n.startsWith('Avg Revenue per Order'))).toBe(true);
    // unique names, no clash with columns
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(ds.columns.some((c) => c.name === n)).toBe(false);
  });
  it('offers three genuinely different designs', () => {
    expect(a.designs.map((d) => d.id)).toEqual(['executive', 'analyst', 'scorecard']);
    expect(a.designs.map((d) => d.pages.length)).toEqual([1, 3, 1]);
    expect(new Set(a.designs.map((d) => d.theme)).size).toBe(3);
    const types = (i: number) => new Set(a.designs[i].pages.flatMap((p) => p.visuals.map((v) => v.type)));
    expect(types(1).has('scatter') && types(1).has('treemap')).toBe(true);
    expect(types(2).has('area') && types(2).has('pie')).toBe(true);
  });
  it('every design runs error-free with data and a clean layout', () => assertDesignsWork(ds, a));
  it('insights are grounded in the data', () => {
    expect(a.insights.length).toBeGreaterThanOrEqual(4);
    const text = a.insights.join(' | ');
    expect(text).toMatch(/Total Revenue: ₱15M across 1,380 orders/);
    expect(text).toMatch(/2024 vs 2023: Revenue grew/);
    expect(text).toMatch(/Margin varies most by Category: highest in Fashion/);
  });
  it('year-over-year insight matches a direct calculation', () => {
    const sum = (y: number) => ds.rows.filter((r) => new Date(r.Date as number).getUTCFullYear() === y).reduce((s, r) => s + (r.Revenue as number), 0);
    const g = (sum(2024) - sum(2023)) / sum(2023);
    const m = /2024 vs 2023: Revenue grew (\d+(?:\.\d)?)%/.exec(a.insights.join(' '))!;
    expect(Number(m[1])).toBeCloseTo(g * 100, 0);
  });
});

describe('auto-analyst on other shapes of data', () => {
  it('a SaaS export: MRR, plan, customer, boolean churn, repeated ids', () => {
    const rows: unknown[][] = [];
    for (let i = 0; i < 120; i++) rows.push([`INV-${i % 90}`, `2024-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 27)).padStart(2, '0')}`, ['Acme', 'Globex', 'Initech', 'Hooli'][i % 4], ['Starter', 'Pro', 'Business'][i % 3], (i % 3 + 1) * 49, i % 7 === 0 ? 'true' : 'false']);
    const ds = buildDataset('Subscriptions', ['Invoice ID', 'Billing Date', 'Customer', 'Plan', 'MRR', 'Churned'], rows);
    const a = analyze(ds, { currency: '$' });
    expect(a.primary).toBe('MRR');
    expect(a.profile.entity.repeats).toBe(true);
    expect(a.measures.find((m) => m.name === 'Invoices')!.expr).toBe('DISTINCTCOUNT([Invoice ID])');
    expect(a.measures.some((m) => m.name === 'Customers')).toBe(true);
    assertDesignsWork(ds, a);
  });
  it('no date column: no trend charts, still a full dashboard', () => {
    const rows = Array.from({ length: 40 }, (_, i) => [['North', 'South', 'East'][i % 3], ['A', 'B', 'C', 'D'][i % 4], 100 + i * 3]);
    const ds = buildDataset('Branches', ['Region', 'Team', 'Amount'], rows);
    const a = analyze(ds, { currency: '₱' });
    expect(a.date).toBeUndefined();
    expect(a.designs.every((d) => d.pages.every((p) => p.visuals.every((v) => !(['line', 'area'].includes(v.type) && v.dims.axis?.[0].grain))))).toBe(true);
    expect(a.profile.notes.join()).toMatch(/No date column/);
    assertDesignsWork(ds, a);
  });
  it('numbers only', () => {
    const ds = buildDataset('Nums', ['x', 'y', 'z'], Array.from({ length: 30 }, (_, i) => [i * 1.5, i * i, 100 - i]));
    const a = analyze(ds, { currency: '₱' });
    assertDesignsWork(ds, a);
  });
  it('text only: counts rows', () => {
    const ds = buildDataset('Tickets', ['Status', 'Owner'], Array.from({ length: 30 }, (_, i) => [['Open', 'Closed'][i % 2], ['Ann', 'Bo', 'Cy'][i % 3]]));
    const a = analyze(ds, { currency: '₱' });
    expect(a.primary).toBeUndefined();
    expect(a.measures.some((m) => m.name === 'Records')).toBe(true);
    assertDesignsWork(ds, a);
  });
  it('a single row does not crash', () => {
    const ds = buildDataset('One', ['Item', 'Sales'], [['x', 5]]);
    expect(() => analyze(ds, { currency: '₱' })).not.toThrow();
  });
  it('percent columns are averaged and shown as percent', () => {
    const ds = buildDataset('Promo', ['Region', 'Sales', 'Discount %'], Array.from({ length: 30 }, (_, i) => [['N', 'S'][i % 2], 100 + i, `${5 + (i % 4)}%`]));
    const a = analyze(ds, { currency: '₱' });
    const m = a.measures.find((x) => x.name === 'Avg Discount %')!;
    expect(m.expr).toBe('AVERAGE([Discount %])');
    expect(m.format).toBe('percent');
  });
});

describe('workflow columns are filters, not the main breakdown', () => {
  const rows = Array.from({ length: 200 }, (_, i) => [`O-${i}`, `2024-0${1 + (i % 9)}-1${i % 9}`, ['NCR', 'Cebu', 'Davao', 'Iloilo'][i % 4], ['Delivered', 'Delivered', 'Delivered', 'Delivered', 'Returned'][i % 5], 100 + (i % 17) * 10]);
  const ds = buildDataset('Orders', ['Order ID', 'Order Date', 'Region', 'Status', 'Revenue'], rows);
  const a = analyze(ds, { currency: '₱' });
  it('ranks Region ahead of Status but still offers Status', () => {
    expect(a.dims[0]).toBe('Region');
    expect(a.dims).toContain('Status');
  });
  it('never writes a "Delivered leads Status" finding or breaks the donut down by Status', () => {
    expect(a.insights.join(' ')).not.toMatch(/leads Status/);
    const donut = a.designs[0].pages[0].visuals.find((v) => v.type === 'donut')!;
    expect(donut.dims.legend?.[0].field ?? donut.dims.axis?.[0].field ?? donut.dims.dims?.[0].field).toBe('Region');
  });
  it('KPI cards abbreviate millions so a row reads evenly', () => {
    const cards = a.designs[0].pages[0].visuals.filter((v) => v.type === 'card');
    expect(cards.length).toBeGreaterThanOrEqual(3);
    expect(cards.every((v) => v.options.compact)).toBe(true);
  });
});

describe('insights stay honest', () => {
  it('a half-finished last month is not reported as a collapse', () => {
    const rows: unknown[][] = [];
    for (let m = 1; m <= 6; m++) for (let d = 1; d <= 28; d++) rows.push([`2024-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, 100 + (d % 5), 'A']);
    rows.push(['2024-07-01', 1, 'A'], ['2024-07-02', 1, 'A']); // July has just 2 days of data
    const ds = buildDataset('Partial', ['Day', 'Sales', 'Team'], rows);
    const a = analyze(ds, { currency: '₱' });
    const txt = a.insights.join(' ');
    expect(txt).not.toMatch(/Jul 2024/);
    expect(txt).toMatch(/Jun 2024: Sales rose 0\.0% vs May 2024/); // June vs May compared, flat
  });
  it('a month that stops on the 24th is incomplete; one that reaches month-end is compared', () => {
    const mk = (lastDay: number) => {
      const rows: unknown[][] = [];
      for (let d = 1; d <= 31; d++) rows.push([`2025-01-${String(d).padStart(2, '0')}`, 100 + (d % 5), 'A']);
      for (let d = 1; d <= lastDay; d++) rows.push([`2025-02-${String(d).padStart(2, '0')}`, 100 + (d % 5), 'A']);
      for (let d = 1; d <= 31; d++) rows.push([`2024-12-${String(d).padStart(2, '0')}`, 100 + (d % 5), 'A']);
      return analyze(buildDataset('Cut', ['Day', 'Sales', 'Team'], rows), { currency: '$' }).insights.join(' ');
    };
    expect(mk(24)).not.toMatch(/Feb 2025/); // data stops on Feb 24: Feb is partial, so Jan vs Dec is the latest fair comparison
    expect(mk(24)).toMatch(/Jan 2025: Sales .* vs Dec 2024/);
    expect(mk(28)).toMatch(/Feb 2025: Sales .* vs Jan 2025/); // Feb has 28 days: complete
  });
  it('month-level data (one date per month) is never treated as partial', () => {
    const rows = Array.from({ length: 8 }, (_, i) => [`2024-${String(i + 1).padStart(2, '0')}-01`, 100 + i * 10, 'A']);
    const txt = analyze(buildDataset('Monthly', ['Month', 'Sales', 'Team'], rows), { currency: '$' }).insights.join(' ');
    expect(txt).toMatch(/Aug 2024: Sales rose 6\.[23]% vs Jul 2024/);
  });
  it('year-over-year is skipped when the latest year is incomplete', () => {
    const rows: unknown[][] = [];
    for (let m = 1; m <= 12; m++) rows.push([`2023-${String(m).padStart(2, '0')}-15`, 100, 'A']);
    for (let m = 1; m <= 4; m++) rows.push([`2024-${String(m).padStart(2, '0')}-15`, 100, 'A']);
    const ds = buildDataset('Partial', ['Day', 'Sales', 'Team'], rows);
    expect(analyze(ds, { currency: '₱' }).insights.join(' ')).not.toMatch(/2024 vs 2023/);
  });
});

describe('concentration findings', () => {
  const mk = (weights: number[]) => {
    const rows: unknown[][] = [];
    weights.forEach((w, i) => { for (let j = 0; j < 20; j++) rows.push([`k${i}-${j}`, ['N', 'S', 'E', 'W'][i], w]); });
    return analyze(buildDataset('T', ['Key', 'Region', 'Sales'], rows), { currency: '$' }).insights.join(' ');
  };
  it('says "spread evenly" instead of crowning a leader among near-equal groups', () => {
    const txt = mk([100, 101, 99, 100]);
    expect(txt).toMatch(/spread fairly evenly across 4 Regions/);
    expect(txt).not.toMatch(/leads Region/);
  });
  it('calls out a real leader', () => {
    expect(mk([400, 100, 100, 100])).toMatch(/N leads Region with 57%/);
  });
});

describe('user overrides', () => {
  const ds = buildSampleDataset();
  it('lets the user pick another headline measure, no date and fewer dimensions', () => {
    const a = analyze(ds, { currency: '₱', primary: 'Units', date: null, dims: ['Channel'] });
    expect(a.primary).toBe('Units');
    expect(a.date).toBeUndefined();
    expect(a.dims).toEqual(['Channel']);
    expect(a.measures[0].name).toBe('Total Units');
    assertDesignsWork(ds, a);
  });
  it('ignores an override that is not a measure', () => {
    expect(analyze(ds, { currency: '₱', primary: 'Region' }).primary).toBe('Revenue');
  });
});
