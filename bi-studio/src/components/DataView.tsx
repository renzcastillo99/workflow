import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import type { ColType, Column } from '../types';
import { ColIcon } from './icons';
import { toISODate } from '../engine/dates';
import { Field, Section, btn, inputCls } from './ui';

const PAGE = 100;

export function DataView() {
  const ds = useStore((s) => s.ds);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(ds.rows.length / PAGE));
  const rows = ds.rows.slice(page * PAGE, (page + 1) * PAGE);
  const col = ds.columns.find((c) => c.name === selected) ?? null;
  const vis = ds.columns.filter((c) => !c.hidden);

  const fmtCell = (c: Column, v: unknown) =>
    v === null || v === undefined ? '' : c.type === 'date' && typeof v === 'number' ? toISODate(v) : typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 4 }) : String(v);

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col bg-white">
        <div className="flex items-center justify-between border-b border-pbi-line px-3 py-2 text-xs">
          <div>
            <b>{ds.name}</b> · {ds.rollup ? `${ds.rows.length.toLocaleString()} summary rows from ${ds.rollup.sourceRows.toLocaleString()} records` : `${ds.rows.length.toLocaleString()} rows`} · {vis.length} columns
          </div>
          <div className="flex items-center gap-2">
            <button className={btn} disabled={page === 0} onClick={() => setPage(page - 1)} aria-label="Previous page">
              <ChevronLeft size={13} />
            </button>
            <span>
              {page + 1} / {pages}
            </span>
            <button className={btn} disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label="Next page">
              <ChevronRight size={13} />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto">
          <table className="border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="w-12 border-b border-r border-pbi-line bg-pbi-chrome px-2 py-1.5 text-right font-normal text-pbi-mute">#</th>
                {vis.map((c) => (
                  <th
                    key={c.name}
                    onClick={() => setSelected(c.name)}
                    className={`cursor-pointer whitespace-nowrap border-b border-r border-pbi-line px-2 py-1.5 text-left font-semibold ${selected === c.name ? 'bg-pbi-yellow/50' : 'bg-pbi-chrome hover:bg-[#E8E6E4]'}`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <ColIcon type={c.type} />
                      {c.name}
                      {c.calc ? <span className="rounded bg-white px-1 text-[10px] font-normal text-pbi-mute">fx</span> : null}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="hover:bg-[#F3F8FD]">
                  <td className="border-b border-r border-pbi-line bg-[#FAF9F8] px-2 py-1 text-right text-pbi-mute">{page * PAGE + i + 1}</td>
                  {vis.map((c) => (
                    <td key={c.name} className={`whitespace-nowrap border-b border-r border-[#EDEBE9] px-2 py-1 ${c.type === 'number' ? 'text-right tabular-nums' : ''}`}>
                      {fmtCell(c, r[c.name])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {col ? <ColumnPanel key={col.name} col={col} onGone={() => setSelected(null)} onRenamed={setSelected} /> : (
        <aside className="w-64 shrink-0 border-l border-pbi-line bg-white p-4 text-xs text-pbi-mute">Click a column header to see its properties, rename it, change its type or delete it.</aside>
      )}
    </div>
  );
}

function ColumnPanel({ col, onGone, onRenamed }: { col: Column; onGone: () => void; onRenamed: (n: string) => void }) {
  const ds = useStore((s) => s.ds);
  const { saveColumn, setColumnType, deleteColumn, setUi, notify } = useStore.getState();
  const [name, setName] = useState(col.name);
  const [err, setErr] = useState<string | null>(null);
  const stats = useMemo(() => {
    const vals = ds.rows.map((r) => r[col.name]);
    const nn = vals.filter((v) => v !== null && v !== undefined);
    const nums = nn.filter((v): v is number => typeof v === 'number');
    return {
      blanks: vals.length - nn.length,
      distinct: new Set(nn).size,
      min: nums.length ? nums.reduce((a, b) => Math.min(a, b)) : null,
      max: nums.length ? nums.reduce((a, b) => Math.max(a, b)) : null,
    };
  }, [ds.rows, col.name]);
  const show = (n: number | null) => (n === null ? '—' : col.type === 'date' ? toISODate(n) : n.toLocaleString('en-US', { maximumFractionDigits: 2 }));

  const rename = () => {
    if (name.trim() === col.name) return;
    const e = saveColumn({ ...col, name: name.trim(), calc: undefined }, col.name);
    if (e) {
      setErr(e);
      setName(col.name);
    } else {
      setErr(null);
      onRenamed(name.trim());
    }
  };

  return (
    <aside aria-label="Column properties" className="w-64 shrink-0 overflow-auto border-l border-pbi-line bg-white">
      <Section title="Column">
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} disabled={!!col.calc} className={inputCls} />
        </Field>
        {err ? <div className="text-[11px] text-red-700">{err}</div> : null}
        <Field label="Data type">
          <select
            value={col.type}
            disabled={!!col.calc}
            onChange={(e) => {
              setColumnType(col.name, e.target.value as ColType);
              notify(`${col.name} is now ${e.target.value}. Values that don't fit become blank.`);
            }}
            className={inputCls}
          >
            <option value="text">Text</option>
            <option value="number">Number</option>
            <option value="date">Date</option>
            <option value="boolean">True / False</option>
          </select>
        </Field>
        {col.calc ? (
          <>
            <div className="rounded bg-pbi-chrome p-2 font-mono text-[11px] break-words">{col.calc}</div>
            <button className={btn} onClick={() => setUi({ dialog: { kind: 'column', name: col.name } })}>
              <Pencil size={12} /> Edit formula
            </button>
          </>
        ) : null}
      </Section>
      <Section title="Profile">
        <dl className="grid grid-cols-2 gap-y-1 text-xs">
          <dt className="text-pbi-mute">Distinct</dt>
          <dd className="text-right">{stats.distinct.toLocaleString()}</dd>
          <dt className="text-pbi-mute">Blank</dt>
          <dd className="text-right">{stats.blanks.toLocaleString()}</dd>
          {col.type === 'number' || col.type === 'date' ? (
            <>
              <dt className="text-pbi-mute">Min</dt>
              <dd className="text-right">{show(stats.min)}</dd>
              <dt className="text-pbi-mute">Max</dt>
              <dd className="text-right">{show(stats.max)}</dd>
            </>
          ) : null}
        </dl>
      </Section>
      <div className="p-3">
        <button
          className={`${btn} text-red-700`}
          onClick={() => {
            if (confirm(`Delete column "${col.name}"? Visuals using it will lose that field.`)) {
              deleteColumn(col.name);
              onGone();
            }
          }}
        >
          <Trash2 size={12} /> Delete column
        </button>
      </div>
    </aside>
  );
}
