import { describe, expect, it } from 'vitest';
import { GRID, moonCells, particleAt, planParticles, seeded, sunCells } from '../pixelIcons';

const key = (c: [number, number]) => `${c[0]},${c[1]}`;

describe('pixel icons', () => {
  it('the sun and the moon are different, non-empty, and stay inside the grid', () => {
    const moon = moonCells();
    const sun = sunCells();
    expect(moon.length).toBeGreaterThan(20);
    expect(sun.length).toBeGreaterThan(20);
    expect(new Set(moon.map(key))).not.toEqual(new Set(sun.map(key)));
    for (const [x, y] of [...moon, ...sun]) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(GRID);
      expect(y).toBeLessThan(GRID);
    }
  });

  it('the same seed gives the same plan', () => {
    expect(planParticles(moonCells(), sunCells(), seeded(3))).toEqual(planParticles(moonCells(), sunCells(), seeded(3)));
  });

  it('starts exactly on the old icon and ends exactly on the new one', () => {
    const from = moonCells();
    const to = sunCells();
    const plan = planParticles(from, to, seeded(11));
    const at0 = plan.map((p) => particleAt(p, 0)).filter((q) => q.alpha > 0.5);
    const at1 = plan.map((p) => particleAt(p, 1)).filter((q) => q.alpha > 0.5);
    expect(new Set(at0.map((q) => `${Math.floor(q.x)},${Math.floor(q.y)}`))).toEqual(new Set(from.map(key)));
    expect(new Set(at1.map((q) => `${Math.floor(q.x)},${Math.floor(q.y)}`))).toEqual(new Set(to.map(key)));
  });

  it('really scatters in the middle: the pixels spread out further than either icon', () => {
    const plan = planParticles(moonCells(), sunCells(), seeded(5));
    const spread = (t: number) => {
      const pts = plan.map((p) => particleAt(p, t)).filter((q) => q.alpha > 0.05);
      const mx = pts.reduce((a, q) => a + q.x, 0) / pts.length;
      const my = pts.reduce((a, q) => a + q.y, 0) / pts.length;
      return pts.reduce((a, q) => a + Math.hypot(q.x - mx, q.y - my), 0) / pts.length;
    };
    expect(spread(0.45)).toBeGreaterThan(spread(0) + 0.6);
    expect(spread(0.45)).toBeGreaterThan(spread(1) + 0.6);
  });
});
