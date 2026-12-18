import { describe, expect, it } from 'vitest';
import { makeEnv } from '../engine/expr';
import { filterRows, runQuery, type QuerySpec } from '../engine/query';
import { buildDataset } from '../engine/infer';
import { Summarizer, summarize, propose, sampleGroups, MAX_GROUPS, SummaryError, type ColPlan } from '../engine/summarize';
import type { Dataset, Filter, Measure, Report } from '../types';

function lcg(seed: number) {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

const HEAD = ['Region', 'Store', 'Date', 'Revenue', 'Cost', 'Note'];
function makeRows(n: number, seed = 11): string[][] {
  const r = lcg(seed);
  const regions = ['NCR', 'Cebu', 'Davao', 'Iloilo', ''];
  const out: string[][] = [];
  for (let i = 0; i < n; i++) {
    const rev = r() < 0.07 ? '' : (Math.round(r() * 100000) / 100).toString();
    const d = new Date(Date.UTC(2021, 0, 1) + Math.floor(r() * 1100) * 86_400_000).toISOString().slice(0, 10);
    out.push([regions[Math.floor(r() * regions.length)], `S${Math.floor(r() * 12)}`, r() < 0.03 ? '' : d, rev, r() < 0.1 ? '' : (Math.round(r() * 5000) / 100).toString(), r() < 0.5 ? 'a' : 'b']);
  }
  return out;
}
const toCsv = (rows: string[][]) => [HEAD.join(','), ...rows.map((r) => r.join(','))].join('\n');

const plan: ColPlan[] = [
  { name: 'Region', type: 'text', role: 'group' },
  { name: 'Store', type: 'text', role: 'group' },
  { name: 'Date', type: 'date', role: 'group', step: 'month' },
  { name: 'Revenue', type: 'number', role: 'sum' },
  { name: 'Cost', type: 'number', role: 'sum' },
  { name: 'Note', type: 'text', role: 'skip' },
];

const rows = makeRows(6000);
const raw: Dataset = buildDataset('raw', HEAD, rows);
const sm = new Summarizer(HEAD, plan, 'x.csv');
rows.forEach((r) => sm.add(r));
const rolled = sm.finish('rolled');

const ms: Measure[] = [
  { id: 'rev', name: 'Rev', expr: 'SUM([Revenue])', format: 'number' },
  { id: 'avg', name: 'Avg', expr: 'AVERAGE([Cost])', format: 'number' },
  { id: 'margin', name: 'Margin', expr: 'DIVIDE(SUM([Revenue])-SUM([Cost]), SUM([Revenue]))', format: 'number' },
  { id: 'share', name: 'Share', expr: 'DIVIDE([Rev], CALCULATE([Rev], ALL()))', format: 'number' },
  { id: 'per', name: 'Per', expr: 'DIVIDE(SUM([Revenue]), COUNTROWS())', format: 'number' },
  { id: 'big', name: 'Big', expr: 'CALCULATE(SUM([Revenue]), [Store]="S3")', format: 'number' },
  { id: 'mx', name: 'Mx', expr: 'MAX([Revenue])', format: 'number' },
  { id: 'dc', name: 'Dc', expr: 'DISTINCTCOUNT([Store])', format: 'number' },
];
const report = { measures: ms } as Report;
const rawEnv = makeEnv(raw, ms);
const rollEnv = makeEnv(rolled, ms);

function same(a: ReturnType<typeof runQuery>, b: ReturnType<typeof runQuery>) {
  expect(a.error).toBeUndefined();
  expect(b.error).toBeUndefined();
  expect(b.groups.length).toBe(a.groups.length);
  a.groups.forEach((g, i) => {
    expect(b.groups[i].keys).toEqual(g.keys);
    for (const k of Object.keys(g.vals)) {
      const x = g.vals[k] as number | null;
      const y = b.groups[i].vals[k] as number | null;
      if (x === null || y === null) expect(y).toBe(x);
      else expect(y).toBeCloseTo(x, 6);
    }
  });
}

const run = (ds: Dataset, env: ReturnType<typeof makeEnv>, spec: QuerySpec, filters: Filter[] = []) =>
  runQuery(report, env, filterRows(ds, filters, undefined, env.cols), spec);

describe('summarising keeps the totals exact', () => {
  it('turns millions of records into one row per group', () => {
    expect(rolled.rows.length).toBeLessThan(raw.rows.length);
    expect(rolled.rollup?.sourceRows).toBe(6000);
    expect(rolled.columns.filter((c) => c.hidden).map((c) => c.name)).toContain('Rows');
    const total = rolled.rows.reduce((a, r) => a + (r.Rows as number), 0);
    expect(total).toBe(6000);
  });

  const dimSets: string[][] = [[], ['Region'], ['Store'], ['Date'], ['Region', 'Store'], ['Region', 'Date'], ['Region', 'Store', 'Date']];
  const cols = ['Revenue', 'Cost'] as const;
  const fns = ['sum', 'avg', 'min', 'max', 'count'] as const;
  for (const dims of dimSets) {
    it(`column totals by [${dims.join(', ') || 'nothing'}]`, () => {
      const vals = cols.flatMap((c) => fns.map((fn) => ({ id: `${c}_${fn}`, field: c, fn })));
      const spec: QuerySpec = { dims: dims.map((f) => ({ field: f, grain: f === 'Date' ? ('month' as const) : undefined })), vals, defaultSort: 'axis' };
      same(run(raw, rawEnv, spec), run(rolled, rollEnv, spec));
    });
    it(`measures by [${dims.join(', ') || 'nothing'}]`, () => {
      const vals = ['rev', 'avg', 'margin', 'share', 'per', 'big', 'mx', 'dc'].map((m) => ({ id: m, measure: m }));
      const spec: QuerySpec = { dims: dims.map((f) => ({ field: f, grain: f === 'Date' ? ('month' as const) : undefined })), vals, defaultSort: 'axis' };
      same(run(raw, rawEnv, spec), run(rolled, rollEnv, spec));
    });
  }

  it('a coarser date step than the one chosen at import still matches', () => {
    for (const grain of ['quarter', 'year'] as const) {
      const spec: QuerySpec = { dims: [{ field: 'Date', grain }], vals: [{ id: 'a', measure: 'rev' }, { id: 'b', field: 'Cost', fn: 'avg' }], defaultSort: 'axis' };
      same(run(raw, rawEnv, spec), run(rolled, rollEnv, spec));
    }
  });

  it('filters on group-by columns give the same answer', () => {
    const filters: Filter[][] = [
      [{ id: 'f', field: 'Region', kind: 'in', values: ['NCR', 'Cebu'] } as unknown as Filter],
      [{ id: 'f', field: 'Store', kind: 'in', values: ['S1', 'S2', 'S3'] } as unknown as Filter],
    ];
    for (const f of filters) {
      const spec: QuerySpec = { dims: [{ field: 'Region' }], vals: [{ id: 'a', measure: 'rev' }, { id: 'p', measure: 'per' }, { id: 'c', measure: 'share' }], defaultSort: 'axis' };
      same(run(raw, rawEnv, spec, f), run(rolled, rollEnv, spec, f));
    }
  });
});

describe('what a summary cannot answer says so', () => {
  const q = (spec: QuerySpec, f: Filter[] = []) => run(rolled, rollEnv, spec, f);
  it('median of a total column', () => {
    expect(q({ dims: [{ field: 'Region' }], vals: [{ id: 'a', field: 'Revenue', fn: 'median' }] }).error).toMatch(/summar/i);
  });
  it('distinct count of a total column', () => {
    expect(q({ dims: [{ field: 'Region' }], vals: [{ id: 'a', field: 'Revenue', fn: 'distinct' }] }).error).toMatch(/summar/i);
  });
  it('a formula inside SUM that is not one plain column', () => {
    const m2: Measure[] = [{ id: 'x', name: 'X', expr: 'SUM([Revenue]*[Cost])', format: 'number' }];
    const out = runQuery({ measures: m2 } as Report, makeEnv(rolled, m2), rolled.rows, { dims: [{ field: 'Region' }], vals: [{ id: 'a', measure: 'x' }] });
    expect(out.error).toMatch(/summar/i);
  });
  it('a CALCULATE condition on a total column', () => {
    const m2: Measure[] = [{ id: 'x', name: 'X', expr: 'CALCULATE(SUM([Revenue]), [Cost]>10)', format: 'number' }];
    const out = runQuery({ measures: m2 } as Report, makeEnv(rolled, m2), rolled.rows, { dims: [], vals: [{ id: 'a', measure: 'x' }] });
    expect(out.error).toMatch(/summar/i);
  });
  it('a filter on a total column', () => {
    const f = [{ id: 'f', field: 'Revenue', kind: 'range', min: 5 } as unknown as Filter];
    expect(() => filterRows(rolled, f, undefined, rollEnv.cols)).toThrow(/summar/i);
  });
});

describe('summarising a file in one pass', () => {
  it('reads CSV text in chunks and gives the same dataset as feeding rows directly', async () => {
    const csv = toCsv(rows);
    const seen: number[] = [];
    const { dataset } = await summarize(csv, plan, { name: 'n', fileName: 'x.csv', chunkSize: 20_000, onProgress: (p) => seen.push(p.rows) });
    expect(seen.length).toBeGreaterThan(3);
    expect(dataset.rollup?.sourceRows).toBe(6000);
    expect(dataset.rows.length).toBe(rolled.rows.length);
    const spec: QuerySpec = { dims: [{ field: 'Region' }, { field: 'Date', grain: 'month' }], vals: [{ id: 'a', measure: 'rev' }, { id: 'c', measure: 'per' }], defaultSort: 'axis' };
    same(run(rolled, rollEnv, spec), run(dataset, makeEnv(dataset, ms), spec));
  });
  it('can be cancelled', async () => {
    const ac = new AbortController();
    const p = summarize(toCsv(rows), plan, { name: 'n', fileName: 'x.csv', chunkSize: 10_000, signal: ac.signal, onProgress: () => ac.abort() });
    await expect(p).rejects.toThrow(/cancel/i);
  });
  it('stops with advice when there are too many groups', () => {
    const s = new Summarizer(['K', 'V'], [{ name: 'K', type: 'text', role: 'group' }, { name: 'V', type: 'number', role: 'sum' }], 'x');
    let err: unknown;
    try {
      for (let i = 0; i <= MAX_GROUPS; i++) s.add([`k${i}`, '1']);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SummaryError);
    expect(String((err as Error).message)).toMatch(/fewer columns|coarser/);
  }, 30000);
  it('counts text found in a number column', () => {
    const s = new Summarizer(['K', 'V'], [{ name: 'K', type: 'text', role: 'group' }, { name: 'V', type: 'number', role: 'sum' }], 'x');
    s.add(['a', '1']);
    s.add(['a', 'oops']);
    s.add(['a', '']);
    expect(s.unparsed.get('V')).toBe(1);
    const ds = s.finish('d');
    expect(ds.rows[0].V).toBe(1);
    expect(ds.rows[0].Rows).toBe(3);
  });
});

describe('suggesting what to do with each column', () => {
  it('groups dimensions and dates, adds up money, leaves ids out', () => {
    const head = ['OrderID', 'Region', 'Date', 'Revenue'];
    const body = Array.from({ length: 500 }, (_, i) => [`ORD-${i}`, ['N', 'S'][i % 2], `2022-0${1 + (i % 9)}-15`, String(100 + i)]);
    const p = propose(head, body, 20);
    const by = Object.fromEntries(p.plan.map((c) => [c.name, c.role]));
    expect(by.Region).toBe('group');
    expect(by.Date).toBe('group');
    expect(by.Revenue).toBe('sum');
    expect(by.OrderID).toBe('skip');
  });
});

// ---------------------------------------------------------------- the auto-dashboard on summarised data

import { analyze } from '../engine/autodash';
import { queryVisual } from '../engine/visualQuery';
import { profileDataset } from '../engine/profile';

describe('the auto-dashboard on summarised data', () => {
  const head = ['OrderID', 'Order Date', 'Region', 'Category', 'Customer Type', 'Revenue', 'Cost', 'Quantity'];
  const r = lcg(3);
  const regions = ['Luzon', 'Visayas', 'Mindanao'];
  const cats = ['Home', 'Tech', 'Toys', 'Garden'];
  const body: string[][] = [];
  for (let i = 0; i < 9000; i++) {
    const rev = Math.round(r() * 20000) / 100;
    const d = new Date(Date.UTC(2022, 0, 1) + Math.floor(r() * 700) * 86_400_000).toISOString().slice(0, 10);
    body.push([`ORD-${100000 + i}`, d, regions[Math.floor(r() * 3)], cats[Math.floor(r() * 4)], r() < 0.5 ? 'New' : 'Returning', String(rev), String(Math.round(rev * 0.55 * 100) / 100), String(1 + Math.floor(r() * 9))]);
  }
  const rawDs = buildDataset('shop', head, body);
  const proposal = propose(head, body.slice(0, 2000), 60);
  const sum = new Summarizer(head, proposal.plan, 'shop.csv');
  body.forEach((x) => sum.add(x));
  const rollDs = sum.finish('shop');

  it('suggests a sensible plan', () => {
    const by = Object.fromEntries(proposal.plan.map((c) => [c.name, c.role]));
    expect(by.OrderID).toBe('skip');
    expect(by['Order Date']).toBe('group');
    expect(by.Region).toBe('group');
    expect(by.Revenue).toBe('sum');
    expect(by.Quantity).toBe('sum');
  });

  it('is profiled with the right roles and the original row count', () => {
    const p = profileDataset(rollDs);
    expect(p.rows).toBe(9000);
    expect(p.primary).toBe('Revenue');
    expect(p.cost).toBe('Cost');
    expect(p.date).toBe('Order Date');
    expect(p.cols.find((c) => c.name === 'Rows')?.role).toBe('ignore');
    expect(p.cols.find((c) => c.name === 'Revenue (count)')?.role).toBe('ignore');
  });

  it('every visual of every design works, and matches the raw data wherever both have it', () => {
    const aRaw = analyze(rawDs, { currency: '₱' });
    const aRoll = analyze(rollDs, { currency: '₱' });
    const repRaw = { measures: aRaw.measures, currency: '₱' } as Report;
    const repRoll = { measures: aRoll.measures, currency: '₱' } as Report;
    const envRaw = makeEnv(rawDs, aRaw.measures);
    const envRoll = makeEnv(rollDs, aRoll.measures);
    let compared = 0;
    for (const d of aRoll.designs) {
      for (const page of d.pages) {
        for (const v of page.visuals) {
          if (['text', 'slicer'].includes(v.type)) continue;
          const got = queryVisual(v, rollDs, repRoll, envRoll, []);
          expect(got.out.error, `${d.id}/${page.name}/${v.title}`).toBeUndefined();
          expect(got.out.groups.length, `${d.id}/${v.title}`).toBeGreaterThan(0);
          // the same visual on raw data (the plan only drops OrderID, so every visual uses columns both have)
          const want = queryVisual(v, rawDs, repRaw, envRaw, []);
          expect(want.out.error, `raw ${d.id}/${v.title}`).toBeUndefined();
          if (v.type === 'table') continue; // tables list one row per order in the raw data
          same(want.out, got.out);
          compared++;
        }
      }
    }
    expect(compared).toBeGreaterThan(10);
  });

  it('the written insights quote the original number of orders and the same totals', () => {
    const iRaw = analyze(rawDs, { currency: '₱' }).insights;
    const iRoll = analyze(rollDs, { currency: '₱' }).insights;
    // only the noun differs: the ID column was left out of the summary, so the rows are just called records
    expect(iRoll[0].replace(/ records\.$/, '')).toBe(iRaw[0].replace(/ orderids\.$/, ''));
    expect(iRoll.slice(1)).toEqual(iRaw.slice(1));
    expect(iRoll[0]).toMatch(/9,000/);
  });
});

// ---------------------------------------------------------------- Ask your data on summarised data

import { ask } from '../engine/ask/answer';
import { buildModel } from '../engine/ask/model';
import { emptyReport } from '../engine/sample';

describe('Ask your data on summarised data', () => {
  const head = ['Order ID', 'Date', 'Region', 'Category', 'Revenue', 'Cost'];
  const rr = lcg(21);
  const body: string[][] = [];
  for (let i = 0; i < 4000; i++) {
    const rev = Math.round(rr() * 90000) / 100;
    const d = new Date(Date.UTC(2023, 8, 1) + Math.floor(rr() * 330) * 86_400_000).toISOString().slice(0, 10);
    body.push([`O-${i}`, d, ['Luzon', 'Visayas', 'Mindanao'][Math.floor(rr() * 3)], ['Toys', 'Home', 'Tech'][Math.floor(rr() * 3)], String(rev), String(Math.round(rev * 60) / 100)]);
  }
  const rawD = buildDataset('shop.csv', head, body);
  const pr = propose(head, body, 50);
  const s2 = new Summarizer(head, pr.plan, 'shop.csv');
  body.forEach((x) => s2.add(x));
  const rollD = s2.finish('shop.csv');
  const mRaw = buildModel(rawD, emptyReport(), '₱');
  const mRoll = buildModel(rollD, emptyReport(), '₱');
  // sums added in a different order differ in the 12th digit, so numbers are compared to 4 decimals
  const flat = (a: Awaited<ReturnType<typeof ask>>) => JSON.stringify(a.data ?? a.blocks, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v));

  const qs = ['total revenue by region', 'top category by revenue', 'revenue by month', 'average revenue by category', 'which region has the lowest revenue', 'what values does region have'];
  for (const q of qs) {
    it(`"${q}" gives the same answer`, () => {
      const a = ask(q, mRaw);
      const b = ask(q, mRoll);
      expect(b.ok).toBe(a.ok);
      expect(flat(b)).toBe(flat(a));
    });
  }
  it('says how many records the file had', () => {
    const b = ask('tell me about this data', mRoll);
    expect(b.blocks.map((x) => (x.type === 'text' ? x.text : '')).join(' ').replace(/\*/g, '')).toMatch(/4,000 rows/);
  });
});

// ---------------------------------------------------------------- Share and Save on summarised data

import { buildShare, decodeShare, encodeShare } from '../engine/share';
import { emptyReport as blankReport } from '../engine/sample';

describe('sharing summarised data', () => {
  const aRoll = analyze(rollDs2(), { currency: '₱' });
  function rollDs2(): Dataset {
    return rolled; // the earlier fixture: Region, Store, Date, Revenue, Cost
  }
  const design = aRoll.designs[0];
  const rep: Report = { ...blankReport(), name: 'Shop', pages: design.pages, measures: aRoll.measures, currency: '₱' } as Report;
  const ids = rep.pages.map((p) => p.id);
  const opts = { label: 'Luzon', pageIds: ids, data: 'full' as const, onlyUsedColumns: true, allowCopy: false };

  const totalOf = (d: Dataset, report: Report) => {
    const env = makeEnv(d, report.measures);
    const out = runQuery(report, env, d.rows, { dims: [{ field: 'Region' }], vals: [{ id: 'a', measure: report.measures.find((m) => m.name === 'Total Revenue')!.id }], defaultSort: 'axis' });
    expect(out.error).toBeUndefined();
    return out.groups.map((g) => [g.keys[0], Math.round((g.vals.a as number) * 100) / 100]);
  };

  it('keeps the companion columns and the weight, and the summary marker, when only used columns are kept', async () => {
    const p = buildShare(rep, rolled, opts);
    expect(p.dataset.rollup?.sourceRows).toBe(6000);
    const names = p.dataset.columns.map((c) => c.name);
    expect(names).toContain('Rows');
    expect(names).toContain('Revenue (count)');
    const back = await decodeShare(await encodeShare(p));
    expect(back.dataset.rollup?.sourceRows).toBe(6000);
    expect(totalOf(back.dataset, back.report)).toEqual(totalOf(rolled, rep));
  });

  it('still answers correctly when only some regions are shared', async () => {
    const p = buildShare(rep, rolled, { ...opts, data: 'rows', rowField: 'Region', rowValues: ['NCR', 'Cebu'] });
    expect(p.dataset.rows.every((r) => r.Region === 'NCR' || r.Region === 'Cebu')).toBe(true);
    const back = await decodeShare(await encodeShare(p, 'pw'), 'pw');
    const want = totalOf(rolled, rep).filter(([k]) => k === 'NCR' || k === 'Cebu');
    expect(totalOf(back.dataset, back.report)).toEqual(want);
  });

  it('a summary-only file freezes every chart', () => {
    const p = buildShare(rep, rolled, { ...opts, data: 'summary' });
    expect(Object.keys(p.snapshot ?? {}).length).toBeGreaterThan(3);
    expect(Object.values(p.snapshot ?? {}).every((r) => !r.out.error)).toBe(true);
  });
});

describe('warning about groups that never stop growing', () => {
  const head = ['Order ID', 'Region', 'Store', 'Month', 'Revenue'];
  const rr = lcg(77);
  const body = Array.from({ length: 20000 }, (_, i) => [`ORD-${i}`, ['N', 'S', 'E', 'W'][Math.floor(rr() * 4)], `Store ${Math.floor(rr() * 25)}`, `2023-${String(1 + Math.floor(rr() * 12)).padStart(2, '0')}-01`, String(Math.floor(rr() * 900))]);
  const p = propose(head, body, 40);
  it('is quiet when the groups fill up (4 regions x 25 stores x 12 months)', () => {
    const r = sampleGroups(p, p.plan.map((c) => (c.name === 'Order ID' ? { ...c, role: 'skip' as const } : c)));
    expect(r!.newRate).toBeLessThan(0.75);
  });
  it('speaks up when an ID is in the grouping', () => {
    const r = sampleGroups(p, p.plan.map((c) => (c.name === 'Order ID' ? { ...c, role: 'group' as const } : c)));
    expect(r!.newRate).toBeGreaterThan(0.95);
  });
});
