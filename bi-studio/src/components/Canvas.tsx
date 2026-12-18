import { useCallback, useMemo } from 'react';
import GridLayout, { useContainerWidth } from 'react-grid-layout';
import { MousePointerClick } from 'lucide-react';
import { useStore } from '../store';
import { makeEnv } from '../engine/expr';
import { ambientFilters } from '../engine/context';
import { THEMES } from '../engine/themes';
import { VisualFrame } from './VisualFrame';
import { DeviceBar } from './DeviceBar';
import { COLS, deviceForWidth, layoutFor, type Device } from '../engine/responsive';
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
  const previewWidth = useStore((s) => s.previewWidth);
  const viewing = useStore((s) => s.viewing);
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

  // Which arrangement is on screen: the one for the previewed width; otherwise, when reading, for the real width.
  // While editing without a preview you are always arranging the desktop layout, however small the window.
  const device: Device = printing ? 'desktop' : previewWidth !== null ? deviceForWidth(previewWidth) : readMode ? deviceForWidth(width) : 'desktop';
  const layout = layoutFor(page, device).map((p) => ({ i: p.id, x: p.x, y: p.y, w: p.w, h: p.h, minW: 2, minH: 2 }));
  const hasVisuals = page.visuals.length > 0;
  const onLayout = useCallback(
    (items: readonly { i: string; x: number; y: number; w: number; h: number }[]) => {
      // phone / tablet arrangements are only ever written by someone arranging them, never by merely looking
      if (device !== 'desktop' && !editing) return;
      setLayout(items, device);
    },
    [device, editing, setLayout],
  );

  return (
    <div
      className="canvas-wrap relative flex-1 overflow-auto p-5 max-sm:p-1.5"
      data-device={device}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && editing) useStore.getState().setUi({ selectedId: null });
      }}
    >
      {viewing ? null : <DeviceBar device={device} width={width} />}
      <div
        id="print-page"
        ref={containerRef as React.RefObject<HTMLDivElement>}
        className={`mx-auto min-h-[640px] max-w-[1400px] p-1 ${editing ? 'edit-mode' : ''} ${previewWidth !== null && !printing ? 'device-frame' : ''}`}
        style={previewWidth !== null && !printing ? { maxWidth: previewWidth } : undefined}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && editing) useStore.getState().setUi({ selectedId: null });
        }}
      >
        {mounted && hasVisuals ? (
          <GridLayout
            layout={layout}
            width={printing ? PRINT_WIDTH : width - 8}
            gridConfig={{ cols: COLS[device], rowHeight: 28, margin: [8, 8], containerPadding: [4, 4] }}
            dragConfig={{ enabled: editing, handle: '.vf-handle', cancel: 'button, input, select, textarea' }}
            resizeConfig={{ enabled: editing }}
            onLayoutChange={onLayout}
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
          <div className="flex h-[560px] flex-col items-center justify-center gap-2 text-center text-mute">
            <MousePointerClick size={28} />
            <div className="text-sm font-semibold text-ink">This page is empty</div>
            <div className="max-w-xs text-xs">
              Pick a visual from the <b>Insert</b> bar above, then tick fields in the <b>Data</b> pane to fill it.
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
