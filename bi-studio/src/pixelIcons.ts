/** Dot-matrix sun and moon, and the "pixel dust" that carries one into the other. Pure maths, drawn by AppearanceToggle. */

export const GRID = 12;
export type Cell = [number, number];

const CENTRE = GRID / 2;

function cells(on: (dx: number, dy: number) => boolean): Cell[] {
  const out: Cell[] = [];
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) if (on(x + 0.5 - CENTRE, y + 0.5 - CENTRE)) out.push([x, y]);
  return out;
}

/** A crescent: a disc with a bite taken out of its upper right. */
export function moonCells(): Cell[] {
  return cells((dx, dy) => Math.hypot(dx, dy) <= 4.65 && Math.hypot(dx - 2.8, dy + 2.2) > 4.0);
}

/** A disc with eight rays. */
export function sunCells(): Cell[] {
  return cells((dx, dy) => {
    const r = Math.hypot(dx, dy);
    if (r <= 2.3) return true;
    if (r < 3.5 || r > 5.6) return false;
    const a = (Math.atan2(dy, dx) * 180) / Math.PI;
    const off = Math.abs(((a % 45) + 45) % 45);
    return Math.min(off, 45 - off) < (r < 4.4 ? 9 : 13);
  });
}

export type Particle = {
  /** where it starts, where it scatters to, where it ends (in cell units) */
  sx: number; sy: number; mx: number; my: number; tx: number; ty: number;
  /** 0..0.25: how long it waits before it lets go */
  delay: number;
  /** a pixel the old icon had no cell for fades in, one the new icon has no cell for fades out */
  fadeIn: boolean;
  fadeOut: boolean;
};

/** Small seeded random numbers, so the same toggle always looks the same and tests are repeatable. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(xs: T[], rnd: () => number): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Pair every pixel of the old icon with a pixel of the new one, and give each a scatter point in between. */
export function planParticles(from: Cell[], to: Cell[], rnd: () => number = seeded(7)): Particle[] {
  const f = shuffled(from, rnd);
  const t = shuffled(to, rnd);
  const n = Math.max(f.length, t.length);
  const out: Particle[] = [];
  for (let i = 0; i < n; i++) {
    const ang = rnd() * Math.PI * 2;
    const rad = 2.2 + rnd() * 4.2;
    const mx = CENTRE + Math.cos(ang) * rad;
    const my = CENTRE + Math.sin(ang) * rad;
    const s = f[i] ?? null;
    const e = t[i] ?? null;
    out.push({
      sx: s ? s[0] + 0.5 : mx, sy: s ? s[1] + 0.5 : my,
      mx, my,
      tx: e ? e[0] + 0.5 : mx, ty: e ? e[1] + 0.5 : my,
      delay: rnd() * 0.25,
      fadeIn: !s,
      fadeOut: !e,
    });
  }
  return out;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeOut = (u: number) => 1 - (1 - u) * (1 - u);
const easeInOut = (u: number) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);

/** Where a particle is, and how visible, at overall progress t (0 = old icon, 1 = new icon). */
export function particleAt(p: Particle, t: number): { x: number; y: number; alpha: number } {
  const u = clamp01((t - p.delay) / 0.75);
  let x: number, y: number;
  if (u < 0.5) {
    const k = easeOut(u / 0.5);
    x = p.sx + (p.mx - p.sx) * k;
    y = p.sy + (p.my - p.sy) * k;
  } else {
    const k = easeInOut((u - 0.5) / 0.5);
    x = p.mx + (p.tx - p.mx) * k;
    y = p.my + (p.ty - p.my) * k;
  }
  let alpha = 1;
  if (p.fadeIn) alpha = clamp01((u - 0.35) / 0.35);
  if (p.fadeOut) alpha = 1 - clamp01((u - 0.2) / 0.35);
  return { x, y, alpha };
}
