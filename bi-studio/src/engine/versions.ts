import type { Dataset, Report } from '../types';
import { openDb } from './storage';
import { uid } from './util';

/**
 * Version history. A version is a saved copy of the report (pages, visuals, measures, filters, theme)
 * together with the dataset it was built on. Datasets are stored once and shared by every version that
 * used them, so keeping 50 versions of one report costs one copy of the data, not fifty.
 */

export type VersionKind = 'manual' | 'auto';

export interface VersionMeta {
  id: string;
  at: number;
  name: string;
  kind: VersionKind;
  /** Fingerprint of the report JSON: two versions with the same hash are identical. */
  hash: string;
  /** Fingerprint of the dataset this version was built on. */
  dsKey: string;
  stats: Stats;
}
export interface Stats {
  pages: number;
  visuals: number;
  measures: number;
  filters: number;
  rows: number;
  columns: number;
  dataset: string;
}
interface VersionRecord extends VersionMeta {
  report: Report;
}

export const MAX_AUTO = 30;

// ---- fingerprints -------------------------------------------------------------------------------------

/** cyrb53: a fast, well-spread 53-bit string hash. Not cryptographic; used to tell versions apart. */
function cyrb53(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function hashReport(r: Report): string {
  return cyrb53(JSON.stringify(r));
}

const dsKeys = new WeakMap<Dataset, string>();
/** Fingerprint of the whole dataset (schema, every cell). Cached per dataset object. */
export function hashDataset(ds: Dataset): string {
  const hit = dsKeys.get(ds);
  if (hit) return hit;
  let h = cyrb53(JSON.stringify([ds.name, ds.columns, ds.rows.length]));
  const names = ds.columns.map((c) => c.name);
  // fold every row in, in chunks, so a 250k-row table does not build one giant string
  for (let i = 0; i < ds.rows.length; i += 2000) {
    const chunk = ds.rows.slice(i, i + 2000).map((r) => names.map((n) => r[n]));
    h = cyrb53(JSON.stringify(chunk), parseInt(h.slice(0, 6), 36));
  }
  dsKeys.set(ds, h);
  return h;
}

export function statsOf(report: Report, ds: Dataset): Stats {
  const visuals = report.pages.reduce((n, p) => n + p.visuals.length, 0);
  const filters = report.filters.length + report.pages.reduce((n, p) => n + p.filters.length, 0);
  return {
    pages: report.pages.length,
    visuals,
    measures: report.measures.length,
    filters,
    rows: ds.rows.length,
    columns: ds.columns.length,
    dataset: ds.name,
  };
}

/** A report with nothing on it is not worth keeping a version of. */
export function hasContent(r: Report): boolean {
  return r.pages.some((p) => p.visuals.length > 0) || r.measures.length > 0;
}

/** "+2 visuals · −1 page" describing what changed from `from` to `to`; null when nothing differs. */
export function describeChange(from: Stats, to: Stats): string | null {
  const parts: string[] = [];
  const add = (a: number, b: number, one: string, many: string) => {
    const d = b - a;
    if (d !== 0) parts.push(`${d > 0 ? '+' : '−'}${Math.abs(d)} ${Math.abs(d) === 1 ? one : many}`);
  };
  add(from.pages, to.pages, 'page', 'pages');
  add(from.visuals, to.visuals, 'visual', 'visuals');
  add(from.measures, to.measures, 'measure', 'measures');
  add(from.filters, to.filters, 'filter', 'filters');
  if (from.rows !== to.rows || from.columns !== to.columns || from.dataset !== to.dataset) parts.push('different data');
  return parts.length ? parts.join(' · ') : null;
}

/** Fired (on window) whenever the list of versions changes, so an open History dialog can refresh itself. */
export const VERSIONS_CHANGED = 'bistudio:versions-changed';
const changed = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(VERSIONS_CHANGED));
};

// ---- IndexedDB ----------------------------------------------------------------------------------------

function tx<T>(db: IDBDatabase, stores: string[], mode: IDBTransactionMode, fn: (t: IDBTransaction) => IDBRequest | void, pick?: (req: IDBRequest) => T): Promise<T> {
  return new Promise((res, rej) => {
    const t = db.transaction(stores, mode);
    let req: IDBRequest | void;
    try {
      req = fn(t);
    } catch (e) {
      rej(e);
      return;
    }
    t.oncomplete = () => res(pick && req ? pick(req) : (undefined as T));
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

async function withDb<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openDb();
  try {
    return await fn(db);
  } finally {
    db.close();
  }
}

const meta = ({ report: _r, ...m }: VersionRecord): VersionMeta => m;

/** Newest first. */
export async function listVersions(): Promise<VersionMeta[]> {
  try {
    return await withDb(async (db) => {
      const all = await tx<VersionRecord[]>(db, ['versions'], 'readonly', (t) => t.objectStore('versions').getAll(), (r) => r.result as VersionRecord[]);
      return all.map(meta).sort((a, b) => b.at - a.at);
    });
  } catch {
    return [];
  }
}

export interface SaveInput {
  report: Report;
  ds: Dataset;
  name: string;
  kind: VersionKind;
}

/**
 * Save a version. Returns null when it was skipped because the newest version is already identical
 * (automatic saves only: a name the person typed is always kept).
 */
export async function saveVersion(input: SaveInput): Promise<VersionMeta | null> {
  const { report, ds, name, kind } = input;
  const hash = hashReport(report);
  const dsKey = hashDataset(ds);
  return withDb(async (db) => {
    const all = await tx<VersionRecord[]>(db, ['versions'], 'readonly', (t) => t.objectStore('versions').getAll(), (r) => r.result as VersionRecord[]);
    const newest = all.reduce<VersionRecord | null>((m, v) => (!m || v.at > m.at ? v : m), null);
    if (kind === 'auto' && newest && newest.hash === hash && newest.dsKey === dsKey) return null;
    const rec: VersionRecord = {
      id: uid('ver'),
      // keep timestamps strictly increasing so "newest" is unambiguous even within one millisecond
      at: Math.max(Date.now(), (newest?.at ?? 0) + 1),
      name,
      kind,
      hash,
      dsKey,
      stats: statsOf(report, ds),
      report: JSON.parse(JSON.stringify(report)) as Report,
    };
    const haveDs = await tx<boolean>(db, ['datasets'], 'readonly', (t) => t.objectStore('datasets').count(IDBKeyRange.only(dsKey)), (r) => (r.result as number) > 0);
    await tx<void>(db, ['versions', 'datasets'], 'readwrite', (t) => {
      if (!haveDs) t.objectStore('datasets').put(ds, dsKey);
      t.objectStore('versions').put(rec);
    });
    await prune(db);
    changed();
    return meta(rec);
  });
}

/** Drop the oldest automatic versions past the cap (named versions are never dropped), then data nothing refers to any more. */
async function prune(db: IDBDatabase): Promise<void> {
  const all = (await tx<VersionRecord[]>(db, ['versions'], 'readonly', (t) => t.objectStore('versions').getAll(), (r) => r.result as VersionRecord[])).sort((a, b) => b.at - a.at);
  const drop = new Set<string>();
  all.filter((v) => v.kind === 'auto').slice(MAX_AUTO).forEach((v) => drop.add(v.id));
  const keep = all.filter((v) => !drop.has(v.id));
  const used = new Set(keep.map((v) => v.dsKey));
  const dsKeysInDb = await tx<IDBValidKey[]>(db, ['datasets'], 'readonly', (t) => t.objectStore('datasets').getAllKeys(), (r) => r.result as IDBValidKey[]);
  const orphans = dsKeysInDb.filter((k) => !used.has(String(k)));
  if (!drop.size && !orphans.length) return;
  await tx<void>(db, ['versions', 'datasets'], 'readwrite', (t) => {
    drop.forEach((id) => t.objectStore('versions').delete(id));
    orphans.forEach((k) => t.objectStore('datasets').delete(k));
  });
}

export async function loadVersion(id: string): Promise<{ meta: VersionMeta; report: Report; ds: Dataset } | null> {
  try {
    return await withDb(async (db) => {
      const rec = await tx<VersionRecord | undefined>(db, ['versions'], 'readonly', (t) => t.objectStore('versions').get(id), (r) => r.result as VersionRecord | undefined);
      if (!rec) return null;
      const ds = await tx<Dataset | undefined>(db, ['datasets'], 'readonly', (t) => t.objectStore('datasets').get(rec.dsKey), (r) => r.result as Dataset | undefined);
      if (!ds) return null;
      return { meta: meta(rec), report: rec.report, ds };
    });
  } catch {
    return null;
  }
}

export async function renameVersion(id: string, name: string): Promise<void> {
  await withDb(async (db) => {
    const rec = await tx<VersionRecord | undefined>(db, ['versions'], 'readonly', (t) => t.objectStore('versions').get(id), (r) => r.result as VersionRecord | undefined);
    if (!rec) return;
    // naming an automatic version means "keep this one": it becomes a manual version
    await tx<void>(db, ['versions'], 'readwrite', (t) => void t.objectStore('versions').put({ ...rec, name, kind: 'manual' }));
    changed();
  });
}

export async function deleteVersion(id: string): Promise<void> {
  await withDb(async (db) => {
    await tx<void>(db, ['versions'], 'readwrite', (t) => void t.objectStore('versions').delete(id));
    await prune(db);
    changed();
  });
}
