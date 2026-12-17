import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildSampleDataset, buildSampleReport, emptyReport } from '../engine/sample';
import {
  MAX_AUTO,
  deleteVersion,
  describeChange,
  hasContent,
  hashDataset,
  hashReport,
  listVersions,
  loadVersion,
  renameVersion,
  saveVersion,
  statsOf,
} from '../engine/versions';

async function wipe() {
  await new Promise<void>((res) => {
    const r = indexedDB.deleteDatabase('bi-studio');
    r.onsuccess = r.onerror = r.onblocked = () => res();
  });
}
beforeEach(wipe);

describe('fingerprints', () => {
  it('same report hashes the same; any change hashes differently', () => {
    const a = buildSampleReport();
    const b = JSON.parse(JSON.stringify(a));
    expect(hashReport(a)).toBe(hashReport(b));
    b.pages[0].visuals[0].x += 1;
    expect(hashReport(a)).not.toBe(hashReport(b));
  });
  it('dataset hash sees a single changed cell and is stable across copies', () => {
    const ds = buildSampleDataset();
    const copy = JSON.parse(JSON.stringify(ds));
    expect(hashDataset(ds)).toBe(hashDataset(copy));
    const col = ds.columns.find((c) => c.type === 'number')!.name;
    const changed = JSON.parse(JSON.stringify(ds));
    changed.rows[ds.rows.length - 1][col] = (changed.rows[ds.rows.length - 1][col] ?? 0) + 1;
    expect(hashDataset(changed)).not.toBe(hashDataset(ds));
  });
  it('an empty report has no content worth a version', () => {
    expect(hasContent(emptyReport())).toBe(false);
    expect(hasContent(buildSampleReport())).toBe(true);
  });
});

describe('version storage', () => {
  it('saves a version and restores exactly the same report and data', async () => {
    const report = buildSampleReport();
    const ds = buildSampleDataset();
    const v = await saveVersion({ report, ds, name: 'Board copy', kind: 'manual' });
    expect(v?.name).toBe('Board copy');
    const loaded = await loadVersion(v!.id);
    expect(loaded).not.toBeNull();
    expect(hashReport(loaded!.report)).toBe(hashReport(report));
    expect(hashDataset(loaded!.ds)).toBe(hashDataset(ds));
    expect(loaded!.ds.rows.length).toBe(ds.rows.length);
  });

  it('a later edit does not leak into an older version', async () => {
    const report = buildSampleReport();
    const ds = buildSampleDataset();
    const v1 = await saveVersion({ report, ds, name: 'v1', kind: 'manual' });
    const edited = JSON.parse(JSON.stringify(report));
    edited.pages[0].visuals.pop();
    edited.name = 'Edited';
    await saveVersion({ report: edited, ds, name: 'v2', kind: 'manual' });
    const back = await loadVersion(v1!.id);
    expect(back!.report.name).toBe(report.name);
    expect(back!.report.pages[0].visuals.length).toBe(report.pages[0].visuals.length);
    const list = await listVersions();
    expect(list.map((x) => x.name)).toEqual(['v2', 'v1']); // newest first
    expect(describeChange(list[1].stats, list[0].stats)).toBe('−1 visual');
  });

  it('skips an automatic save identical to the newest version, but always keeps a named one', async () => {
    const report = buildSampleReport();
    const ds = buildSampleDataset();
    expect(await saveVersion({ report, ds, name: 'Autosave', kind: 'auto' })).not.toBeNull();
    expect(await saveVersion({ report, ds, name: 'Autosave', kind: 'auto' })).toBeNull();
    expect(await saveVersion({ report, ds, name: 'Keep me', kind: 'manual' })).not.toBeNull();
    expect((await listVersions()).length).toBe(2);
  });

  it('stores the data once for versions that share it, and drops it when the last one goes', async () => {
    const ds = buildSampleDataset();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = buildSampleReport();
      r.name = `R${i}`;
      ids.push((await saveVersion({ report: r, ds, name: `v${i}`, kind: 'manual' }))!.id);
    }
    const count = () =>
      new Promise<number>((res) => {
        const o = indexedDB.open('bi-studio');
        o.onsuccess = () => {
          const q = o.result.transaction('datasets').objectStore('datasets').count();
          q.onsuccess = () => {
            o.result.close();
            res(q.result);
          };
        };
      });
    expect(await count()).toBe(1);
    for (const id of ids) await deleteVersion(id);
    expect(await count()).toBe(0);
  });

  it('keeps different datasets apart', async () => {
    const a = buildSampleDataset();
    const b = { ...buildSampleDataset(), name: 'Other', rows: buildSampleDataset().rows.slice(0, 10) };
    const va = await saveVersion({ report: buildSampleReport(), ds: a, name: 'A', kind: 'manual' });
    const vb = await saveVersion({ report: buildSampleReport(), ds: b, name: 'B', kind: 'manual' });
    expect((await loadVersion(va!.id))!.ds.rows.length).toBe(a.rows.length);
    expect((await loadVersion(vb!.id))!.ds.rows.length).toBe(10);
    expect(statsOf(buildSampleReport(), b).rows).toBe(10);
  });

  it('prunes old automatic versions past the cap but never a named one', async () => {
    const ds = buildSampleDataset();
    const keep = await saveVersion({ report: buildSampleReport(), ds, name: 'Pinned', kind: 'manual' });
    for (let i = 0; i < MAX_AUTO + 5; i++) {
      const r = buildSampleReport();
      r.name = `auto ${i}`;
      await saveVersion({ report: r, ds, name: `Autosave ${i}`, kind: 'auto' });
    }
    const list = await listVersions();
    expect(list.filter((v) => v.kind === 'auto').length).toBe(MAX_AUTO);
    expect(list.some((v) => v.id === keep!.id)).toBe(true);
    expect(list.some((v) => v.name === 'Autosave 0')).toBe(false); // oldest went
    expect(list.some((v) => v.name === `Autosave ${MAX_AUTO + 4}`)).toBe(true); // newest stayed
  });

  it('renaming an automatic version keeps it for good', async () => {
    const ds = buildSampleDataset();
    const v = await saveVersion({ report: buildSampleReport(), ds, name: 'Autosave', kind: 'auto' });
    await renameVersion(v!.id, 'Before the audit');
    const [row] = await listVersions();
    expect(row.name).toBe('Before the audit');
    expect(row.kind).toBe('manual');
  });

  it('returns null for a version that does not exist', async () => {
    expect(await loadVersion('nope')).toBeNull();
  });
});
