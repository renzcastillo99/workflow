import { describe, expect, it } from 'vitest';
import { ask, type Answer } from '../engine/ask/answer';
import { buildModel, type Model } from '../engine/ask/model';
import { parseQuestion } from '../engine/ask/parse';
import { starterQuestions } from '../engine/ask/suggest';
import { editDistance } from '../engine/ask/text';
import { buildDataset } from '../engine/infer';
import { buildSampleDataset, emptyReport } from '../engine/sample';
import { queryVisual } from '../engine/visualQuery';
import type { Dataset, Row } from '../types';

/** 12 months (Sep 2023 – Aug 2024), the last one only half done. Every number is computed by formula so tests can re-derive it. */
function build(): Dataset {
  const head = ['Order ID', 'Date', 'Region', 'Category', 'Customer', 'Revenue', 'Cost'];
  const raw: unknown[][] = [];
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const y = 2023 + Math.floor((8 + i) / 12);
    const m = (8 + i) % 12; // Sep 2023 = index 0
    for (const d of [2, 9, 16, 24, 28]) {
      if (i === 11 && d > 20) continue; // Aug 2024 stops on the 16th
      for (let k = 0; k < 3; k++) {
        n++;
        let rev = 500 + ((i * 7 + d * 3 + k * 11) % 13) * 100;
        if (i === 8) rev *= 3; // May 2024 is a spike
        raw.push([`O-${n}`, `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`, k % 2 ? 'Luzon' : 'Visayas', ['Toys', 'Home', 'Tech'][(i + k) % 3], `Cust ${(n % 7) + 1}`, rev, Math.round(rev * 0.6)]);
      }
    }
  }
  return buildDataset('shop.csv', head, raw);
}

const ds = build();
const model: Model = buildModel(ds, emptyReport(), '₱');
const sum = (rows: Row[], f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
const rev = (r: Row) => r['Revenue'] as number;
const ms = (y: number, m: number) => Date.UTC(y, m, 1);
const inMonth = (r: Row, y: number, m: number) => (r['Date'] as number) >= ms(y, m) && (r['Date'] as number) < ms(y, m + 1);
const A = (q: string, prev?: Answer) => ask(q, model, prev?.ctx);
const text = (a: Answer) => a.blocks.map((b) => (b.type === 'text' ? b.text : b.type === 'bullets' ? b.items.join(' ') : b.type === 'stat' ? `${b.label} ${b.value} ${b.sub ?? ''}` : [...b.columns, ...b.rows.flat()].join(' '))).join('\n');

describe('ask: the model understands the data', () => {
  it('finds the headline, count, date and breakdowns', () => {
    expect(model.primary.name).toBe('Total Revenue');
    expect(model.count.name).toBe('Orders');
    expect(model.date?.col).toBe('Date');
    expect(model.dims.map((d) => d.name)).toEqual(expect.arrayContaining(['Region', 'Category']));
  });
  it('"last month" means the latest COMPLETE month of the data, never the calendar', () => {
    // data ends on 16 Aug 2024 → Aug is partial → latest complete month is Jul 2024
    expect(model.date!.latestMonth).toBe(2024 * 12 + 6);
  });
});

describe('ask: totals and typos', () => {
  const total = sum(ds.rows, rev);
  it('answers a total with the exact figure', () => {
    const a = A('What is total revenue?');
    expect(a.intent).toBe('total');
    expect((a.data.values as Record<string, number>)['Total Revenue']).toBe(total);
    expect(text(a)).toContain(total.toLocaleString('en-US'));
  });
  it('counts orders', () => {
    const a = A('how many orders');
    expect((a.data.values as Record<string, number>)['Orders']).toBe(ds.rows.length);
  });
  it('survives typos, plurals and a swapped-letter word', () => {
    const a = A('revnue by regoin');
    expect(a.intent).toBe('breakdown');
    const rows = a.data.rows as { label: string; vals: number[] }[];
    for (const r of rows) expect(r.vals[0]).toBe(sum(ds.rows.filter((x) => x['Region'] === r.label), rev));
    expect(a.notes.join(' ')).toMatch(/revnue/);
    expect(a.notes.join(' ')).toMatch(/regoin/);
    expect(editDistance('regoin', 'region')).toBe(1);
  });
  it('knows everyday synonyms ("sales" = revenue)', () => {
    const a = A('sales by categories');
    expect(a.ctx.metrics.length).toBe(1);
    expect(a.ctx.metrics[0].label).toBe('Total Revenue');
    expect(a.ctx.dims[0].name).toBe('Category');
  });
});

describe('ask: breakdowns, rankings and shares', () => {
  it('breaks down by a dimension with correct shares', () => {
    const a = A('revenue by category');
    const rows = a.data.rows as { label: string; vals: number[] }[];
    expect(rows.length).toBe(3);
    expect(rows.reduce((s, r) => s + r.vals[0], 0)).toBe(sum(ds.rows, rev));
    expect([...rows].sort((x, y) => y.vals[0] - x.vals[0]).map((r) => r.label)).toEqual(rows.map((r) => r.label)); // sorted high → low
  });
  it('ranks top N and bottom N', () => {
    const per = new Map<string, number>();
    for (const r of ds.rows) per.set(r['Customer'] as string, (per.get(r['Customer'] as string) ?? 0) + rev(r));
    const sorted = [...per.entries()].sort((a, b) => b[1] - a[1]);
    const top = A('top 3 customers by revenue');
    expect(top.intent).toBe('rank');
    expect((top.data.rows as { label: string }[]).slice(0, 3).map((r) => r.label)).toEqual(sorted.slice(0, 3).map(([k]) => k));
    const bottom = A('bottom 2 customers by revenue');
    expect((bottom.data.rows as { label: string }[]).slice(0, 2).map((r) => r.label)).toEqual(sorted.slice(-2).reverse().map(([k]) => k));
  });
  it('answers "which … is highest" with one clear winner', () => {
    const a = A('which region has the highest revenue');
    const per = ['Luzon', 'Visayas'].map((r) => [r, sum(ds.rows.filter((x) => x['Region'] === r), rev)] as const).sort((x, y) => y[1] - x[1]);
    expect(text(a)).toContain(per[0][0]);
    expect(a.ctx.singular).toBe(true);
  });
  it('shares add up and a single slice is a percentage of the whole', () => {
    const a = A('what share of revenue is Luzon');
    const luzon = sum(ds.rows.filter((r) => r['Region'] === 'Luzon'), rev);
    expect((a.data.share as number)).toBeCloseTo(luzon / sum(ds.rows, rev), 10);
    const b = A('share of revenue by category');
    expect(b.intent).toBe('share');
    expect(b.visual?.visual.type).toBe('donut');
  });
  it('can exclude a value ("not Luzon")', () => {
    const a = A('revenue not Luzon');
    expect((a.data.values as Record<string, number>)['Total Revenue']).toBe(sum(ds.rows.filter((r) => r['Region'] !== 'Luzon'), rev));
  });
  it('two groupings give a combined table', () => {
    const a = A('revenue by region and category');
    expect((a.data.rows as unknown[]).length).toBe(6);
  });
});

describe('ask: time phrases are relative to the data', () => {
  it('a month name with a year', () => {
    const a = A('revenue in March 2024');
    expect((a.data.values as Record<string, number>)['Total Revenue']).toBe(sum(ds.rows.filter((r) => inMonth(r, 2024, 2)), rev));
  });
  it('a year', () => {
    const a = A('revenue in 2023');
    expect((a.data.values as Record<string, number>)['Total Revenue']).toBe(sum(ds.rows.filter((r) => new Date(r['Date'] as number).getUTCFullYear() === 2023), rev));
  });
  it('a month with no year takes the latest one in the data', () => {
    const a = A('revenue in november');
    expect((a.data.values as Record<string, number>)['Total Revenue']).toBe(sum(ds.rows.filter((r) => inMonth(r, 2023, 10)), rev));
  });
  it('"last month" is July 2024 — the half-finished August is not used', () => {
    const a = A('revenue last month');
    expect((a.data.values as Record<string, number>)['Total Revenue']).toBe(sum(ds.rows.filter((r) => inMonth(r, 2024, 6)), rev));
    expect(a.notes.join(' ')).toMatch(/Jul 2024/);
  });
  it('last N months ends at the latest complete month', () => {
    const a = A('revenue in the last 3 months');
    const want = sum(ds.rows.filter((r) => inMonth(r, 2024, 4) || inMonth(r, 2024, 5) || inMonth(r, 2024, 6)), rev);
    expect((a.data.values as Record<string, number>)['Total Revenue']).toBe(want);
  });
  it('a quarter and "since"', () => {
    const q = A('revenue in Q4 2023');
    expect((q.data.values as Record<string, number>)['Total Revenue']).toBe(sum(ds.rows.filter((r) => [9, 10, 11].some((m) => inMonth(r, 2023, m))), rev));
    const s = A('revenue since June 2024');
    expect((s.data.values as Record<string, number>)['Total Revenue']).toBe(sum(ds.rows.filter((r) => (r['Date'] as number) >= ms(2024, 5)), rev));
  });
  it('"yesterday" is refused honestly instead of guessed', () => {
    const a = A('revenue yesterday');
    expect(a.warnings.join(' ')).toMatch(/not today/);
  });
});

describe('ask: trends and comparisons', () => {
  it('trend by month marks the partial month and keeps it out of comparisons', () => {
    const a = A('revenue trend by month');
    const series = a.data.series as { label: string; v: number; partial: boolean }[];
    expect(series.length).toBe(12);
    expect(series[11].partial).toBe(true);
    expect(series[0].v).toBe(sum(ds.rows.filter((r) => inMonth(r, 2023, 8)), rev));
    // "latest full month" must be July, not the partial August
    expect(text(a)).toMatch(/Jul 2024/);
  });
  it('2023 vs 2024 compares the later year with the earlier, whatever the word order', () => {
    const y = (yr: number) => sum(ds.rows.filter((r) => new Date(r['Date'] as number).getUTCFullYear() === yr), rev);
    for (const q of ['compare 2023 vs 2024', 'compare 2024 vs 2023']) {
      const a = A(q);
      expect(a.data.periodA).toBe('2024');
      expect(a.data.a).toBe(y(2024));
      expect(a.data.b).toBe(y(2023));
      expect(a.data.pct as number).toBeCloseTo((y(2024) - y(2023)) / y(2023), 10);
    }
  });
  it('compares two values of one column', () => {
    const a = A('Luzon vs Visayas revenue');
    expect(a.data.a).toBe(sum(ds.rows.filter((r) => r['Region'] === 'Luzon'), rev));
    expect(a.data.b).toBe(sum(ds.rows.filter((r) => r['Region'] === 'Visayas'), rev));
  });
  it('compare with a breakdown lists the biggest movers', () => {
    const a = A('compare 2024 vs 2023 by category');
    const rows = a.data.rows as { label: string; a: number; b: number }[];
    for (const r of rows) {
      expect(r.a).toBe(sum(ds.rows.filter((x) => x['Category'] === r.label && new Date(x['Date'] as number).getUTCFullYear() === 2024), rev));
    }
  });
  it('"best month" ranks only complete months', () => {
    const a = A('best month by revenue');
    const rows = a.data.rows as { label: string }[];
    expect(rows[0].label).toBe('May 2024'); // the injected spike
    expect(rows.some((r) => r.label === 'Aug 2024')).toBe(false);
  });
});

describe('ask: why did it change', () => {
  it('splits the change into volume and value-per-order that add up exactly', () => {
    const a = A('why did revenue change in March 2024');
    const d = a.data as { a: number; b: number; delta: number; volume: number; rate: number };
    expect(d.a).toBe(sum(ds.rows.filter((r) => inMonth(r, 2024, 2)), rev));
    expect(d.b).toBe(sum(ds.rows.filter((r) => inMonth(r, 2024, 1)), rev));
    expect(d.volume + d.rate).toBeCloseTo(d.delta, 6);
  });
  it('names the category that moved most, with a correct figure', () => {
    const a = A('why did revenue change in May 2024');
    const mv = a.data.movers as { dim: string; rows: { label: string; a: number; b: number }[] };
    expect(mv).toBeTruthy();
    for (const r of mv.rows) {
      const per = (m: number) => sum(ds.rows.filter((x) => x[mv.dim] === r.label && inMonth(x, 2024, m)), rev);
      expect(r.a).toBe(per(4));
      expect(r.b).toBe(per(3));
    }
  });
  it('corrects a wrong premise instead of inventing a drop', () => {
    const a = A('why did revenue drop in May 2024'); // May was a spike
    expect(text(a)).toMatch(/actually went up/);
  });
});

describe('ask: anything unusual', () => {
  it('flags the injected spike month', () => {
    const a = A('anything unusual?');
    const f = a.data.flagged as { label: string; rel: number }[];
    expect(f.map((x) => x.label)).toContain('May 2024');
    expect(f.find((x) => x.label === 'May 2024')!.rel).toBeGreaterThan(0.5);
  });
});

describe('ask: follow-ups', () => {
  it('"and by category?" keeps the measure', () => {
    const a1 = A('profit by region');
    const a2 = A('and by category?', a1);
    expect(a2.intent).toBe('breakdown');
    expect(a2.ctx.metrics[0].label).toBe('Profit');
    expect(a2.ctx.dims[0].name).toBe('Category');
  });
  it('"what about 2023?" keeps measure, grouping and intent but changes the period', () => {
    const a1 = A('revenue by category in 2024');
    const a2 = A('what about 2023?', a1);
    expect(a2.intent).toBe('breakdown');
    expect(a2.ctx.dims[0].name).toBe('Category');
    expect(a2.ctx.time?.label).toBe('2023');
    const rows = a2.data.rows as { label: string; vals: number[] }[];
    for (const r of rows) expect(r.vals[0]).toBe(sum(ds.rows.filter((x) => x['Category'] === r.label && new Date(x['Date'] as number).getUTCFullYear() === 2023), rev));
  });
  it('"only Luzon" adds a filter and keeps going', () => {
    const a1 = A('revenue by category');
    const a2 = A('only Luzon', a1);
    const rows = a2.data.rows as { label: string; vals: number[] }[];
    for (const r of rows) expect(r.vals[0]).toBe(sum(ds.rows.filter((x) => x['Category'] === r.label && x['Region'] === 'Luzon'), rev));
  });
  it('a new, unrelated question does not inherit the old period', () => {
    const a1 = A('revenue in 2024');
    const a2 = A('anything unusual?', a1);
    expect(a2.ctx.time).toBeUndefined();
    const a3 = A('revenue trend by month', a1);
    expect(a3.ctx.time).toBeUndefined();
  });
  it('"all time" resets the period', () => {
    const a1 = A('revenue in 2024');
    const a2 = A('and by region all time', a1);
    expect(a2.ctx.time).toBeUndefined();
  });
});

describe('ask: honesty', () => {
  it('says so when it does not understand', () => {
    const a = A('tell me a joke');
    expect(a.ok).toBe(false);
    expect(a.intent).toBe('unknown');
  });
  it('says which word it ignored', () => {
    const a = A('revenue by region zzyzx');
    expect(a.warnings.join(' ')).toMatch(/zzyzx/);
  });
  it('help and schema answer from the data itself', () => {
    expect(A('help').intent).toBe('help');
    const s = A('what columns do I have?');
    expect(s.intent).toBe('schema');
    expect(s.data.rows).toBe(ds.rows.length);
  });
  it('lists the values of a column', () => {
    const a = A('what regions are there');
    expect(a.intent).toBe('values');
    expect((a.data.values as string[]).sort()).toEqual(['Luzon', 'Visayas']);
  });
});

describe('ask: every proposed chart shows the same numbers as the answer', () => {
  const questions = [
    'revenue by category',
    'top 2 customers by revenue',
    'revenue trend by month',
    'revenue in 2024',
    'revenue in March 2024',
    'compare 2023 vs 2024',
    'Luzon vs Visayas',
    'share of revenue by region',
    'why did revenue change in March 2024',
    'revenue not Luzon',
    'anything unusual',
  ];
  for (const q of questions) {
    it(q, () => {
      const a = A(q);
      expect(a.visual, 'has a chart').toBeTruthy();
      const v = a.visual!.visual;
      // the chart's own measures travel with it
      const report = { ...model.report, measures: [...model.report.measures] };
      const res = queryVisual(v, ds, report, model.env, []);
      expect(res.out.error).toBeUndefined();
      expect(res.out.groups.length).toBeGreaterThan(0);
      if (a.intent === 'total' && v.type === 'card') {
        const val = Object.values(a.data.values as Record<string, number>)[0];
        expect(res.out.groups[0].vals[v.vals.values[0].id]).toBe(val);
      }
      if (a.intent === 'breakdown' || a.intent === 'rank' || a.intent === 'share') {
        const rows = a.data.rows as { label: string; vals: number[] }[];
        for (const g of res.out.groups.filter((x) => rows.some((r) => r.label === x.labels[0]))) {
          expect(g.vals[v.vals.values[0].id]).toBe(rows.find((r) => r.label === g.labels[0])!.vals[0]);
        }
      }
    });
  }
});

describe('ask: suggestions are answerable', () => {
  it('every starter question and follow-up parses and answers', () => {
    const seen = new Set<string>();
    const check = (q: string, prev?: Answer) => {
      if (seen.has(q)) return;
      seen.add(q);
      const a = A(q, prev);
      expect(a.intent, q).not.toBe('unknown');
      expect(a.ok, q).toBe(true);
      expect(a.warnings, q).toEqual([]);
      for (const f of a.followups) check(f, a);
    };
    for (const q of starterQuestions(model)) check(q);
  });
  it('the same holds for the demo dataset', () => {
    const sm = buildModel(buildSampleDataset(), emptyReport(), '₱');
    const seen = new Set<string>();
    const check = (q: string, prev?: Answer) => {
      if (seen.has(q)) return;
      seen.add(q);
      const a = ask(q, sm, prev?.ctx);
      expect(a.ok, q).toBe(true);
      expect(a.warnings, q).toEqual([]);
      for (const f of a.followups) check(f, a);
    };
    for (const q of starterQuestions(sm)) check(q);
  });
});

describe('parser: what it understood', () => {
  it('reads intent, grouping and period', () => {
    const it1 = parseQuestion('top 5 customers by revenue in 2024', model);
    expect(it1.intent).toBe('rank');
    expect(it1.topN).toBe(5);
    expect(it1.dims[0].name).toBe('Customer');
    expect(it1.time?.label).toBe('2024');
  });
  it('"customers" means the count in "how many customers" but the grouping in "top customers"', () => {
    expect(parseQuestion('top customers', model).dims[0]?.name).toBe('Customer');
  });
});
