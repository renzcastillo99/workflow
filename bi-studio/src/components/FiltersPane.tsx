import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useStore } from '../store';
import type { Column, Dataset, Filter } from '../types';
import { keyOf, labelOf } from '../engine/infer';
import { fromISODate, toISODate } from '../engine/dates';
import { uid } from '../engine/util';
import { ColIcon } from './icons';
import { Section, inputCls } from './ui';

export function FiltersPane() {
  const report = useStore((s) => s.report);
  const pageId = useStore((s) => s.pageId);
  const ds = useStore((s) => s.ds);
  const selectedId = useStore((s) => s.selectedId);
  const page = report.pages.find((p) => p.id === pageId) ?? report.pages[0];
  const visual = page.visuals.find((v) => v.id === selectedId);
  return (
    <div>
      {visual?.filters?.length ? (
        <Section title="Filters on this visual">
          {visual.filters.map((f) => (
            <div key={f.id} className="flex items-center gap-1.5 rounded border border-pbi-accent bg-[#F3F8FD] px-2 py-1.5 text-xs">
              <span className="flex-1">{describeFilter(f, ds)}</span>
              <button
                aria-label={`Remove visual filter ${f.field}`}
                onClick={() => useStore.getState().updateVisual(visual.id, (v) => ({ ...v, filters: v.filters?.filter((x) => x.id !== f.id) }))}
                className="text-pbi-mute hover:text-pbi-ink"
              >
                <X size={13} />
              </button>
            </div>
          ))}
          <p className="text-[11px] text-pbi-mute">These apply to this chart only (they came from a question you asked). Remove one to show all the data.</p>
        </Section>
      ) : null}
      <FilterGroup title="Filters on this page" scope="page" filters={page.filters} ds={ds} />
      <FilterGroup title="Filters on all pages" scope="report" filters={report.filters} ds={ds} />
      <p className="px-3 py-3 text-[11px] text-pbi-mute">
        Slicers and clicking a chart also filter the page. Click the same bar again to clear a chart selection.
      </p>
    </div>
  );
}

function describeFilter(f: Filter, ds: Dataset): string {
  const col = ds.columns.find((c) => c.name === f.field);
  if (f.kind === 'in') return `${f.field}: ${(f.values ?? []).map((v) => labelOf(v, col, f.grain)).join(', ')}`;
  const d = (n?: number | null) => (n == null ? '…' : toISODate(n));
  return col?.type === 'date' ? `${f.field}: ${d(f.min)} to ${d(f.max)}` : `${f.field}: ${f.min ?? '…'} to ${f.max ?? '…'}`;
}

function FilterGroup({ title, scope, filters, ds }: { title: string; scope: 'page' | 'report'; filters: Filter[]; ds: Dataset }) {
  const { addFilter, removeFilter, updateFilter } = useStore.getState();
  const add = (name: string) => {
    const col = ds.columns.find((c) => c.name === name);
    if (!col) return;
    const f: Filter =
      col.type === 'number' || col.type === 'date'
        ? { id: uid('flt'), field: name, kind: col.type === 'date' ? 'range' : 'range', min: null, max: null }
        : { id: uid('flt'), field: name, kind: 'in', values: [] };
    addFilter(scope, f);
  };
  return (
    <Section title={title}>
      {filters.map((f) => (
        <FilterCard key={f.id} f={f} ds={ds} onChange={(p) => updateFilter(scope, f.id, p)} onRemove={() => removeFilter(scope, f.id)} />
      ))}
      <select
        aria-label={`Add filter field (${scope})`}
        value=""
        onChange={(e) => e.target.value && add(e.target.value)}
        className={`${inputCls} text-pbi-mute`}
      >
        <option value="">+ Add data field here</option>
        {ds.columns.filter((c) => !c.hidden && !c.rollMeasure).map((c) => (
          <option key={c.name} value={c.name}>
            {c.name}
          </option>
        ))}
      </select>
    </Section>
  );
}

function FilterCard({ f, ds, onChange, onRemove }: { f: Filter; ds: Dataset; onChange: (p: Partial<Filter>) => void; onRemove: () => void }) {
  const col = ds.columns.find((c) => c.name === f.field);
  const active = f.kind === 'in' ? !!f.values?.length : f.min != null || f.max != null;
  return (
    <div className={`rounded border px-2 py-1.5 ${active ? 'border-pbi-accent bg-[#F3F8FD]' : 'border-pbi-line'}`}>
      <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
        {col ? <ColIcon type={col.type} /> : null}
        <span className="flex-1 truncate">{f.field}</span>
        <button onClick={onRemove} aria-label={`Remove filter ${f.field}`} className="text-pbi-mute hover:text-pbi-ink">
          <X size={13} />
        </button>
      </div>
      {!col ? (
        <div className="text-[11px] text-red-700">This column no longer exists.</div>
      ) : f.kind === 'in' ? (
        <ListEditor f={f} ds={ds} col={col} onChange={onChange} />
      ) : (
        <RangeEditor f={f} col={col} onChange={onChange} />
      )}
    </div>
  );
}

function ListEditor({ f, ds, col, onChange }: { f: Filter; ds: Dataset; col: Column; onChange: (p: Partial<Filter>) => void }) {
  const [q, setQ] = useState('');
  const items = useMemo(() => {
    const m = new Map<string | number, string>();
    for (const r of ds.rows) {
      const k = keyOf(r[f.field], col, f.grain);
      if (k !== null && !m.has(k)) m.set(k, labelOf(k, col, f.grain));
      if (m.size > 400) break;
    }
    return [...m.entries()].sort((a, b) => (typeof a[0] === 'number' && typeof b[0] === 'number' ? a[0] - b[0] : a[1].localeCompare(b[1], undefined, { numeric: true })));
  }, [ds.rows, f.field, f.grain, col]);
  const sel = f.values ?? [];
  const shown = items.filter(([, l]) => l.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="text-xs">
      {items.length > 8 ? <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className={`${inputCls} mb-1`} /> : null}
      <div className="max-h-40 overflow-auto">
        {shown.map(([k, l]) => (
          <label key={String(k)} className="flex cursor-pointer items-center gap-2 px-1 py-0.5 hover:bg-pbi-chrome">
            <input
              type="checkbox"
              checked={sel.includes(k)}
              onChange={() => onChange({ values: sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k] })}
              className="accent-pbi-ink"
            />
            <span className="truncate">{l}</span>
          </label>
        ))}
      </div>
      {sel.length ? (
        <button onClick={() => onChange({ values: [] })} className="mt-1 text-pbi-accent hover:underline">
          Clear ({sel.length})
        </button>
      ) : (
        <div className="mt-1 text-[11px] text-pbi-mute">Nothing ticked = all values</div>
      )}
    </div>
  );
}

function RangeEditor({ f, col, onChange }: { f: Filter; col: Column; onChange: (p: Partial<Filter>) => void }) {
  const isDate = col.type === 'date';
  const conv = (raw: string) => {
    if (raw === '') return null;
    const v = isDate ? fromISODate(raw) : Number(raw);
    return v !== null && Number.isFinite(v) ? v : null;
  };
  const show = (n: number | null | undefined) => (n == null ? '' : isDate ? toISODate(n) : String(n));
  const type = isDate ? 'date' : 'number';
  if (col.type !== 'number' && col.type !== 'date') return <div className="text-[11px] text-pbi-mute">Range filters need a number or date column.</div>;
  return (
    <div className="grid grid-cols-2 gap-1.5 text-xs">
      <input type={type} aria-label={`${f.field} from`} value={show(f.min)} onChange={(e) => onChange({ min: conv(e.target.value) })} className={inputCls} />
      <input type={type} aria-label={`${f.field} to`} value={show(f.max)} onChange={(e) => onChange({ max: conv(e.target.value) })} className={inputCls} />
      <span className="col-span-2 text-[11px] text-pbi-mute">Leave a side empty for no limit.</span>
    </div>
  );
}
