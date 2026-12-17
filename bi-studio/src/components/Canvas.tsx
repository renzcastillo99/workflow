import { useCallback, useMemo } from 'react';
import GridLayout, { useContainerWidth } from 'react-grid-layout';
import { MousePointerClick } from 'lucide-react';
import { useStore } from '../store';
import { makeEnv } from '../engine/expr';
import { ambientFilters } from '../engine/context';
import { THEMES } from '../engine/themes';
import { VisualFrame } from './VisualFrame';
import type { CrossFilter } from '../types';

/** A4 landscape at 96 dpi minus 8 mm margins. */
export const PRINT_WIDTH = 1052;

export function Canvas() {
  const ds = useStore((s) => s.ds);
  const report = useStore((s) => s.report);
  const pageId = useStore((s) => s.pageId);
  const selectedId = useStore((s) => s.selectedId);
  const cross = useStore((s) => s.cross);
  const readMode = useStore((s) => s.readMode);
  const printing = useStore((s) => s.printing);
  const setLayout = useStore((s) => s.setLayout);
  const { width, containerRef, mounted } = useContainerWidth();

  const page = report.pages.find((p) => p.id === pageId) ?? report.pages[0];
  const env = useMemo(() => makeEnv(ds, report.measures), [ds, report.measures]);
  const slicerSig = JSON.stringify(
    page.visuals.filter((v) => v.type === 'slicer').map((v) => [v.id, v.dims.axis, v.options.selected, v.options.min, v.options.max]),
  );
  const ambient = useMemo(
    () => ambientFilters(report, page, env.cols, cross),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [report.filters, page.filters, slicerSig, cross, env.cols],
  );
  const colors = THEMES[report.theme].colors;
  const onCross = useCallback((c: CrossFilter | null) => useStore.getState().setCross(c), []);
  const editing = !readMode;

  const layout = page.visuals.map((v) => ({ i: v.id, x: v.x, y: v.y, w: v.w, h: v.h, minW: 2, minH: 2 }));
  const hasVisuals = page.visuals.length > 0;

  return (
    <div
      className="canvas-wrap relative flex-1 overflow-auto bg-[#E6E6E6] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && editing) useStore.getState().setUi({ selectedId: null });
      }}
    >
      <div
        id="print-page"
        ref={containerRef as React.RefObject<HTMLDivElement>}
        className={`mx-auto min-h-[640px] max-w-[1400px] bg-[#FAFAFA] p-1 shadow-md ${editing ? 'edit-mode' : ''}`}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && editing) useStore.getState().setUi({ selectedId: null });
        }}
      >
        {mounted && hasVisuals ? (
          <GridLayout
            layout={layout}
            width={printing ? PRINT_WIDTH : width - 8}
            gridConfig={{ cols: 24, rowHeight: 28, margin: [8, 8], containerPadding: [4, 4] }}
            dragConfig={{ enabled: editing, handle: '.vf-handle', cancel: 'button, input, select, textarea' }}
            resizeConfig={{ enabled: editing }}
            onLayoutChange={setLayout}
          >
            {page.visuals.map((v) => (
              <div key={v.id}>
                <VisualFrame
                  visual={v}
                  ds={ds}
                  report={report}
                  env={env}
                  ambient={ambient}
                  cross={cross}
                  onCross={onCross}
                  colors={colors}
                  editing={editing}
                  selected={selectedId === v.id}
                />
              </div>
            ))}
          </GridLayout>
        ) : null}
        {!hasVisuals ? (
          <div className="flex h-[560px] flex-col items-center justify-center gap-2 text-center text-pbi-mute">
            <MousePointerClick size={28} />
            <div className="text-sm font-semibold text-pbi-ink">This page is empty</div>
            <div className="max-w-xs text-xs">
              Pick a visual from the <b>Insert</b> bar above, then tick fields in the <b>Data</b> pane to fill it.
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
