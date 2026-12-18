import { Monitor, RotateCcw, Smartphone, Tablet } from 'lucide-react';
import { useStore } from '../store';
import { COLS, DEVICE_NAME, MOBILE_MAX, TABLET_MAX, isManual, type Device } from '../engine/responsive';

export const PREVIEW_MIN = 320;
export const PREVIEW_MAX = 1400;
/** Width the Phone / Tablet buttons jump to. */
const PRESET: Record<Device, number | null> = { mobile: 390, tablet: 768, desktop: null };
const pct = (px: number) => ((px - PREVIEW_MIN) / (PREVIEW_MAX - PREVIEW_MIN)) * 100;

const TABS: { device: Device; icon: typeof Monitor }[] = [
  { device: 'mobile', icon: Smartphone },
  { device: 'tablet', icon: Tablet },
  { device: 'desktop', icon: Monitor },
];

/** The strip above the canvas: look at (and, when editing, arrange) the dashboard as it will be on a phone, a tablet or a desktop. */
export function DeviceBar({ device, width }: { device: Device; width: number }) {
  const previewWidth = useStore((s) => s.previewWidth);
  const readMode = useStore((s) => s.readMode);
  const page = useStore((s) => s.report.pages.find((p) => p.id === s.pageId) ?? s.report.pages[0]);
  const previewing = previewWidth !== null;
  const shown = previewing ? previewWidth : Math.round(width);
  const manual = isManual(page, device);
  const set = (w: number | null) => useStore.getState().setUi({ previewWidth: w === null || w >= PREVIEW_MAX ? null : w });

  return (
    <div className="glass mx-auto mb-3 flex max-lg:hidden w-full max-w-[1400px] flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border px-3 py-2 shadow-card print:hidden" data-testid="device-bar">
      <div role="group" aria-label="Preview as" className="flex shrink-0 items-center gap-1 rounded-xl border border-hi/70 bg-surface/50 p-0.5">
        {TABS.map(({ device: d, icon: Icon }) => {
          const on = d === device;
          return (
            <button
              key={d}
              aria-pressed={on}
              aria-label={`Preview as ${DEVICE_NAME[d]}`}
              title={`Preview as ${DEVICE_NAME[d]}`}
              onClick={() => set(PRESET[d])}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs ${on ? 'bg-surface font-semibold text-ink shadow-card' : 'text-mute hover:bg-surface/60'}`}
            >
              <Icon size={13} /> {DEVICE_NAME[d]}
            </button>
          );
        })}
      </div>

      <div className="relative min-w-[200px] flex-1 pb-4 pt-1">
        <input
          type="range"
          aria-label="Preview width"
          min={PREVIEW_MIN}
          max={PREVIEW_MAX}
          step={1}
          value={previewing ? previewWidth : Math.min(PREVIEW_MAX, Math.max(PREVIEW_MIN, shown))}
          onChange={(e) => set(Number(e.target.value))}
          className="device-range w-full"
        />
        {[MOBILE_MAX, TABLET_MAX].map((px) => (
          <span key={px} className="pointer-events-none absolute top-5 -translate-x-1/2 text-[10px] text-mute" style={{ left: `${pct(px)}%` }}>
            {px}
          </span>
        ))}
      </div>

      <div className="shrink-0 text-xs tabular-nums text-mute" aria-live="polite" data-testid="device-readout">
        <b className="text-ink">{shown} px</b> · {DEVICE_NAME[device]} layout · {COLS[device]} cols
        {device !== 'desktop' ? <span className="ml-1.5 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent-fg">{manual ? 'arranged by hand' : 'automatic'}</span> : null}
      </div>

      {manual && !readMode ? (
        <button
          onClick={() => useStore.getState().resetDeviceLayout(device)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-hi/80 bg-surface/50 px-2.5 py-1 text-xs hover:bg-surface"
          title={`Throw away your ${DEVICE_NAME[device].toLowerCase()} arrangement and let the app flow the visuals again`}
        >
          <RotateCcw size={12} /> Reset to automatic
        </button>
      ) : null}
      {!manual && device !== 'desktop' && !readMode ? (
        <span className="shrink-0 text-[11px] text-mute">Drag or resize a visual to arrange this layout yourself.</span>
      ) : null}
    </div>
  );
}
