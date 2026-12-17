import { useState } from 'react';
import { X, FunctionSquare } from 'lucide-react';
import { useStore } from '../store';
import type { AggFn, DimField, FormatKind, Grain, ValueField, Visual, VisualType } from '../types';
import { AGG_LABEL } from '../engine/format';
import { aggChoices, VISUAL_NAMES, WELLS, type FieldRef, type WellDef } from '../engine/wells';
import { VISUAL_ICONS, ColIcon } from './icons';
import { FIELD_MIME } from './FieldsPane';
import { FormatPane } from './FormatPane';
import { FiltersPane } from './FiltersPane';

const TYPES: VisualType[] = ['column', 'bar', 'line', 'area', 'pie', 'donut', 'treemap', 'scatter', 'card', 'table', 'slicer', 'text'];

export function RightPane() {
  const tab = useStore((s) => s.rightTab);
  const setUi = useStore((s) => s.setUi);
  return (
    <aside aria-label="Visualizations" className="flex w-72 shrink-0 flex-col border-l border-pbi-line bg-white">
      <div role="tablist" className="flex border-b border-pbi-line text-xs">
        {(
          [
            ['build', 'Build'],
            ['format', 'Format'],
            ['filters', 'Filters'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setUi({ rightTab: id })}
            className={`flex-1 border-b-2 px-2 py-2.5 font-semibold ${tab === id ? 'border-pbi-yellow text-pbi-ink' : 'border-transparent text-pbi-mute hover:text-pbi-ink'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-auto">{tab === 'build' ? <BuildPane /> : tab === 'format' ? <FormatPane /> : <FiltersPane />}</div>
    </aside>
  );
}

function BuildPane() {
  const pageId = useStore((s) => s.pageId);
  const selectedId = useStore((s) => s.selectedId);
  const visual = useStore((s) => s.report.pages.find((p) => p.id === pageId)?.visuals.find((v) => v.id === selectedId));
  const { setVisualType, addVisual } = useStore.getState();

  return (
    <div>
      <div className="border-b border-pbi-line px-3 py-3">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">{visual ? 'Visualization type' : 'Add a visual'}</div>
        <div className="grid grid-cols-6 gap-1">
          {TYPES.map((t) => {
            const Icon = VISUAL_ICONS[t];
            const on = visual?.type === t;
            return (
              <button
                key={t}
                title={VISUAL_NAMES[t]}
                aria-label={VISUAL_NAMES[t]}
                aria-pressed={on}
                onClick={() => (visual ? setVisualType(visual.id, t) : addVisual(t))}
                className={`flex h-9 items-center justify-center rounded border ${on ? 'border-pbi-ink bg-pbi-yellow/40' : 'border-transparent hover:bg-pbi-chrome'}`}
              >
                <Icon size={17} />
              </button>
            );
          })}
        </div>
      </div>
      {visual ? (
        WELLS[visual.type].length ? (
          WELLS[visual.type].map((w) => <Well key={w.key} visual={visual} def={w} />)
        ) : (
          <p className="px-3 py-4 text-xs text-pbi-mute">Text boxes have no fields. Use the Format tab to edit the text.</p>
        )
      ) : (
        <p className="px-3 py-4 text-xs text-pbi-mute">Select a visual on the canvas to choose its fields, or click a type above to add a new one.</p>
      )}
    </div>
  );
}

function Well({ visual, def }: { visual: Visual; def: WellDef }) {
  const [over, setOver] = useState(false);
  const ds = useStore((s) => s.ds);
  const report = useStore((s) => s.report);
  const { dropField, updateVisual } = useStore.getState();
  const colType = (name: string) => ds.columns.find((c) => c.name === name)?.type ?? 'text';

  const items: (DimField | ValueField)[] = def.kind === 'dim' ? (visual.dims[def.key] ?? []) : (visual.vals[def.key] ?? []);

  const patch = (idx: number, p: Partial<DimField & ValueField> | null) =>
    updateVisual(visual.id, (v) => {
      if (def.kind === 'dim') {
        const list = [...(v.dims[def.key] ?? [])];
        if (p === null) list.splice(idx, 1);
        else list[idx] = { ...list[idx], ...p } as DimField;
        return { ...v, dims: { ...v.dims, [def.key]: list } };
      }
      const list = [...(v.vals[def.key] ?? [])];
      if (p === null) list.splice(idx, 1);
      else list[idx] = { ...list[idx], ...p } as ValueField;
      return { ...v, vals: { ...v.vals, [def.key]: list } };
    });

  return (
    <div className="border-b border-pbi-line px-3 py-2.5">
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">{def.label}</div>
      <div
        data-well={def.key}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(FIELD_MIME)) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const raw = e.dataTransfer.getData(FIELD_MIME);
          if (raw) dropField(visual.id, def.key, JSON.parse(raw) as FieldRef);
        }}
        className={`min-h-[34px] space-y-1 rounded border border-dashed border-pbi-line p-1 ${over ? 'well-over' : ''}`}
      >
        {items.length === 0 ? <div className="px-1.5 py-1.5 text-[11px] text-pbi-mute">Add data fields here</div> : null}
        {items.map((it, i) => {
          if (def.kind === 'dim') {
            const d = it as DimField;
            const t = colType(d.field);
            return (
              <Chip key={i} onRemove={() => patch(i, null)} icon={<ColIcon type={t} />} label={d.field}>
                {t === 'date' ? (
                  <select
                    aria-label="Date grouping"
                    value={d.grain ?? 'day'}
                    onChange={(e) => patch(i, { grain: e.target.value as Grain })}
                    className="rounded border border-pbi-line bg-white px-1 py-0.5 text-[11px]"
                  >
                    <option value="year">Year</option>
                    <option value="quarter">Quarter</option>
                    <option value="month">Month</option>
                    <option value="day">Day</option>
                  </select>
                ) : null}
              </Chip>
            );
          }
          const v = it as ValueField;
          const m = v.measure ? report.measures.find((x) => x.id === v.measure) : undefined;
          return (
            <Chip
              key={v.id}
              onRemove={() => patch(i, null)}
              icon={v.measure ? <FunctionSquare size={13} className="shrink-0 text-pbi-mute" /> : <ColIcon type={colType(v.field ?? '')} />}
              label={v.measure ? (m?.name ?? '(deleted)') : (v.field ?? '')}
            >
              {!v.measure ? (
                <select
                  aria-label="Aggregation"
                  value={v.fn ?? 'sum'}
                  onChange={(e) => patch(i, { fn: e.target.value as AggFn })}
                  className="rounded border border-pbi-line bg-white px-1 py-0.5 text-[11px]"
                >
                  {aggChoices(ds.columns.find((c) => c.name === v.field)).map((a) => (
                    <option key={a} value={a}>
                      {AGG_LABEL[a]}
                    </option>
                  ))}
                </select>
              ) : null}
              <select
                aria-label="Number format"
                value={v.format ?? 'auto'}
                onChange={(e) => patch(i, { format: e.target.value as FormatKind })}
                className="rounded border border-pbi-line bg-white px-1 py-0.5 text-[11px]"
              >
                <option value="auto">{v.measure ? 'Format: measure default' : 'Format: auto'}</option>
                <option value="number">Number</option>
                <option value="integer">Whole number</option>
                <option value="decimal2">2 decimals</option>
                <option value="currency">Currency</option>
                <option value="percent">Percent</option>
              </select>
            </Chip>
          );
        })}
      </div>
    </div>
  );
}

function Chip({ icon, label, onRemove, children }: { icon: React.ReactNode; label: string; onRemove: () => void; children?: React.ReactNode }) {
  return (
    <div className="rounded bg-pbi-chrome px-1.5 py-1">
      <div className="flex items-center gap-1.5 text-xs">
        {icon}
        <span className="min-w-0 flex-1 truncate" title={label}>
          {label}
        </span>
        <button onClick={onRemove} aria-label={`Remove ${label}`} className="text-pbi-mute hover:text-pbi-ink">
          <X size={13} />
        </button>
      </div>
      {children ? <div className="mt-1 flex flex-wrap gap-1">{children}</div> : null}
    </div>
  );
}
