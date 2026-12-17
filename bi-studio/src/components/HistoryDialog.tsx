import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bookmark, Clock, History, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import { Modal, btn, btnPrimary, inputCls } from './ui';
import { VERSIONS_CHANGED, deleteVersion, describeChange, hashDataset, hashReport, listVersions, renameVersion, statsOf, type VersionMeta } from '../engine/versions';
import { restoreVersion, saveNamedVersion } from '../versioning';

function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function HistoryDialog() {
  const close = useCallback(() => useStore.getState().setUi({ history: false }), []);
  const report = useStore((s) => s.report);
  const ds = useStore((s) => s.ds);
  const [versions, setVersions] = useState<VersionMeta[] | null>(null);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const now = Date.now();

  const refresh = useCallback(async () => setVersions(await listVersions()), []);
  useEffect(() => {
    void refresh();
    // a version saved in the background (e.g. the copy taken just before an import) shows up without reopening
    window.addEventListener(VERSIONS_CHANGED, refresh);
    return () => window.removeEventListener(VERSIONS_CHANGED, refresh);
  }, [refresh]);

  const current = useMemo(() => statsOf(report, ds), [report, ds]);
  const nowHash = useMemo(() => `${hashReport(report)}|${hashDataset(ds)}`, [report, ds]);

  const save = async () => {
    setBusy(true);
    await saveNamedVersion(name);
    setName('');
    await refresh();
    setBusy(false);
  };
  const restore = async (v: VersionMeta) => {
    setBusy(true);
    const ok = await restoreVersion(v.id);
    setBusy(false);
    if (ok) close();
  };

  return (
    <Modal title="Version history" onClose={close} width={640}>
      <p className="mb-3 text-xs text-pbi-mute">
        Versions are kept in this browser, with the data they were built on. Restoring never throws anything away: your current report is saved
        first, so you can always come back to it here.
      </p>
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input aria-label="Version name" className={inputCls} placeholder="Name this version, e.g. “Sent to the board”" value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit" className={`${btnPrimary} shrink-0 whitespace-nowrap`} disabled={busy}>
          <Bookmark size={13} /> Save version
        </button>
      </form>

      {versions === null ? (
        <div className="py-6 text-center text-xs text-pbi-mute">Loading…</div>
      ) : versions.length === 0 ? (
        <div className="rounded border border-dashed border-pbi-line py-8 text-center text-xs text-pbi-mute">
          <History className="mx-auto mb-2" size={20} />
          No versions yet. Save one above. BI Studio also saves one automatically every few minutes of editing, and before it replaces your report.
        </div>
      ) : (
        <ul className="divide-y divide-pbi-line rounded border border-pbi-line" aria-label="Saved versions">
          {versions.map((v) => {
            const same = `${v.hash}|${v.dsKey}` === nowHash;
            const change = describeChange(current, v.stats);
            return (
              <li key={v.id} className="flex items-start gap-3 px-3 py-2.5" data-testid="version-row">
                <span className={`mt-0.5 ${v.kind === 'manual' ? 'text-pbi-ink' : 'text-pbi-mute'}`} title={v.kind === 'manual' ? 'Saved by you' : 'Saved automatically'}>
                  {v.kind === 'manual' ? <Bookmark size={15} /> : <Clock size={15} />}
                </span>
                <div className="min-w-0 flex-1">
                  {editing === v.id ? (
                    <form
                      className="flex gap-1"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (draft.trim()) await renameVersion(v.id, draft.trim());
                        setEditing(null);
                        await refresh();
                      }}
                    >
                      <input autoFocus aria-label="New name" className={inputCls} value={draft} onChange={(e) => setDraft(e.target.value)} />
                      <button className={btn} type="submit">
                        Save
                      </button>
                    </form>
                  ) : (
                    <div className="truncate text-xs font-semibold">{v.name}</div>
                  )}
                  <div className="mt-0.5 text-[11px] text-pbi-mute" title={new Date(v.at).toLocaleString()}>
                    {ago(v.at, now)} · {v.stats.pages} {v.stats.pages === 1 ? 'page' : 'pages'} · {v.stats.visuals} visuals · {v.stats.measures} measures · {v.stats.rows.toLocaleString()} rows
                  </div>
                  <div className="mt-0.5 text-[11px] text-pbi-mute">
                    {same ? 'Identical to what you have now' : change ? `Restoring changes: ${change}` : 'Same size as now; the layout or formatting differs'}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button className={btn} disabled={busy} onClick={() => void restore(v)} aria-label={`Restore ${v.name}`}>
                    <RotateCcw size={12} /> Restore
                  </button>
                  <button
                    className={btn}
                    aria-label={`Rename ${v.name}`}
                    title="Rename (keeps this version for good)"
                    onClick={() => {
                      setEditing(v.id);
                      setDraft(v.name);
                    }}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    className={btn}
                    aria-label={`Delete ${v.name}`}
                    title="Delete this version"
                    onClick={async () => {
                      if (!confirm(`Delete “${v.name}”? This cannot be undone.`)) return;
                      await deleteVersion(v.id);
                      await refresh();
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
