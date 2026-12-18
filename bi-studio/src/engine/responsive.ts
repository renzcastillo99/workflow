import type { Page, Rect, Visual, VisualType } from '../types';

export type { Rect };

/**
 * Responsive dashboards.
 *
 * The layout you draw is the desktop one (24 columns). Narrower screens get their own arrangement:
 *   tablet 12 columns, below 1024 px; phone 4 columns, below 640 px.
 * Until someone rearranges a page for a device, that device's layout is worked out from the desktop one
 * ("auto"): visuals keep their reading order and are flowed into rows, so nothing is ever tiny or cut off.
 * Once someone drags or resizes in a device preview, that page keeps its own hand-made layout for that device
 * (`page.manual`, with each visual's rectangle in `visual.alt`) until it is reset to auto.
 */
export type Device = 'desktop' | 'tablet' | 'mobile';
export interface Placed extends Rect {
  id: string;
}

export const TABLET_MAX = 1024; // narrower than this: tablet layout
export const MOBILE_MAX = 640; // narrower than this: phone layout
export const COLS: Record<Device, number> = { desktop: 24, tablet: 12, mobile: 4 };
export const DEVICE_NAME: Record<Device, string> = { desktop: 'Desktop', tablet: 'Tablet', mobile: 'Phone' };

export function deviceForWidth(width: number): Device {
  return width < MOBILE_MAX ? 'mobile' : width < TABLET_MAX ? 'tablet' : 'desktop';
}

/** Rows a visual needs to stay readable once it is narrower. */
const MIN_ROWS: Record<Device, Partial<Record<VisualType, number>>> = {
  desktop: {},
  tablet: { column: 8, bar: 8, line: 8, area: 8, pie: 8, donut: 8, scatter: 9, treemap: 9, table: 9, slicer: 6, card: 4, text: 3 },
  mobile: { column: 9, bar: 9, line: 9, area: 9, pie: 9, donut: 9, scatter: 10, treemap: 10, table: 10, slicer: 6, card: 4, text: 3 },
};

/** Rows a visual needs on a narrower device: a row of choice tiles is short, a checkbox list is not. */
function minRows(v: Visual, device: Device): number {
  if (v.type === 'slicer' && v.options.tiles) return 4;
  return MIN_ROWS[device][v.type] ?? 0;
}

/** Reading order: top to bottom, then left to right. */
function inOrder(visuals: Visual[]): Visual[] {
  return [...visuals].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** How many columns a visual takes on a device (before empty room in its row is shared out). */
function span(v: Visual, device: Device): number {
  const cols = COLS[device];
  if (device === 'tablet') {
    if (v.type === 'table' || v.type === 'text' || v.w / 24 > 0.5) return cols;
    return cols / 2;
  }
  return v.type === 'card' ? cols / 2 : cols;
}

/** Flow the visuals into rows for a narrower device. */
export function autoLayout(visuals: Visual[], device: Device): Placed[] {
  if (device === 'desktop') return visuals.map((v) => ({ id: v.id, x: v.x, y: v.y, w: v.w, h: v.h }));
  const cols = COLS[device];
  const out: Placed[] = [];
  let row: { v: Visual; w: number }[] = [];
  let used = 0;
  let y = 0;
  const flush = () => {
    if (!row.length) return;
    // share leftover room out to the last visual so a row never ends with a hole
    row[row.length - 1].w += cols - used;
    const h = Math.max(...row.map(({ v }) => Math.max(v.h, minRows(v, device))));
    let x = 0;
    for (const { v, w } of row) {
      out.push({ id: v.id, x, y, w, h });
      x += w;
    }
    y += h;
    row = [];
    used = 0;
  };
  for (const v of inOrder(visuals)) {
    const w = span(v, device);
    if (used + w > cols) flush();
    row.push({ v, w });
    used += w;
  }
  flush();
  return out;
}

const pick = (r: Rect): Rect => ({ x: r.x, y: r.y, w: r.w, h: r.h });

/** The rectangles to draw a page with on a device. */
export function layoutFor(page: Page, device: Device): Placed[] {
  if (device === 'desktop') return autoLayout(page.visuals, 'desktop');
  if (!page.manual?.[device]) return autoLayout(page.visuals, device);
  const have = page.visuals.filter((v) => v.alt?.[device]);
  const placed: Placed[] = have.map((v) => ({ id: v.id, ...pick(v.alt![device] as Rect) }));
  const missing = page.visuals.filter((v) => !v.alt?.[device]);
  if (!missing.length) return placed;
  // visuals added after the page was arranged by hand go underneath it, in the auto arrangement
  const base = placed.reduce((m, p) => Math.max(m, p.y + p.h), 0);
  return [...placed, ...autoLayout(missing, device).map((p) => ({ ...p, y: p.y + base }))];
}

/** Does this page hold a hand-made layout for the device? */
export function isManual(page: Page, device: Device): boolean {
  return device !== 'desktop' && !!page.manual?.[device];
}

/** Save positions dragged or resized while previewing a device. Desktop moves the visuals themselves. */
export function applyLayout(page: Page, device: Device, items: readonly Placed[]): Page {
  const byId = new Map(items.map((i) => [i.id, i]));
  if (device === 'desktop') {
    return { ...page, visuals: page.visuals.map((v) => (byId.has(v.id) ? { ...v, ...pick(byId.get(v.id)!) } : v)) };
  }
  return {
    ...page,
    manual: { ...page.manual, [device]: true },
    visuals: page.visuals.map((v) => {
      const i = byId.get(v.id);
      return i ? { ...v, alt: { ...v.alt, [device]: pick(i) } } : v;
    }),
  };
}

/** Whether `items` is already what the page shows for the device. */
export function sameLayout(page: Page, device: Device, items: readonly Placed[]): boolean {
  const cur = new Map(layoutFor(page, device).map((p) => [p.id, p]));
  return items.every((i) => {
    const c = cur.get(i.id);
    return !c || (c.x === i.x && c.y === i.y && c.w === i.w && c.h === i.h);
  });
}

/** Go back to the automatic arrangement for a device. */
export function resetLayout(page: Page, device: Device): Page {
  if (device === 'desktop') return page;
  const manual = { ...page.manual };
  delete manual[device];
  return {
    ...page,
    manual: Object.keys(manual).length ? manual : undefined,
    visuals: page.visuals.map((v) => {
      if (!v.alt?.[device]) return v;
      const alt = { ...v.alt };
      delete alt[device];
      return { ...v, alt: Object.keys(alt).length ? alt : undefined };
    }),
  };
}
