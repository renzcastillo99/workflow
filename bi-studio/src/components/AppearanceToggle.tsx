import { useEffect, useRef, useState } from 'react';
import { oppositeOf, useAppearance, type Resolved } from '../appearance';
import { GRID, moonCells, planParticles, particleAt, sunCells, type Cell } from '../pixelIcons';

const ICON_PX = 20; // the drawing area on the knob
const DURATION = 760; // ms for the pixel dust to carry one icon into the other
const MOON_INK = '#f1efff';
const SUN_INK = '#2a2831';

const cellsFor = (r: Resolved): Cell[] => (r === 'dark' ? moonCells() : sunCells());
const inkFor = (r: Resolved) => (r === 'dark' ? MOON_INK : SUN_INK);

function reducedMotion() {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function drawStatic(ctx: CanvasRenderingContext2D, r: Resolved) {
  const cell = ICON_PX / GRID;
  ctx.clearRect(0, 0, ICON_PX, ICON_PX);
  ctx.fillStyle = inkFor(r);
  for (const [x, y] of cellsFor(r)) ctx.fillRect(x * cell + cell * 0.09, y * cell + cell * 0.09, cell * 0.82, cell * 0.82);
}

/**
 * The theme switch: a pill with a sliding knob. The icon on the knob is made of pixels; when you flip the switch the old
 * icon crumbles into pixel dust that swirls and settles into the new one, while the glow changes colour (amber for
 * light, lavender for dark) and the whole page cross-fades where the browser supports it.
 */
export function AppearanceToggle({ className = '' }: { className?: string }) {
  const resolved = useAppearance((s) => s.resolved);
  const set = useAppearance((s) => s.set);
  // the switch answers the click at once; the page-wide change (which may wait for a cross-fade) follows
  const [visual, setVisual] = useState<Resolved>(resolved);
  useEffect(() => setVisual(resolved), [resolved]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef<Resolved | null>(null); // what the canvas currently shows
  const frame = useRef(0);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    el.width = ICON_PX * dpr;
    el.height = ICON_PX * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cancelAnimationFrame(frame.current);

    const from = shown.current;
    if (from === null || from === visual || reducedMotion()) {
      drawStatic(ctx, visual);
      shown.current = visual;
      return;
    }

    const parts = planParticles(cellsFor(from), cellsFor(visual));
    const [r0, g0, b0] = hexToRgb(inkFor(from));
    const [r1, g1, b1] = hexToRgb(inkFor(visual));
    const cell = ICON_PX / GRID;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION);
      ctx.clearRect(0, 0, ICON_PX, ICON_PX);
      const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
      const rgb = `${mix(r0, r1)},${mix(g0, g1)},${mix(b0, b1)}`;
      for (const p of parts) {
        const { x, y, alpha } = particleAt(p, t);
        if (alpha <= 0.01) continue;
        ctx.fillStyle = `rgba(${rgb},${alpha})`;
        const s = cell * 0.82;
        ctx.fillRect(x * cell - s / 2, y * cell - s / 2, s, s);
      }
      if (t < 1) {
        frame.current = requestAnimationFrame(tick);
      } else {
        drawStatic(ctx, visual); // end exactly on the clean icon
        shown.current = visual;
      }
    };
    tick(start); // draw the first frame now, so the old icon never blinks out before the dust appears
    return () => cancelAnimationFrame(frame.current);
  }, [visual]);

  const flip = () => {
    const next = oppositeOf(visual);
    setVisual(next);
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    // a soft cross-fade of the whole page where the browser can do it
    if (typeof doc.startViewTransition === 'function' && !reducedMotion()) doc.startViewTransition(() => set(next));
    else set(next);
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={visual === 'dark'}
      aria-label="Dark mode"
      title={visual === 'dark' ? 'Dark mode is on. Click for light.' : 'Light mode is on. Click for dark.'}
      data-state={visual}
      className={`mode-switch ${className}`}
      onClick={flip}
    >
      <span className="mode-knob">
        <canvas ref={canvas} style={{ width: ICON_PX, height: ICON_PX }} aria-hidden />
      </span>
    </button>
  );
}
