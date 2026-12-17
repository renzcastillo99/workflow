import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { formatValue, dimLabel } from '../../engine/format';
import type { Cell, Key } from '../../types';
import type { ChartProps } from './shared';
import { Empty, Hint } from './Charts';

const MAX_ROWS = 1000;

export function TableVisual({ res, report, activeKey, onPick }: ChartProps) {
  const dims = res.spec.dims;
  const defs = res.defs;
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const columns = useMemo(
    () => [...dims.map((d) => ({ label: dimLabel(d), numeric: false })), ...defs.map((d) => ({ label: d.label, numeric: true }))],
    [dims, defs],
  );
  const rows = useMemo(() => {
    const base = res.out.groups.map((g) => ({
      key: g.keys[0] as Key,
      cells: [...g.labels, ...defs.map((d) => g.vals[d.id])] as (Cell | undefined)[],
    }));
    if (!sort) return base;
    const { col, dir } = sort;
    return [...base].sort((a, b) => {
      const x = a.cells[col];
      const y = b.cells[col];
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
      return String(x).localeCompare(String(y), undefined, { numeric: true }) * dir;
    });
  }, [res, defs, sort]);

  if (!columns.length) return <Hint text="Add fields to Columns or Values." />;
  if (!rows.length) return <Empty />;
  const shown = rows.slice(0, MAX_ROWS);
  const cur = report.currency;

  return (
    <div className="h-full overflow-auto text-xs">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 z-10 bg-white">
          <tr>
            {columns.map((c, i) => (
              <th
                key={i}
                onClick={() => setSort((s) => (s?.col === i ? (s.dir === 1 ? { col: i, dir: -1 } : null) : { col: i, dir: 1 }))}
                className={`cursor-pointer select-none whitespace-nowrap border-b border-pbi-line px-2 py-1.5 font-semibold text-pbi-ink hover:bg-pbi-chrome ${c.numeric ? 'text-right' : 'text-left'}`}
              >
                <span className="inline-flex items-center gap-1">
                  {c.label}
                  {sort?.col === i ? sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} /> : null}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, ri) => (
            <tr
              key={ri}
              onClick={() => dims.length && r.key !== null && onPick(r.key)}
              className={`${dims.length ? 'cursor-pointer' : ''} ${ri % 2 ? 'bg-[#FAF9F8]' : ''} hover:bg-[#EDF3FA] ${activeKey !== null && r.key !== activeKey ? 'opacity-40' : ''}`}
            >
              {r.cells.map((c, ci) => (
                <td key={ci} className={`whitespace-nowrap px-2 py-1 ${columns[ci].numeric ? 'text-right tabular-nums' : ''}`}>
                  {ci < dims.length ? (c === null ? '(Blank)' : String(c ?? '')) : formatValue(c, defs[ci - dims.length].fmt, cur)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {res.totals && defs.length ? (
          <tfoot className="sticky bottom-0 bg-white">
            <tr className="font-semibold">
              {columns.map((c, ci) => (
                <td key={ci} className={`whitespace-nowrap border-t border-pbi-ink/60 px-2 py-1.5 ${c.numeric ? 'text-right tabular-nums' : ''}`}>
                  {ci === 0 && dims.length ? 'Total' : ci < dims.length ? '' : formatValue(res.totals![defs[ci - dims.length].id], defs[ci - dims.length].fmt, cur)}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
      {rows.length > MAX_ROWS ? <div className="p-2 text-center text-pbi-mute">Showing first {MAX_ROWS.toLocaleString()} of {rows.length.toLocaleString()} rows</div> : null}
    </div>
  );
}
