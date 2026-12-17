import { memo, useMemo } from 'react';
import { queryVisual } from '../../engine/visualQuery';
import type { Key } from '../../types';
import { CartesianChart, PieVisual, ScatterVisual, TreemapVisual } from './Charts';
import { CardVisual } from './CardVisual';
import { TableVisual } from './TableVisual';
import { SlicerVisual } from './SlicerVisual';
import type { BodyProps } from './shared';
import { AlertTriangle } from 'lucide-react';
import { useStore } from '../../store';

export const VisualBody = memo(function VisualBody(p: BodyProps) {
  const { visual, ds, report, env, ambient, cross, onCross, colors } = p;
  const isData = visual.type !== 'slicer' && visual.type !== 'text';
  // a "summary only" share carries each chart's finished result instead of rows
  const frozen = useStore((s) => s.viewing?.snapshot?.[visual.id]);
  const live = useMemo(
    () => (isData && !frozen ? queryVisual(visual, ds, report, env, ambient) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isData, frozen, visual, ds, report.measures, report.currency, env, ambient],
  );
  const res = frozen ?? live;

  if (visual.type === 'text') {
    const o = visual.options;
    return (
      <div
        className="h-full overflow-auto whitespace-pre-wrap px-1"
        style={{ fontSize: o.fontSize ?? 16, fontWeight: o.bold ? 700 : 400, color: o.color ?? 'rgb(var(--ink))', lineHeight: 1.2 }}
      >
        {o.text || (p.editing ? 'Type your text in the Format pane →' : '')}
      </div>
    );
  }
  if (visual.type === 'slicer') return <SlicerVisual {...p} />;
  if (!res) return null;
  if (res.out.error) {
    return (
      <div className="flex h-full items-start gap-2 p-3 text-xs text-danger">
        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
        <span>{res.out.error}</span>
      </div>
    );
  }
  const dim0 = visual.dims.axis?.[0] ?? visual.dims.dims?.[0];
  const activeKey = cross && cross.visualId === visual.id ? cross.key : null;
  const onPick = (key: Key) => {
    if (frozen || !dim0 || key === null) return; // nothing to filter in a frozen summary
    if (activeKey !== null && activeKey === key) return onCross(null);
    onCross({ visualId: visual.id, field: dim0.field, grain: dim0.grain, key });
  };
  const cp = { visual, res, report, colors, activeKey, onPick };
  switch (visual.type) {
    case 'card':
      return <CardVisual res={res} report={report} visual={visual} />;
    case 'table':
      return <TableVisual {...cp} />;
    case 'pie':
    case 'donut':
      return <PieVisual {...cp} />;
    case 'treemap':
      return <TreemapVisual {...cp} />;
    case 'scatter':
      return <ScatterVisual {...cp} />;
    default:
      return <CartesianChart {...cp} />;
  }
});
