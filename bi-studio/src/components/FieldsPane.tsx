import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Database, FunctionSquare, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { ColIcon } from './icons';
import { refUsed, type FieldRef } from '../engine/wells';

export const FIELD_MIME = 'application/x-bi-field';

export function FieldsPane() {
  const ds = useStore((s) => s.ds);
  const report = useStore((s) => s.report);
  const pageId = useStore((s) => s.pageId);
  const selectedId = useStore((s) => s.selectedId);
  const { toggleField, setUi, deleteMeasure } = useStore.getState();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState({ table: true, measures: true });
  const sel = report.pages.find((p) => p.id === pageId)?.visuals.find((v) => v.id === selectedId);

  const cols = useMemo(() => ds.columns.filter((c) => !c.hidden && c.name.toLowerCase().includes(q.toLowerCase())), [ds.columns, q]);
  const measures = useMemo(() => report.measures.filter((m) => m.name.toLowerCase().includes(q.toLowerCase())), [report.measures, q]);

  const row = (ref: FieldRef, label: string, icon: React.ReactNode, extra?: React.ReactNode) => (
    <div
      key={ref.kind === 'col' ? `c:${ref.name}` : `m:${ref.id}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(FIELD_MIME, JSON.stringify(ref));
        e.dataTransfer.effectAllowed = 'copy';
      }}
      className="group flex items-center gap-1.5 rounded px-1.5 py-[3px] hover:bg-pbi-chrome"
    >
      <input
        type="checkbox"
        aria-label={`Use ${label}`}
        checked={!!sel && refUsed(sel, ref)}
        onChange={() => toggleField(ref)}
        className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-pbi-ink"
      />
      {icon}
      <span className="min-w-0 flex-1 cursor-grab truncate text-xs" title={label}>
        {label}
      </span>
      {extra}
    </div>
  );

  return (
    <aside aria-label="Data" className="flex w-60 shrink-0 flex-col border-l border-pbi-line bg-white">
      <div className="border-b border-pbi-line px-3 py-2.5">
        <div className="mb-2 text-sm font-semibold">Data</div>
        <label className="flex items-center gap-1.5 rounded border border-pbi-line px-2 py-1 text-pbi-mute focus-within:border-pbi-accent">
          <Search size={12} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="w-full bg-transparent text-xs text-pbi-ink outline-none" />
        </label>
      </div>
      <div className="flex-1 overflow-auto px-1.5 py-2">
        <button onClick={() => setOpen((o) => ({ ...o, table: !o.table }))} className="flex w-full items-center gap-1 px-1 py-1 text-xs font-semibold">
          {open.table ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Database size={13} className="text-pbi-yellow" style={{ color: '#C19C00' }} />
          <span className="truncate">{ds.name}</span>
          <span className="ml-auto font-normal text-pbi-mute">{(ds.rollup ? ds.rollup.sourceRows : ds.rows.length).toLocaleString()}</span>
        </button>
        {open.table ? (
          <div className="ml-3">
            {cols.map((c) =>
              row(
                { kind: 'col', name: c.name },
                c.name,
                <ColIcon type={c.type} />,
                c.calc ? (
                  <button title="Edit calculated column" onClick={() => setUi({ dialog: { kind: 'column', name: c.name } })} className="hidden text-pbi-mute hover:text-pbi-ink group-hover:block">
                    <Pencil size={12} />
                  </button>
                ) : null,
              ),
            )}
          </div>
        ) : null}

        <div className="mt-2 flex items-center">
          <button onClick={() => setOpen((o) => ({ ...o, measures: !o.measures }))} className="flex flex-1 items-center gap-1 px-1 py-1 text-xs font-semibold">
            {open.measures ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <FunctionSquare size={13} style={{ color: '#C19C00' }} />
            Measures
          </button>
        </div>
        {open.measures ? (
          <div className="ml-3">
            {measures.map((m) =>
              row(
                { kind: 'measure', id: m.id },
                m.name,
                <FunctionSquare size={13} className="shrink-0 text-pbi-mute" />,
                <span className="hidden gap-1 group-hover:flex">
                  <button title="Edit measure" aria-label={`Edit ${m.name}`} onClick={() => setUi({ dialog: { kind: 'measure', id: m.id } })} className="text-pbi-mute hover:text-pbi-ink">
                    <Pencil size={12} />
                  </button>
                  <button
                    title="Delete measure"
                    aria-label={`Delete ${m.name}`}
                    onClick={() => confirm(`Delete measure "${m.name}"? Visuals using it will lose that field.`) && deleteMeasure(m.id)}
                    className="text-pbi-mute hover:text-red-600"
                  >
                    <Trash2 size={12} />
                  </button>
                </span>,
              ),
            )}
            {!measures.length && !q ? <div className="px-2 py-1 text-[11px] text-pbi-mute">No measures yet.</div> : null}
          </div>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-1.5 border-t border-pbi-line p-2">
        <button title="Create a new measure" onClick={() => setUi({ dialog: { kind: 'measure' } })} className="flex items-center justify-center gap-1 rounded border border-pbi-line px-2 py-1.5 text-xs hover:bg-pbi-chrome">
          <Plus size={12} /> Measure
        </button>
        <button title="Create a new calculated column" onClick={() => setUi({ dialog: { kind: 'column' } })} className="flex items-center justify-center gap-1 rounded border border-pbi-line px-2 py-1.5 text-xs hover:bg-pbi-chrome">
          <Plus size={12} /> Column
        </button>
      </div>
    </aside>
  );
}
