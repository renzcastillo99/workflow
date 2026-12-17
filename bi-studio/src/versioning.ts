import { useStore } from './store';
import { hashDataset, hashReport, hasContent, loadVersion, saveVersion, type VersionMeta } from './engine/versions';

/** Save the current report as a named version ("Before the board meeting"). */
export async function saveNamedVersion(name: string): Promise<VersionMeta | null> {
  const { report, ds, notify } = useStore.getState();
  try {
    const v = await saveVersion({ report, ds, name: name.trim() || defaultName(), kind: 'manual' });
    if (v) notify(`Saved version “${v.name}”.`);
    return v;
  } catch {
    notify('Could not save the version. The browser may be out of storage space.');
    return null;
  }
}

function defaultName(): string {
  return `Version of ${new Date().toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}

/**
 * Go back to a saved version. The current state is saved first (as an automatic version), so a restore
 * can always be reversed from the same dialog. When the data has not changed the restore is also a
 * normal undo step.
 */
export async function restoreVersion(id: string): Promise<boolean> {
  const s = useStore.getState();
  const v = await loadVersion(id);
  if (!v) {
    s.notify('That version could not be read, so nothing was changed.');
    return false;
  }
  try {
    if (hasContent(s.report)) {
      await saveVersion({ report: s.report, ds: s.ds, name: `Before restoring “${v.meta.name}”`, kind: 'auto' });
    }
  } catch {
    if (!confirm('The current report could not be saved to history first, so this restore cannot be reversed.\n\nRestore anyway?')) return false;
  }
  if (hashDataset(s.ds) === v.meta.dsKey) s.restoreReport(v.report);
  else s.loadAll(v.ds, v.report, false);
  s.notify(`Restored “${v.meta.name}”. What you had before is still in History.`);
  return true;
}

const AUTO_EVERY_MS = 4 * 60_000;

/** Quietly keep a safety net: an automatic version every few minutes of editing, and when the tab is hidden. */
export function startAutoVersions(): void {
  let lastReport = '';
  let lastDs = '';
  let lastAt = 0;
  const tick = (force: boolean) => {
    const s = useStore.getState();
    if (!s.ready || s.viewing || !hasContent(s.report)) return;
    const r = hashReport(s.report);
    const d = hashDataset(s.ds);
    if (r === lastReport && d === lastDs) return;
    if (!force && Date.now() - lastAt < AUTO_EVERY_MS) return;
    lastReport = r;
    lastDs = d;
    lastAt = Date.now();
    void saveVersion({ report: s.report, ds: s.ds, name: 'Autosave', kind: 'auto' }).catch(() => undefined);
  };
  // the first look at a report is the baseline, not a change worth saving
  const s0 = useStore.getState();
  lastReport = hashReport(s0.report);
  lastDs = hashDataset(s0.ds);
  lastAt = Date.now();
  setInterval(() => tick(false), 60_000);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && tick(true));
}
