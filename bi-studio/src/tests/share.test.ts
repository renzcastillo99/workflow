import { describe, expect, it } from 'vitest';
import { buildSampleDataset, buildSampleReport } from '../engine/sample';
import { makeEnv } from '../engine/expr';
import { ambientFilters } from '../engine/context';
import { queryVisual } from '../engine/visualQuery';
import {
  SNAPSHOT_MAX_GROUPS,
  ShareError,
  ShareLockedError,
  buildShare,
  decodeShare,
  encodeShare,
  isLockedShare,
  isShareText,
  needsOf,
  planShare,
  shareFileName,
  type ShareOptions,
} from '../engine/share';
import type { Dataset, Report } from '../types';

const ds = buildSampleDataset();
const report = buildSampleReport();
const allPages = report.pages.map((p) => p.id);
const base: ShareOptions = { label: 'Test', pageIds: allPages, data: 'full', onlyUsedColumns: true, allowCopy: false };

describe('what a share needs', () => {
  it('keeps only the columns and measures the chosen pages use', () => {
    const first = report.pages[0];
    const n = needsOf(report, ds, [first]);
    expect(n.columns.size).toBeGreaterThan(0);
    expect(n.columns.size).toBeLessThanOrEqual(ds.columns.length);
    // every field a visual on the page mentions is kept
    for (const v of first.visuals) for (const l of Object.values(v.dims)) for (const d of l) expect(n.columns.has(d.field)).toBe(true);
  });
  it('follows measure formulas to the columns and measures they use', () => {
    const r: Report = {
      ...report,
      measures: [
        { id: 'm1', name: 'Profit', expr: 'SUM([Revenue]) - SUM([Cost])', format: 'currency' },
        { id: 'm2', name: 'Margin', expr: '[Profit] / SUM([Revenue])', format: 'percent' },
      ],
      pages: [{ id: 'p', name: 'P', filters: [], visuals: [{ ...report.pages[0].visuals[0], dims: {}, vals: { values: [{ id: 'a', measure: 'm2' }] }, filters: [] }] }],
    };
    const n = needsOf(r, ds, r.pages);
    expect([...n.measures].sort()).toEqual(['m1', 'm2']);
    expect(n.columns.has('Cost')).toBe(true);
    expect(n.columns.has('Revenue')).toBe(true);
    expect(n.columns.has('City')).toBe(false);
  });
});

describe('full data share', () => {
  it('keeps every row, drops unused columns, and keeps only the chosen pages', () => {
    const p = buildShare(report, ds, { ...base, pageIds: [allPages[0]] });
    expect(p.report.pages).toHaveLength(1);
    expect(p.dataset.rows).toHaveLength(ds.rows.length);
    expect(p.dataset.columns.length).toBeLessThan(ds.columns.length);
    for (const r of p.dataset.rows.slice(0, 50)) expect(Object.keys(r).sort()).toEqual(p.dataset.columns.map((c) => c.name).sort());
    expect(p.snapshot).toBeUndefined();
  });
  it('keeps all columns when asked, sharing the original rows', () => {
    const p = buildShare(report, ds, { ...base, onlyUsedColumns: false });
    expect(p.dataset.columns).toHaveLength(ds.columns.length);
    expect(p.dataset.rows).toBe(ds.rows);
  });
  it('does not touch the report it came from', () => {
    const before = JSON.stringify(report);
    buildShare(report, ds, { ...base, pageIds: [allPages[0]] });
    expect(JSON.stringify(report)).toBe(before);
  });
  it('refuses an empty page list', () => {
    expect(() => buildShare(report, ds, { ...base, pageIds: [] })).toThrow(ShareError);
  });
});

describe('only some rows', () => {
  const rowsOpt: ShareOptions = { ...base, data: 'rows', rowField: 'Region', rowValues: ['Luzon'] };
  it('keeps just the rows that match, and says so', () => {
    const p = buildShare(report, ds, rowsOpt);
    const expected = ds.rows.filter((r) => r.Region === 'Luzon').length;
    expect(p.dataset.rows).toHaveLength(expected);
    expect(p.dataset.rows.every((r) => !('Region' in r) || r.Region === 'Luzon')).toBe(true);
    expect(p.notes[0]).toMatch(/Region is Luzon/);
  });
  it('a value that is not chosen never appears anywhere in the file text', () => {
    const p = buildShare(report, ds, { ...rowsOpt, onlyUsedColumns: false });
    const text = JSON.stringify(p.dataset);
    expect(text).not.toContain('Visayas');
    expect(text).not.toContain('Mindanao');
    expect(text).not.toContain('Davao');
  });
  it('supports several values', () => {
    const p = buildShare(report, ds, { ...rowsOpt, rowValues: ['Luzon', 'Visayas'], onlyUsedColumns: false });
    expect(p.dataset.rows).toHaveLength(ds.rows.filter((r) => r.Region !== 'Mindanao').length);
  });
  it('explains what is missing instead of making an empty file', () => {
    expect(() => buildShare(report, ds, { ...rowsOpt, rowValues: [] })).toThrow(/at least one value/);
    expect(() => buildShare(report, ds, { ...rowsOpt, rowField: undefined })).toThrow(/column/);
    expect(() => buildShare(report, ds, { ...rowsOpt, rowValues: ['Atlantis'] })).toThrow(/No rows match/);
  });
});

describe('summary only', () => {
  const sum = () => buildShare(report, ds, { ...base, data: 'summary' });
  it('contains no rows and no columns', () => {
    const p = sum();
    expect(p.dataset.rows).toHaveLength(0);
    expect(p.dataset.columns).toHaveLength(0);
    expect(p.allowCopy).toBe(false);
  });
  it('freezes every chart to the result seen on screen', () => {
    const p = sum();
    const env = makeEnv(ds, report.measures);
    let checked = 0;
    for (const pg of report.pages) {
      const ambient = ambientFilters(report, pg, env.cols, null);
      for (const v of pg.visuals) {
        if (v.type === 'slicer' || v.type === 'text') continue;
        const want = queryVisual(v, ds, report, env, ambient);
        const got = p.snapshot![v.id];
        expect(got, `${v.type} ${v.title}`).toBeDefined();
        expect(JSON.parse(JSON.stringify(got.out.groups))).toEqual(JSON.parse(JSON.stringify(want.out.groups.slice(0, SNAPSHOT_MAX_GROUPS))));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(3);
  });
  it('drops slicers (they cannot work without rows)', () => {
    const p = sum();
    expect(p.report.pages.every((pg) => pg.visuals.every((v) => v.type !== 'slicer'))).toBe(true);
  });
  it('keeps no raw value that is not visible in a chart (a column no chart uses never appears)', () => {
    const d2: Dataset = {
      ...ds,
      columns: [...ds.columns, { name: 'Customer', type: 'text' }],
      rows: ds.rows.map((r, i) => ({ ...r, Customer: `Customer-${i}-secret` })),
    };
    const text = JSON.stringify(buildShare(report, d2, { ...base, data: 'summary' }));
    expect(text).not.toContain('secret');
    expect(text).not.toContain('SO-00001'); // an Order ID
  });
  it('cuts very long tables and says which', () => {
    const big: Dataset = { name: 'B', columns: [{ name: 'K', type: 'number' }, { name: 'V', type: 'number' }], rows: Array.from({ length: 3000 }, (_, i) => ({ K: i, V: 1 })) };
    const r: Report = {
      ...report,
      measures: [],
      filters: [],
      pages: [{ id: 'p', name: 'P', filters: [], visuals: [{ ...report.pages[0].visuals[0], id: 'vt', type: 'table', title: 'Everything', dims: { dims: [{ field: 'K' }] }, vals: { values: [{ id: 'a', field: 'V', fn: 'sum' }] }, filters: [] }] }],
    };
    const p = buildShare(r, big, { ...base, pageIds: ['p'], data: 'summary' });
    expect(p.snapshot!.vt.out.groups).toHaveLength(SNAPSHOT_MAX_GROUPS);
    expect(p.truncated).toEqual(['Everything']);
  });
  it('reports the slicer choices that were baked in', () => {
    const r = structuredClone(report);
    const slicer = r.pages.flatMap((p) => p.visuals).find((v) => v.type === 'slicer');
    if (!slicer) return; // sample has none: covered by the browser test
    slicer.options.selected = ['Luzon'];
    const p = buildShare(r, ds, { ...base, data: 'summary' });
    expect(p.notes.join('\n')).toMatch(/Luzon/);
  });
});

describe('plan', () => {
  it('counts what would be sent', () => {
    const pl = planShare(report, ds, { ...base, data: 'rows', rowField: 'Region', rowValues: ['Mindanao'] });
    expect(pl.rows.length).toBe(ds.rows.filter((r) => r.Region === 'Mindanao').length);
    expect(pl.totalRows).toBe(ds.rows.length);
    expect(pl.columns.length).toBeLessThanOrEqual(pl.totalColumns);
  });
});

describe('the file', () => {
  const payload = () => buildShare(report, ds, { ...base, label: 'Finance team', pageIds: [allPages[0]] });
  it('round-trips without a password, and is recognisable at a glance', async () => {
    const text = await encodeShare(payload());
    expect(isShareText(text)).toBe(true);
    expect(isLockedShare(text)).toBe(false);
    const back = await decodeShare(text);
    expect(back.label).toBe('Finance team');
    expect(back.dataset.rows).toHaveLength(ds.rows.length);
    expect(back.report.pages).toHaveLength(1);
  });
  it('a big file is compressed, and still opens', async () => {
    const big: Dataset = { name: 'Big', columns: [{ name: 'K', type: 'text' }, { name: 'V', type: 'number' }], rows: Array.from({ length: 60000 }, (_, i) => ({ K: `key-${i % 50}`, V: i })) };
    const r: Report = { ...report, measures: [], filters: [], pages: [{ id: 'p', name: 'P', filters: [], visuals: [{ ...report.pages[0].visuals[0], id: 'v1', type: 'card', dims: {}, vals: { values: [{ id: 'a', field: 'V', fn: 'sum' }] }, filters: [] }] }] };
    const p = buildShare(r, big, { ...base, pageIds: ['p'], onlyUsedColumns: false });
    const plain = JSON.stringify(p).length;
    const text = await encodeShare(p);
    expect(isShareText(text)).toBe(true);
    expect(isLockedShare(text)).toBe(false);
    expect(text.length).toBeLessThan(plain / 3);
    const back = await decodeShare(text);
    expect(back.dataset.rows).toHaveLength(60000);
    expect(back.dataset.rows[59999]).toEqual({ K: 'key-49', V: 59999 });
  });
  it('a damaged compressed file is explained', async () => {
    await expect(decodeShare('{"app":"bi-studio","kind":"share","version":1,"locked":false,"gz":true,"data":"AAAA"}')).rejects.toThrow(/damaged/);
  });
  it('round-trips with a password', async () => {
    const text = await encodeShare(payload(), 'correct horse');
    expect(isShareText(text)).toBe(true);
    expect(isLockedShare(text)).toBe(true);
    const back = await decodeShare(text, 'correct horse');
    expect(back.label).toBe('Finance team');
    expect(back.dataset.rows).toHaveLength(ds.rows.length);
  }, 20000);
  it('a locked file shows nothing: no name, label, column or value in clear text', async () => {
    const text = await encodeShare(payload(), 'pw');
    for (const s of ['Finance team', 'Region', 'Luzon', 'Revenue', report.name, 'SO-00']) expect(text).not.toContain(s);
  }, 20000);
  it('needs the password and refuses a wrong one', async () => {
    const text = await encodeShare(payload(), 'right');
    await expect(decodeShare(text)).rejects.toBeInstanceOf(ShareLockedError);
    await expect(decodeShare(text, 'wrong')).rejects.toThrow(/not right/);
  }, 20000);
  it('notices a file that was changed', async () => {
    const text = await encodeShare(payload(), 'pw');
    const j = JSON.parse(text);
    const i = Math.floor(j.data.length / 2);
    j.data = j.data.slice(0, i) + (j.data[i] === 'A' ? 'B' : 'A') + j.data.slice(i + 1);
    await expect(decodeShare(JSON.stringify(j), 'pw')).rejects.toBeInstanceOf(ShareLockedError);
  }, 20000);
  it('two files with the same password are scrambled differently', async () => {
    const a = JSON.parse(await encodeShare(payload(), 'pw'));
    const b = JSON.parse(await encodeShare(payload(), 'pw'));
    expect(a.data).not.toBe(b.data);
    expect(a.salt).not.toBe(b.salt);
  }, 20000);
  it('rejects things that are not share files', async () => {
    expect(isShareText('{"app":"bi-studio","report":{}}')).toBe(false);
    await expect(decodeShare('not json')).rejects.toThrow(/not a BI Studio share/);
    await expect(decodeShare('{"app":"other"}')).rejects.toThrow(/not a BI Studio share/);
    await expect(decodeShare('{"app":"bi-studio","kind":"share","version":1,"locked":false,"payload":{"app":"bi-studio"}}')).rejects.toThrow(/damaged/);
    await expect(decodeShare('{"app":"bi-studio","kind":"share","version":2}')).rejects.toThrow(/newer/);
  });
  it('a summary file survives the trip', async () => {
    const p = buildShare(report, ds, { ...base, data: 'summary' });
    const back = await decodeShare(await encodeShare(p, 'pw'), 'pw');
    expect(back.mode).toBe('summary');
    expect(Object.keys(back.snapshot!).length).toBe(Object.keys(p.snapshot!).length);
    expect(back.dataset.rows).toHaveLength(0);
  }, 20000);
  it('file names are tidy', () => {
    expect(shareFileName('Sales 2024', 'Finance / Q4')).toBe('Sales_2024_Finance_Q4.bishare.json');
    expect(shareFileName('', '')).toBe('report.bishare.json');
  });
});
