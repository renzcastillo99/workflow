import { formatValue } from '../../engine/format';
import type { VisualResult } from '../../engine/visualQuery';
import type { Report, Visual } from '../../types';
import { Hint } from './Charts';

export function CardVisual({ res, report, visual }: { res: VisualResult; report: Report; visual: Visual }) {
  const def = res.defs[0];
  if (!def) return <Hint text="Add a field or measure to Value." />;
  const v = res.out.groups[0]?.vals[def.id] ?? null;
  // Exact figures read better on a KPI card; abbreviate millions only when asked, billions always.
  const big = typeof v === 'number' ? Math.abs(v) >= (visual.options.compact ? 1e6 : 1e9) : false;
  const text = v === null ? '(Blank)' : formatValue(v, def.fmt, report.currency, big);
  return (
    <div className="flex h-full w-full items-center justify-center overflow-hidden [container-type:size]">
      <div
        className="whitespace-nowrap font-semibold leading-none tracking-tight"
        style={{ fontSize: `clamp(18px, min(34cqh, ${Math.max(6, 78 / Math.max(3, text.length))}cqw), 64px)`, color: visual.options.color ?? 'rgb(var(--ink))' }}
      >
        {text}
      </div>
    </div>
  );
}
