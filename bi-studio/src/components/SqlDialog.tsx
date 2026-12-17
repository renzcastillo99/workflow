import { useCallback, useMemo, useState } from 'react';
import { Database, Play, Table2 } from 'lucide-react';
import { useSql } from '../sqlStore';
import { useStore } from '../store';
import { Modal, btn, btnPrimary } from './ui';
import { suggestJoins, queryToDataset, type QueryResult } from '../engine/sql';
import { MAX_ROWS } from '../engine/importers';

const PREVIEW_ROWS = 50;

function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  return typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6)) : String(v);
}

export function SqlDialog({ confirmReplace }: { confirmReplace: () => boolean }) {
  const session = useSql((s) => s.session)!;
  const close = useCallback(() => useSql.getState().close(), []);
  const joins = useMemo(() => suggestJoins(session.tables), [session]);
  const first = session.tables[0];
  const [query, setQuery] = useState(first ? `SELECT * FROM "${first.name}"` : '');
  const [preview, setPreview] = useState<QueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = () => {
    setError(null);
    try {
      setPreview(session.run(query, PREVIEW_ROWS));
    } catch (e) {
      setPreview(null);
      setError(e instanceof Error ? e.message : 'The query failed.');
    }
  };

  const build = async () => {
    setError(null);
    setBusy(true);
    // let the button repaint before the (synchronous) query runs
    await new Promise((r) => setTimeout(r, 30));
    try {
      const res = session.run(query, MAX_ROWS);
      if (res.truncated) {
        throw new Error(`This query returns more than ${MAX_ROWS.toLocaleString()} rows. Filter it (WHERE), or summarise it (GROUP BY) so the report gets what it needs.`);
      }
      const single = /^\s*select\s+\*\s+from\s+"?([\w ]+)"?\s*;?\s*$/i.exec(query);
      const ds = queryToDataset(single ? `${single[1]}` : session.fileName.replace(/\.[^.]+$/, ''), res);
      if (!confirmReplace()) return;
      useStore.getState().newFromDataset(ds);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The query failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`From SQL · ${session.fileName}`} onClose={close} width={920}>
      <p className="mb-3 text-xs text-pbi-mute">
        Your file is opened inside this tab (nothing is uploaded) and is only read. Pick a table, or write a query to join and filter, then build the report from the result.
      </p>
      {session.skipped > 0 ? (
        <div className="mb-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="note">
          {session.skipped} statement{session.skipped === 1 ? ' was' : 's were'} skipped because they could not be read (for example a feature this reader does not support). The rest loaded. First problem: {session.problems[0]}
        </div>
      ) : null}
      <div className="grid grid-cols-[210px_1fr] gap-4">
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">Tables</div>
          <ul className="max-h-[300px] space-y-1 overflow-auto" aria-label="Tables">
            {session.tables.map((t) => (
              <li key={t.name}>
                <button
                  className="w-full rounded border border-pbi-line px-2 py-1.5 text-left text-xs hover:bg-pbi-chrome"
                  onClick={() => {
                    setQuery(`SELECT * FROM "${t.name}"`);
                    setPreview(null);
                    setError(null);
                  }}
                  title={t.columns.map((c) => c.name).join(', ')}
                >
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Table2 size={12} /> {t.name}
                  </span>
                  <span className="block text-[11px] text-pbi-mute">
                    {t.rows.toLocaleString()} rows · {t.columns.length} columns
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {joins.length ? (
            <>
              <div className="mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">Suggested joins</div>
              <div className="space-y-1">
                {joins.slice(0, 6).map((j) => (
                  <button
                    key={j.label}
                    className="w-full rounded border border-dashed border-pbi-line px-2 py-1.5 text-left text-xs hover:bg-pbi-chrome"
                    onClick={() => {
                      setQuery(j.query);
                      setPreview(null);
                      setError(null);
                    }}
                  >
                    {j.label}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
        <div className="min-w-0">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-pbi-mute" htmlFor="sql-query">
            Query (SELECT only)
          </label>
          <textarea
            id="sql-query"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                run();
              }
            }}
            spellCheck={false}
            rows={7}
            className="w-full rounded border border-pbi-line bg-white p-2 font-mono text-xs outline-none focus:border-pbi-accent focus:ring-1 focus:ring-pbi-accent"
          />
          <div className="mt-2 flex items-center gap-2">
            <button className={btn} onClick={run}>
              <Play size={12} /> Preview <span className="text-pbi-mute">Ctrl+Enter</span>
            </button>
            <button className={btnPrimary} disabled={busy} onClick={() => void build()}>
              <Database size={13} /> {busy ? 'Reading…' : 'Build report from this query'}
            </button>
          </div>
          {error ? (
            <div role="alert" className="mt-2 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
              {error}
            </div>
          ) : null}
          {preview ? (
            <div className="mt-3">
              <div className="mb-1 text-[11px] text-pbi-mute">
                Preview: first {preview.rows.length}
                {preview.truncated ? '+' : ''} rows
              </div>
              <div className="max-h-[260px] overflow-auto rounded border border-pbi-line">
                <table className="w-full text-xs" aria-label="Query preview">
                  <thead className="sticky top-0 bg-pbi-chrome">
                    <tr>
                      {preview.columns.map((c, i) => (
                        <th key={i} className="whitespace-nowrap px-2 py-1 text-left font-semibold">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r, i) => (
                      <tr key={i} className="border-t border-pbi-line">
                        {r.map((v, j) => (
                          <td key={j} className="whitespace-nowrap px-2 py-1">
                            {cell(v)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}
