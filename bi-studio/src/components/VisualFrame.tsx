import { memo } from 'react';
import { Copy, Download, FilterX, Trash2 } from 'lucide-react';
import type { Visual } from '../types';
import { VisualBody } from './visuals/VisualBody';
import type { BodyProps } from './visuals/shared';
import { autoTitle, groupsToCsv, queryVisual } from '../engine/visualQuery';
import { dimLabel } from '../engine/format';
import { downloadText } from '../engine/storage';
import { useStore } from '../store';

interface Props extends BodyProps {
  selected: boolean;
}

export const VisualFrame = memo(function VisualFrame(props: Props) {
  // `selected` must NOT reach the chart body: re-rendering a chart between mousedown and mouseup makes
  // Recharts swap its SVG nodes, and the browser then drops the click (first click would only select).
  const { selected, ...p } = props;
  const { visual, report, editing, cross, onCross } = p;
  const title = autoTitle(visual, report);
  const isText = visual.type === 'text';
  const crossHere = cross?.visualId === visual.id;
  const showTitle = visual.showTitle && !!title && !isText;

  const exportCsv = () => {
    const res = queryVisual(visual, p.ds, report, p.env, p.ambient);
    const names = res.spec.dims.map(dimLabel);
    downloadText(`${(title || visual.type).replace(/[^\w-]+/g, '_')}.csv`, groupsToCsv(res.out.groups, names, res.defs), 'text/csv');
  };
  const canExport = !['slicer', 'text'].includes(visual.type);

  return (
    <div
      className={`vf flex h-full flex-col bg-white ${selected && editing ? 'vf-selected ring-2 ring-pbi-accent' : editing ? 'ring-1 ring-transparent hover:ring-slate-300' : ''} ${isText ? '' : 'shadow-[0_1px_2px_rgba(0,0,0,.1)]'}`}
      onMouseDownCapture={() => editing && useStore.getState().setUi({ selectedId: visual.id })}
      data-visual-id={visual.id}
      data-visual-type={visual.type}
    >
      <div className={`vf-handle flex h-6 shrink-0 items-center justify-between gap-2 px-2 ${showTitle ? '' : 'h-5'}`}>
        <div className="truncate text-xs font-semibold text-pbi-ink">{showTitle ? title : ''}</div>
        <div className="vf-actions flex items-center gap-0.5">
          {crossHere ? (
            <button
              onClick={() => onCross(null)}
              title="Clear selection"
              className="flex items-center gap-1 rounded bg-pbi-accent px-1.5 py-0.5 text-[10px] font-medium text-white"
            >
              <FilterX size={11} /> Clear
            </button>
          ) : null}
          {editing ? (
            <>
              {canExport ? (
                <IconBtn title="Export data (CSV)" onClick={exportCsv}>
                  <Download size={13} />
                </IconBtn>
              ) : null}
              <IconBtn title="Duplicate" onClick={() => useStore.getState().duplicateVisual(visual.id)}>
                <Copy size={13} />
              </IconBtn>
              <IconBtn title="Delete" onClick={() => useStore.getState().removeVisual(visual.id)}>
                <Trash2 size={13} />
              </IconBtn>
            </>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 px-1.5 pb-1.5">
        <VisualBody {...p} />
      </div>
    </div>
  );
});

function IconBtn({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      aria-label={title}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={onClick}
      className="rounded p-1 text-pbi-mute hover:bg-pbi-chrome hover:text-pbi-ink"
    >
      {children}
    </button>
  );
}

export type { Visual };
