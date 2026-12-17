import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileLock2, Share2, X } from 'lucide-react';
import { useStore } from '../store';
import { Modal, btn, btnPrimary, inputCls } from './ui';
import { ShareError, buildShare, encodeShare, planShare, shareFileName, type ShareData, type ShareOptions } from '../engine/share';
import { downloadText } from '../engine/storage';
import type { Cell } from '../types';

const PRESETS_KEY = 'bi-studio:share-presets:v1';
type Preset = { name: string; opts: Omit<ShareOptions, 'label'> };

function loadPresets(reportId: string): Preset[] {
  try {
    const all = JSON.parse(localStorage.getItem(PRESETS_KEY) ?? '{}') as Record<string, Preset[]>;
    return Array.isArray(all[reportId]) ? all[reportId] : [];
  } catch {
    return [];
  }
}
function savePresets(reportId: string, list: Preset[]) {
  try {
    const all = JSON.parse(localStorage.getItem(PRESETS_KEY) ?? '{}') as Record<string, Preset[]>;
    all[reportId] = list;
    localStorage.setItem(PRESETS_KEY, JSON.stringify(all));
  } catch {
    /* private mode or full: presets are a convenience */
  }
}

const MAX_VALUES = 300;
const MODES: { id: ShareData; title: string; text: string }[] = [
  { id: 'full', title: 'Interactive, all the data', text: 'They can click, filter and slice. Every row of the columns the pages use is in the file.' },
  { id: 'rows', title: 'Interactive, only some rows', text: 'Same, but only the rows you choose (for example one region). The other rows are not in the file at all.' },
  { id: 'summary', title: 'Summary only, no data', text: 'The charts exactly as they look now. No rows in the file, so nothing can be dug out of it. Slicers and clicking do not work.' },
];

export function ShareDialog() {
  const close = useCallback(() => useStore.getState().setUi({ share: false }), []);
  const report = useStore((s) => s.report);
  const ds = useStore((s) => s.ds);
  const [label, setLabel] = useState('');
  const [pageIds, setPageIds] = useState<string[]>(() => report.pages.map((p) => p.id));
  const [data, setData] = useState<ShareData>('full');
  const [rowField, setRowField] = useState('');
  const [rowValues, setRowValues] = useState<Cell[]>([]);
  const [onlyUsedColumns, setOnlyUsed] = useState(true);
  const [allowCopy, setAllowCopy] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [presets, setPresets] = useState<Preset[]>(() => loadPresets(report.id));
  const [q, setQ] = useState('');

  useEffect(() => setPresets(loadPresets(report.id)), [report.id]);

  const pickable = useMemo(() => ds.columns.filter((c) => c.type === 'text' || c.type === 'boolean'), [ds]);
  // distinct values (with counts) of the chosen column; computed only when asked for
  const values = useMemo(() => {
    if (data !== 'rows' || !rowField) return null;
    const m = new Map<Cell, number>();
    for (const r of ds.rows) {
      const v = r[rowField] ?? null;
      if (v === null) continue;
      m.set(v, (m.get(v) ?? 0) + 1);
      if (m.size > MAX_VALUES) return 'too many' as const;
    }
    return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true }));
  }, [data, rowField, ds]);

  const opts: ShareOptions = { label, pageIds, data, rowField: rowField || undefined, rowValues, onlyUsedColumns, allowCopy };
  const plan = useMemo(() => {
    try {
      return { ok: planShare(report, ds, opts) };
    } catch (e) {
      return { err: e instanceof ShareError ? e.message : 'Cannot build this share.' };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, ds, pageIds, data, rowField, rowValues, onlyUsedColumns]);

  const pwProblem = pw ? (pw.length < 6 ? 'Use at least 6 characters.' : pw !== pw2 ? 'The two passwords do not match.' : '') : '';
  const canCreate = !busy && !!plan.ok && !pwProblem;

  const applyPreset = (p: Preset) => {
    const ids = new Set(report.pages.map((x) => x.id));
    setLabel(p.name);
    setPageIds(p.opts.pageIds.filter((i) => ids.has(i)).length ? p.opts.pageIds.filter((i) => ids.has(i)) : report.pages.map((x) => x.id));
    setData(p.opts.data);
    setRowField(ds.columns.some((c) => c.name === p.opts.rowField) ? p.opts.rowField ?? '' : '');
    setRowValues(p.opts.rowValues ?? []);
    setOnlyUsed(p.opts.onlyUsedColumns);
    setAllowCopy(p.opts.allowCopy);
  };
  const rememberPreset = () => {
    const name = label.trim();
    if (!name) return;
    const { label: _l, ...rest } = opts;
    const next = [...presets.filter((p) => p.name !== name), { name, opts: rest }];
    setPresets(next);
    savePresets(report.id, next);
  };
  const dropPreset = (name: string) => {
    const next = presets.filter((p) => p.name !== name);
    setPresets(next);
    savePresets(report.id, next);
  };

  const create = async () => {
    setBusy(true);
    const { notify } = useStore.getState();
    try {
      await new Promise((r) => setTimeout(r, 30)); // let the button show "Working…" before a big file blocks the page
      const payload = buildShare(report, ds, opts);
      const text = await encodeShare(payload, pw || undefined);
      const file = shareFileName(report.name, label);
      downloadText(file, text);
      const mb = text.length / 1_048_576;
      notify(`Saved ${file} (${mb < 0.1 ? '<0.1' : mb.toFixed(1)} MB) to your downloads.${pw ? ' Send the password separately from the file.' : ''}`);
      close();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not make the file.');
    } finally {
      setBusy(false);
    }
  };

  const p = plan.ok;
  const summary = data === 'summary';
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const shown = Array.isArray(values) ? values.filter(([v]) => String(v).toLowerCase().includes(q.toLowerCase())) : [];

  return (
    <Modal title="Share a copy" onClose={close} width={720}>
      <p className="mb-3 text-xs text-pbi-mute">
        Make one file for one audience, then send it however you like. Everything is made on this computer, and nothing is uploaded. Whoever you send it to opens it in BI Studio (Open) and sees it as a view-only report. Your own report is not changed.
      </p>

      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="min-w-[14rem] flex-1">
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">Who is it for?</span>
          <input className={inputCls} placeholder="e.g. Finance team, Sales – Luzon" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Who is it for" />
        </label>
        <button className={btn} disabled={!label.trim()} onClick={rememberPreset} title="Keep these choices so you can make the same kind of file again in one click">
          Remember these settings
        </button>
      </div>
      {presets.length ? (
        <div className="mb-3 flex flex-wrap items-center gap-1.5" aria-label="Saved audiences">
          <span className="text-[11px] text-pbi-mute">Saved audiences:</span>
          {presets.map((pr) => (
            <span key={pr.name} className="inline-flex items-center overflow-hidden rounded-full border border-pbi-line text-xs">
              <button className="px-2.5 py-1 hover:bg-pbi-chrome" onClick={() => applyPreset(pr)}>
                {pr.name}
              </button>
              <button className="px-1.5 py-1 text-pbi-mute hover:bg-pbi-chrome" aria-label={`Forget ${pr.name}`} onClick={() => dropPreset(pr.name)}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <fieldset className="mb-3 rounded border border-pbi-line p-3">
        <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">1. Which pages</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {report.pages.map((pg) => (
            <label key={pg.id} className="flex cursor-pointer items-center gap-2 text-xs">
              <input type="checkbox" className="h-4 w-4 accent-pbi-ink" checked={pageIds.includes(pg.id)} onChange={() => setPageIds((l) => toggle(l, pg.id))} />
              {pg.name} <span className="text-pbi-mute">({pg.visuals.length})</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="mb-3 rounded border border-pbi-line p-3">
        <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">2. What data goes in the file</legend>
        <div className="space-y-2">
          {MODES.map((m) => (
            <label key={m.id} className={`flex cursor-pointer items-start gap-2 rounded border p-2 text-xs ${data === m.id ? 'border-pbi-ink bg-pbi-yellow/20' : 'border-pbi-line'}`}>
              <input type="radio" name="share-data" className="mt-0.5 accent-pbi-ink" checked={data === m.id} onChange={() => setData(m.id)} />
              <span>
                <span className="font-semibold">{m.title}</span>
                <span className="block text-pbi-mute">{m.text}</span>
              </span>
            </label>
          ))}
        </div>
        {data === 'rows' ? (
          <div className="mt-3 rounded bg-pbi-chrome p-2.5">
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">Keep only rows where…</span>
              <select
                aria-label="Column that decides the rows"
                className={inputCls}
                value={rowField}
                onChange={(e) => {
                  setRowField(e.target.value);
                  setRowValues([]);
                  setQ('');
                }}
              >
                <option value="">Choose a column</option>
                {pickable.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {values === 'too many' ? (
              <p className="mt-2 text-xs text-red-700">That column has more than {MAX_VALUES} different values. Pick a column with fewer (a region or a category works well).</p>
            ) : Array.isArray(values) ? (
              <div className="mt-2">
                {values.length > 12 ? <input aria-label="Search values" className={`${inputCls} mb-1.5`} placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} /> : null}
                <div className="max-h-40 space-y-0.5 overflow-auto rounded border border-pbi-line bg-white p-1.5" role="group" aria-label="Values to keep">
                  {shown.map(([v, n]) => (
                    <label key={String(v)} className="flex cursor-pointer items-center gap-2 px-1 py-0.5 text-xs hover:bg-pbi-chrome">
                      <input type="checkbox" className="h-4 w-4 accent-pbi-ink" checked={rowValues.includes(v)} onChange={() => setRowValues((l) => toggle(l, v))} />
                      <span className="flex-1">{String(v)}</span>
                      <span className="text-pbi-mute">{n.toLocaleString()}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        {!summary ? (
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs">
            <input type="checkbox" className="h-4 w-4 accent-pbi-ink" checked={onlyUsedColumns} onChange={(e) => setOnlyUsed(e.target.checked)} />
            Leave out columns the chosen pages do not use
          </label>
        ) : null}
      </fieldset>

      <fieldset className="mb-3 rounded border border-pbi-line p-3">
        <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">3. Protection</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <input type="password" autoComplete="new-password" aria-label="Password (optional)" className={inputCls} placeholder="Password (optional)" value={pw} onChange={(e) => setPw(e.target.value)} />
          <input type="password" autoComplete="new-password" aria-label="Repeat the password" className={inputCls} placeholder="Repeat the password" value={pw2} onChange={(e) => setPw2(e.target.value)} disabled={!pw} />
        </div>
        {pwProblem ? <p className="mt-1 text-xs text-red-700">{pwProblem}</p> : null}
        <p className="mt-1.5 text-[11px] text-pbi-mute">
          With a password the whole file is locked with AES-256 encryption, so even the report name and column names are hidden. There is no way to recover a lost password, so keep it somewhere safe and send it separately from the file.
        </p>
        {!summary ? (
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs">
            <input type="checkbox" className="h-4 w-4 accent-pbi-ink" checked={allowCopy} onChange={(e) => setAllowCopy(e.target.checked)} />
            Let them make their own editable copy
          </label>
        ) : null}
      </fieldset>

      <div className="mb-3 rounded border border-pbi-line bg-pbi-chrome p-2.5 text-xs" aria-live="polite" data-testid="share-plan">
        <div className="mb-1 font-semibold">What leaves your computer</div>
        {p ? (
          <ul className="list-inside list-disc space-y-0.5">
            <li>
              {p.pages.length} of {report.pages.length} {report.pages.length === 1 ? 'page' : 'pages'} ({p.visuals} visuals), {p.measures.length} measures
            </li>
            {summary ? (
              <li>No rows and no columns, only the finished results of the charts</li>
            ) : (
              <li>
                {p.rows.length.toLocaleString()} of {p.totalRows.toLocaleString()} rows, {p.columns.length} of {p.totalColumns} columns
                {p.columns.length ? <span className="text-pbi-mute"> ({p.columns.map((c) => c.name).join(', ')})</span> : null}
              </li>
            )}
            <li>{pw ? 'Locked with your password' : 'No password: anyone who gets the file can open it'}</li>
          </ul>
        ) : (
          <p className="text-red-700">{plan.err}</p>
        )}
        {p && !summary && !pw ? (
          <p className="mt-1.5 flex items-start gap-1.5 text-amber-800">
            <FileLock2 size={13} className="mt-0.5 shrink-0" />
            “View only” is a courtesy: someone technical can read every row that is in this file. To share without the rows, choose Summary only. To keep it private in transit, add a password.
          </p>
        ) : null}
      </div>

      <div className="flex justify-end gap-2">
        <button className={btn} onClick={close}>
          Cancel
        </button>
        <button className={btnPrimary} disabled={!canCreate} onClick={() => void create()}>
          <Share2 size={13} /> {busy ? 'Working…' : 'Create file'}
        </button>
      </div>
    </Modal>
  );
}
