import { describe, expect, it } from 'vitest';
import type { Page, Visual, VisualType } from '../types';
import { newVisual } from '../engine/sample';
import { COLS, applyLayout, autoLayout, deviceForWidth, isManual, layoutFor, resetLayout, sameLayout } from '../engine/responsive';

const V = (id: string, type: VisualType, x: number, y: number, w: number, h: number): Visual => ({ ...newVisual(type), id, x, y, w, h });
const page = (visuals: Visual[]): Page => ({ id: 'p', name: 'P', visuals, filters: [] });

// a typical dashboard: four KPI cards, two charts side by side, a wide line, a table
const sample = () =>
  page([
    V('k1', 'card', 0, 0, 6, 4),
    V('k2', 'card', 6, 0, 6, 4),
    V('k3', 'card', 12, 0, 6, 4),
    V('k4', 'card', 18, 0, 6, 4),
    V('c1', 'column', 0, 4, 12, 9),
    V('c2', 'pie', 12, 4, 12, 9),
    V('l1', 'line', 0, 13, 24, 9),
    V('t1', 'table', 0, 22, 24, 10),
  ]);

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('deviceForWidth', () => {
  it('switches at 640 and 1024 px', () => {
    expect(deviceForWidth(390)).toBe('mobile');
    expect(deviceForWidth(639)).toBe('mobile');
    expect(deviceForWidth(640)).toBe('tablet');
    expect(deviceForWidth(1023)).toBe('tablet');
    expect(deviceForWidth(1024)).toBe('desktop');
  });
});

describe('autoLayout', () => {
  it('leaves the desktop layout exactly as drawn', () => {
    const p = sample();
    expect(autoLayout(p.visuals, 'desktop').map((r) => [r.id, r.x, r.y, r.w, r.h])).toEqual(p.visuals.map((v) => [v.id, v.x, v.y, v.w, v.h]));
  });

  it.each(['tablet', 'mobile'] as const)('%s: every visual placed once, inside the columns, nothing overlapping', (device) => {
    const out = autoLayout(sample().visuals, device);
    expect(out.map((r) => r.id).sort()).toEqual(sample().visuals.map((v) => v.id).sort());
    for (const r of out) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(COLS[device]);
      expect(r.w).toBeGreaterThan(0);
    }
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) expect(overlaps(out[i], out[j])).toBe(false);
  });

  it('tablet: KPI cards sit two to a row, charts two to a row, wide visuals take the full row', () => {
    const out = new Map(autoLayout(sample().visuals, 'tablet').map((r) => [r.id, r]));
    expect(out.get('k1')).toMatchObject({ x: 0, w: 6 });
    expect(out.get('k2')).toMatchObject({ x: 6, w: 6 });
    expect(out.get('k3')!.y).toBe(out.get('k1')!.y + out.get('k1')!.h);
    expect(out.get('k3')).toMatchObject({ x: 0, w: 6 });
    expect(out.get('c1')).toMatchObject({ x: 0, w: 6 });
    expect(out.get('c2')).toMatchObject({ x: 6, w: 6 });
    expect(out.get('l1')).toMatchObject({ x: 0, w: 12 });
    expect(out.get('t1')).toMatchObject({ x: 0, w: 12 });
  });

  it('phone: KPI cards two to a row, everything else one per row, in reading order', () => {
    const out = autoLayout(sample().visuals, 'mobile');
    const by = new Map(out.map((r) => [r.id, r]));
    expect(by.get('k1')).toMatchObject({ x: 0, w: 2 });
    expect(by.get('k2')).toMatchObject({ x: 2, w: 2 });
    expect(by.get('c1')).toMatchObject({ x: 0, w: 4 });
    const order = [...out].sort((a, b) => a.y - b.y || a.x - b.x).map((r) => r.id);
    expect(order).toEqual(['k1', 'k2', 'k3', 'k4', 'c1', 'c2', 'l1', 't1']);
  });

  it('an odd last card in a row stretches to fill it instead of leaving a hole', () => {
    const out = autoLayout([V('a', 'card', 0, 0, 6, 4), V('b', 'card', 6, 0, 6, 4), V('c', 'card', 12, 0, 6, 4)], 'tablet');
    expect(out.find((r) => r.id === 'c')).toMatchObject({ x: 0, w: 12 });
  });

  it('keeps charts tall enough to read on a phone', () => {
    const out = autoLayout([V('s', 'column', 0, 0, 12, 3)], 'mobile');
    expect(out[0].h).toBeGreaterThanOrEqual(9);
  });

  it('a row of choice tiles stays short, a checkbox list gets room', () => {
    const tiles = { ...V('t', 'slicer', 0, 0, 8, 3), options: { tiles: true } };
    const list = V('l', 'slicer', 8, 0, 5, 9);
    expect(autoLayout([tiles], 'mobile')[0].h).toBe(4);
    expect(autoLayout([list], 'mobile')[0].h).toBe(9);
  });

  it('copes with an empty page', () => {
    expect(autoLayout([], 'mobile')).toEqual([]);
  });
});

describe('hand-made layouts', () => {
  it('dragging on a phone preview saves a phone layout and leaves desktop untouched', () => {
    const p = sample();
    const auto = layoutFor(p, 'mobile');
    const moved = auto.map((r) => (r.id === 'k1' ? { ...r, y: r.y + 20 } : r));
    expect(sameLayout(p, 'mobile', moved)).toBe(false);
    const q = applyLayout(p, 'mobile', moved);
    expect(isManual(q, 'mobile')).toBe(true);
    expect(isManual(q, 'tablet')).toBe(false);
    expect(layoutFor(q, 'mobile').find((r) => r.id === 'k1')!.y).toBe(auto.find((r) => r.id === 'k1')!.y + 20);
    expect(layoutFor(q, 'desktop')).toEqual(layoutFor(p, 'desktop'));
    expect(layoutFor(q, 'tablet')).toEqual(layoutFor(p, 'tablet'));
  });

  it('looking at an automatic layout is not a change', () => {
    const p = sample();
    expect(sameLayout(p, 'tablet', layoutFor(p, 'tablet'))).toBe(true);
  });

  it('a visual added after arranging by hand lands underneath, and a removed one is simply gone', () => {
    const p = applyLayout(sample(), 'mobile', layoutFor(sample(), 'mobile'));
    const extra = V('new', 'bar', 0, 0, 10, 9);
    const grown = { ...p, visuals: [...p.visuals, extra] };
    const out = layoutFor(grown, 'mobile');
    const bottom = Math.max(...out.filter((r) => r.id !== 'new').map((r) => r.y + r.h));
    expect(out.find((r) => r.id === 'new')!.y).toBeGreaterThanOrEqual(bottom);
    const shrunk = { ...p, visuals: p.visuals.filter((v) => v.id !== 'k1') };
    expect(layoutFor(shrunk, 'mobile').some((r) => r.id === 'k1')).toBe(false);
  });

  it('reset goes back to automatic and clears the stored rectangles', () => {
    const p = sample();
    const q = applyLayout(p, 'tablet', layoutFor(p, 'tablet').map((r) => ({ ...r, y: r.y + 3 })));
    const r = resetLayout(q, 'tablet');
    expect(isManual(r, 'tablet')).toBe(false);
    expect(r.manual).toBeUndefined();
    expect(r.visuals.every((v) => v.alt === undefined)).toBe(true);
    expect(layoutFor(r, 'tablet')).toEqual(layoutFor(p, 'tablet'));
  });

  it('desktop edits still move the visuals themselves', () => {
    const p = sample();
    const q = applyLayout(p, 'desktop', [{ id: 'k1', x: 3, y: 2, w: 8, h: 5 }]);
    expect(q.visuals.find((v) => v.id === 'k1')).toMatchObject({ x: 3, y: 2, w: 8, h: 5 });
    expect(q.manual).toBeUndefined();
  });

  it('survives a JSON round trip (saved reports, share files, version history)', () => {
    const p = applyLayout(sample(), 'mobile', layoutFor(sample(), 'mobile').map((r) => ({ ...r, h: r.h + 1 })));
    const back = JSON.parse(JSON.stringify(p)) as Page;
    expect(layoutFor(back, 'mobile')).toEqual(layoutFor(p, 'mobile'));
    expect(isManual(back, 'mobile')).toBe(true);
  });

  it('old reports without any of these fields still lay out', () => {
    const old = JSON.parse(JSON.stringify(sample())) as Page;
    expect(old.manual).toBeUndefined();
    expect(layoutFor(old, 'tablet').length).toBe(old.visuals.length);
  });
});

describe('sharing and history carry the phone / tablet layouts', () => {
  it('a hand-made phone layout reaches the person opening a share file (plain and password-locked)', async () => {
    const { buildSampleDataset, buildSampleReport } = await import('../engine/sample');
    const { buildShare, encodeShare, decodeShare } = await import('../engine/share');
    const ds = buildSampleDataset();
    const rep = buildSampleReport();
    const first = rep.pages[0];
    const arranged = applyLayout(first, 'mobile', layoutFor(first, 'mobile').map((r, i) => ({ ...r, y: r.y + (i === 0 ? 7 : 0) })));
    const report = { ...rep, pages: [arranged, ...rep.pages.slice(1)] };
    const payload = buildShare(report, ds, { label: 'T', pageIds: [first.id], data: 'full', onlyUsedColumns: true, allowCopy: false });
    for (const pw of [undefined, 'secret']) {
      const back = await decodeShare(await encodeShare(payload, pw), pw);
      const page = back.report.pages[0];
      expect(isManual(page, 'mobile')).toBe(true);
      expect(layoutFor(page, 'mobile')).toEqual(layoutFor(arranged, 'mobile'));
      expect(layoutFor(page, 'desktop')).toEqual(layoutFor(first, 'desktop'));
    }
  });

  it('a duplicated page keeps its phone layout (visuals get new ids)', () => {
    const p = applyLayout(sample(), 'mobile', layoutFor(sample(), 'mobile').map((r) => ({ ...r, h: r.h + 2 })));
    const copy: Page = { ...p, id: 'q', visuals: p.visuals.map((v) => ({ ...v, id: 'n_' + v.id })) };
    expect(isManual(copy, 'mobile')).toBe(true);
    expect(layoutFor(copy, 'mobile').map((r) => r.h)).toEqual(layoutFor(p, 'mobile').map((r) => r.h));
  });
});
