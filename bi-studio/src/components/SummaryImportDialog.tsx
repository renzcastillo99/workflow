import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers, Loader2 } from 'lucide-react';
import { useSummary } from '../summaryStore';
import { useStore } from '../store';
import { Modal, btn, btnPrimary } from './ui';
import { MAX_GROUPS, STEP_LABEL, SummaryError, delimiterFor, readProposal, sampleGroups, summarize, type ColPlan, type Proposal, type Progress, type Role } from '../engine/summarize';
import { BIG_FILE_BYTES, importFile } from '../engine/importers';
import type { Grain } from '../types';

const ROLE_LABEL: Record<Role, string> = { group: 'Group by', sum: 'Add up', skip: 'Leave out' };
const STEPS: Grain[] = ['day', 'month', 'quarter', 'year'];
const mb = (n: number) => `${(n / 1024 / 1024).toLocaleString('en-US', { maximumFractionDigits: n > 1e9 ? 0 : 1 })} MB`;
const secs = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

export function SummaryImportDialog({ confirmReplace }: { confirmReplace: () => boolean }) {
  const file = useSummary((s) => s.file)!;
  const reason = useSummary((s) => s.reason);
  const [prop, setProp] = useState<Proposal | null>(null);
  const [plan, setPlan] = useState<ColPlan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [started, setStarted] = useState(0);
  const [now, setNow] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const running = progress !== null;

  const close = useCallback(() => {
    abort.current?.abort();
    useSummary.getState().close();
  }, []);

  useEffect(() => {
    let live = true;
    readProposal(file).then(
      (p) => live && (setProp(p), setPlan(p.plan)),
      (e) => live && setError(e instanceof Error ? e.message : 'Could not read that file.'),
    );
    return () => {
      live = false;
    };
  }, [file]);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [running]);

  const probe = useMemo(() => (prop ? sampleGroups(prop, plan) : null), [prop, plan]);
  const groups = probe?.groups ?? null;
  const estRows = prop ? Math.round(file.size / Math.max(1, prop.bytesPerRow)) : 0;
  const sampleN = prop?.sample.length ?? 0;
  // still making a new group for three of every four records late in the sample: an ID-like column is in the grouping
  const crowded = probe !== null && sampleN >= 1000 && probe.newRate > 0.75;
  const noChoice = !plan.some((p) => p.role === 'group' || p.role === 'sum');
  const noTotals = plan.length > 0 && !plan.some((p) => p.role === 'sum');

  const set = (i: number, patch: Partial<ColPlan>) => setPlan((pl) => pl.map((p, k) => (k === i ? { ...p, ...patch } : p)));

  const go = async () => {
    if (!prop || !confirmReplace()) return;
    setError(null);
    const ac = new AbortController();
    abort.current = ac;
    setStarted(Date.now());
    setNow(Date.now());
    setProgress({ rows: 0, groups: 0, done: 0 });
    try {
      const name = file.name.replace(/\.[^.]+$/, '') || 'Data';
      const { dataset, unparsed } = await summarize(file, plan, { name, fileName: file.name, delimiter: delimiterFor(file.name), onProgress: setProgress, signal: ac.signal });
      useSummary.getState().close();
      useStore.getState().newFromDataset(dataset);
      const bad = [...unparsed.entries()].filter(([, n]) => n > 0);
      useStore.getState().notify(
        `Summarised ${dataset.rollup!.sourceRows.toLocaleString()} records into ${dataset.rows.length.toLocaleString()} rows.` +
          (bad.length ? ` Some values in ${bad.map(([c, n]) => `${c} (${n.toLocaleString()})`).join(', ')} were not numbers and were left out of the totals.` : ''),
      );
    } catch (e) {
      if (abort.current !== ac) return;
      setProgress(null);
      setError(e instanceof SummaryError || e instanceof Error ? e.message : 'Could not read that file.');
    }
  };

  const loadAll = async () => {
    setError(null);
    setProgress({ rows: 0, groups: 0, done: 0 });
    try {
      const ds = await importFile(file);
      if (!confirmReplace()) return setProgress(null);
      useSummary.getState().close();
      useStore.getState().newFromDataset(ds);
    } catch (e) {
      setProgress(null);
      setError(e instanceof Error ? e.message : 'Could not read that file.');
    }
  };

  const elapsed = running ? now - started : 0;
  const eta = progress && progress.done > 0.03 && elapsed > 2000 ? (elapsed / progress.done) * (1 - progress.done) : null;

  return (
    <Modal title={`Summarise a big file · ${file.name}`} onClose={close} width={860}>
      {reason ? (
        <div role="note" className="mb-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {reason}
        </div>
      ) : null}
      <p className="mb-3 text-xs text-pbi-mute">
        This file ({mb(file.size)}) is read once, in this tab; nothing is uploaded. Instead of keeping every record, BI Studio keeps <b>one row for each combination of the “Group by” columns</b>, with the totals of the “Add up” columns. Totals, averages, minimums, maximums and counts stay exact for any grouping coarser than the one you pick here.
        What you give up: single records (no median, no distinct count of a number, no filtering by a total).
      </p>

      {!prop && !error ? (
        <div className="flex items-center gap-2 py-6 text-xs text-pbi-mute">
          <Loader2 size={14} className="animate-spin" /> Looking at the first rows…
        </div>
      ) : null}

      {prop ? (
        <>
          <div className="max-h-[320px] overflow-auto rounded border border-pbi-line">
            <table className="w-full text-xs" aria-label="Columns">
              <thead className="sticky top-0 bg-pbi-chrome">
                <tr>
                  <th className="px-2 py-1 text-left font-semibold">Column</th>
                  <th className="px-2 py-1 text-left font-semibold">Looks like</th>
                  <th className="px-2 py-1 text-left font-semibold">Example</th>
                  <th className="px-2 py-1 text-left font-semibold">What to do with it</th>
                  <th className="px-2 py-1 text-left font-semibold">Date step</th>
                </tr>
              </thead>
              <tbody>
                {plan.map((p, i) => (
                  <tr key={i} className="border-t border-pbi-line">
                    <td className="whitespace-nowrap px-2 py-1 font-medium">{p.name}</td>
                    <td className="px-2 py-1 text-pbi-mute">{p.type}</td>
                    <td className="max-w-[160px] truncate px-2 py-1 text-pbi-mute">{prop.sample.find((r) => r[i])?.[i] ?? ''}</td>
                    <td className="px-2 py-1">
                      <select
                        aria-label={`What to do with ${p.name}`}
                        value={p.role}
                        disabled={running}
                        onChange={(e) => set(i, { role: e.target.value as Role })}
                        className="rounded border border-pbi-line bg-white px-1.5 py-1 text-xs"
                      >
                        {(['group', ...(p.type === 'number' ? ['sum'] : []), 'skip'] as Role[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-1">
                      {p.type === 'date' && p.role === 'group' ? (
                        <select aria-label={`Date step for ${p.name}`} value={p.step ?? 'month'} disabled={running} onChange={(e) => set(i, { step: e.target.value as Grain })} className="rounded border border-pbi-line bg-white px-1.5 py-1 text-xs">
                          {STEPS.map((s) => (
                            <option key={s} value={s}>
                              {STEP_LABEL[s]}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-2 space-y-1 text-xs text-pbi-mute" aria-live="polite">
            <div>
              About {estRows.toLocaleString()} records (estimated from the file size). The first {sampleN.toLocaleString()} already make {groups === null ? '–' : groups.toLocaleString()} different groups; the limit is {MAX_GROUPS.toLocaleString()}.
            </div>
            {crowded ? (
              <div role="alert" className="rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-amber-900">
                Almost every record is its own group, so this would not shrink the data much and may hit the limit. Leave out ID-like or free-text columns, or choose a coarser date step (Month or Year).
              </div>
            ) : null}
            {noTotals && !noChoice ? <div>No “Add up” column chosen: the dashboard will count records.</div> : null}
          </div>
        </>
      ) : null}

      {running ? (
        <div className="mt-3" role="status" aria-label="Progress">
          <div className="h-2 overflow-hidden rounded bg-pbi-chrome">
            <div className="h-full bg-pbi-accent transition-[width]" style={{ width: `${Math.round(progress.done * 100)}%` }} />
          </div>
          <div className="mt-1 text-[11px] text-pbi-mute">
            {Math.round(progress.done * 100)}% · {progress.rows.toLocaleString()} records read · {progress.groups.toLocaleString()} groups · {secs(elapsed)}
            {eta !== null ? ` · about ${secs(eta)} left` : ''}
          </div>
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="mt-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button className={btnPrimary} disabled={!prop || running || noChoice} onClick={() => void go()}>
          <Layers size={13} /> {running ? 'Summarising…' : 'Summarise and build dashboard'}
        </button>
        <button className={btn} onClick={close}>
          {running ? 'Cancel' : 'Close'}
        </button>
        {file.size <= BIG_FILE_BYTES * 4 && !running ? (
          <button className={`${btn} ml-auto`} onClick={() => void loadAll()} title="Read every record instead (limited to 1,000,000 rows)">
            Load every row instead
          </button>
        ) : null}
      </div>
    </Modal>
  );
}
