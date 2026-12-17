import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { Visual } from '../../types';
import { slicerItems } from '../../engine/visualQuery';
import { slicerMode } from '../../engine/context';
import { fromISODate, toISODate } from '../../engine/dates';
import { useStore } from '../../store';
import type { BodyProps } from './shared';
import { Hint } from './Charts';

export function SlicerVisual({ visual, ds, env, ambient: all }: BodyProps) {
  // Like Power BI: slicers respond to other slicers and filters, but not to a click on a chart.
  const ambient = useMemo(() => all.filter((f) => f.id !== 'cross'), [all]);
  const d = visual.dims.axis?.[0];
  const col = d ? env.cols.get(d.field) : undefined;
  const update = (fn: (v: Visual) => Visual) => useStore.getState().updateVisual(visual.id, fn, { noHistory: true });
  if (!d || !col) return <Hint text="Add a field to Field." />;
  return slicerMode(visual, col) === 'range' ? (
    <RangeSlicer visual={visual} isDate={col.type === 'date'} update={update} />
  ) : (
    <ListSlicer visual={visual} ds={ds} env={env} ambient={ambient} update={update} />
  );
}

function ListSlicer({ visual, ds, env, ambient, update }: Pick<BodyProps, 'visual' | 'ds' | 'env' | 'ambient'> & { update: (fn: (v: Visual) => Visual) => void }) {
  const [q, setQ] = useState('');
  const items = useMemo(() => slicerItems(visual, ds, env, ambient), [visual, ds, env, ambient]);
  const selected = visual.options.selected ?? [];
  const toggle = (k: string | number) =>
    update((v) => {
      const cur = v.options.selected ?? [];
      return { ...v, options: { ...v.options, selected: cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k] } };
    });
  const clear = () => update((v) => ({ ...v, options: { ...v.options, selected: [] } }));
  // keep selected items visible even when other filters hide them
  const list = useMemo(() => {
    const have = new Set(items.map((i) => i.key));
    const ghosts = selected.filter((k) => !have.has(k)).map((k) => ({ key: k, label: String(k), count: 0 }));
    return [...items, ...ghosts];
  }, [items, selected]);
  const shown = list.filter((i) => i.label.toLowerCase().includes(q.toLowerCase()));

  if (visual.options.tiles) {
    return (
      <div className="flex h-full flex-wrap content-start items-center gap-1.5 overflow-auto p-1">
        {shown.map((i) => {
          const on = selected.includes(i.key);
          return (
            <button
              key={String(i.key)}
              onClick={() => toggle(i.key)}
              className={`rounded border px-3 py-1 text-xs transition-colors ${on ? 'border-pbi-ink bg-pbi-ink text-white' : 'border-pbi-line bg-white hover:bg-pbi-chrome'}`}
            >
              {i.label}
            </button>
          );
        })}
        {selected.length ? (
          <button onClick={clear} title="Clear selection" className="ml-1 text-pbi-mute hover:text-pbi-ink">
            <X size={14} />
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col text-xs">
      {list.length > 8 ? (
        <label className="mb-1 flex items-center gap-1 border-b border-pbi-line px-1 pb-1 text-pbi-mute">
          <Search size={12} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="w-full bg-transparent outline-none" />
        </label>
      ) : null}
      <div className="flex-1 overflow-auto">
        {shown.map((i) => (
          <label key={String(i.key)} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-pbi-chrome">
            <input type="checkbox" checked={selected.includes(i.key)} onChange={() => toggle(i.key)} className="accent-pbi-ink" />
            <span className="truncate">{i.label}</span>
          </label>
        ))}
      </div>
      {selected.length ? (
        <button onClick={clear} className="mt-1 self-start rounded px-1.5 py-0.5 text-pbi-accent hover:underline">
          Clear selection
        </button>
      ) : null}
    </div>
  );
}

function RangeSlicer({ visual, isDate, update }: { visual: Visual; isDate: boolean; update: (fn: (v: Visual) => Visual) => void }) {
  const { min, max } = visual.options;
  const set = (k: 'min' | 'max', raw: string) =>
    update((v) => {
      const val = raw === '' ? null : isDate ? fromISODate(raw) : Number(raw);
      return { ...v, options: { ...v.options, [k]: val !== null && Number.isFinite(val) ? val : null } };
    });
  const show = (n: number | null | undefined) => (n === null || n === undefined ? '' : isDate ? toISODate(n) : String(n));
  const type = isDate ? 'date' : 'number';
  return (
    <div className="flex h-full flex-col justify-center gap-2 px-1 text-xs">
      <label className="flex items-center gap-2">
        <span className="w-8 text-pbi-mute">From</span>
        <input type={type} value={show(min)} onChange={(e) => set('min', e.target.value)} className="w-full rounded border border-pbi-line px-1.5 py-1" />
      </label>
      <label className="flex items-center gap-2">
        <span className="w-8 text-pbi-mute">To</span>
        <input type={type} value={show(max)} onChange={(e) => set('max', e.target.value)} className="w-full rounded border border-pbi-line px-1.5 py-1" />
      </label>
      {min != null || max != null ? (
        <button onClick={() => update((v) => ({ ...v, options: { ...v.options, min: null, max: null } }))} className="self-start text-pbi-accent hover:underline">
          Clear
        </button>
      ) : null}
    </div>
  );
}
