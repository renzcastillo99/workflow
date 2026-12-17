import type { Cell, Column, Dataset, Filter, Measure, Page, Report, Row, Visual } from '../types';
import { makeEnv } from './expr';
import { ambientFilters } from './context';
import { queryVisual, type VisualResult } from './visualQuery';

/**
 * Sharing = making a separate file for one audience. What leaves your computer is exactly what is in
 * the file, so the real controls are what goes in (pages, rows, columns, or only the finished results)
 * and an optional password. "View only" is a convenience for the recipient, not a security boundary:
 * anybody who can open the file can read whatever rows it contains.
 */

export type ShareData = 'full' | 'rows' | 'summary';

export interface ShareOptions {
  /** Who it is for ("Finance", "Sales – Luzon"). Shown to the recipient and used in the file name. */
  label: string;
  pageIds: string[];
  data: ShareData;
  /** `rows` mode: keep only rows whose `rowField` is one of `rowValues`. */
  rowField?: string;
  rowValues?: Cell[];
  /** Leave out columns that none of the chosen pages use. Always on for `summary` (it has no rows). */
  onlyUsedColumns: boolean;
  /** Let the recipient turn the shared report into their own editable copy. Not offered for `summary`. */
  allowCopy: boolean;
}

export interface SharePayload {
  app: 'bi-studio';
  kind: 'share';
  version: 1;
  label: string;
  createdAt: number;
  mode: ShareData;
  /** Plain-English lines for the recipient: what was filtered out before they got it. */
  notes: string[];
  allowCopy: boolean;
  report: Report;
  dataset: Dataset;
  /** `summary` mode: the finished result of every chart, keyed by visual id. */
  snapshot?: Record<string, VisualResult>;
  /** Titles of visuals whose results were cut to `SNAPSHOT_MAX_GROUPS` rows. */
  truncated?: string[];
}

/** A summary table or chart keeps at most this many groups (a detail table with 40,000 lines is data, not a summary). */
export const SNAPSHOT_MAX_GROUPS = 1000;

export class ShareError extends Error {}
/** The file is password-protected and no (or no correct) password was given. */
export class ShareLockedError extends ShareError {}

// ---------- what a set of pages needs ----------

const REF = /\[([^\]]+)\]/g;
function refs(expr: string): string[] {
  const out: string[] = [];
  for (const m of expr.matchAll(REF)) out.push(m[1]);
  return out;
}
function visualFilters(v: Visual): Filter[] {
  return v.filters ?? [];
}

export interface Needs {
  columns: Set<string>;
  measures: Set<string>;
}

/** The columns and measures the given pages draw on, followed through measure formulas and calculated columns. */
export function needsOf(report: Report, ds: Dataset, pages: Page[]): Needs {
  const colNames = new Set(ds.columns.map((c) => c.name));
  const colByName = new Map(ds.columns.map((c) => [c.name, c]));
  const measByName = new Map(report.measures.map((m) => [m.name, m]));
  const measById = new Map(report.measures.map((m) => [m.id, m]));
  const columns = new Set<string>();
  const measures = new Set<string>();
  const addField = (f: string) => colNames.has(f) && columns.add(f);
  const addFilters = (fs: Filter[]) => fs.forEach((f) => addField(f.field));
  addFilters(report.filters);
  for (const p of pages) {
    addFilters(p.filters);
    for (const v of p.visuals) {
      addFilters(visualFilters(v));
      for (const list of Object.values(v.dims)) list.forEach((d) => addField(d.field));
      for (const list of Object.values(v.vals)) {
        for (const x of list) {
          if (x.field) addField(x.field);
          if (x.measure && measById.has(x.measure)) measures.add(x.measure);
        }
      }
    }
  }
  // follow formulas until nothing new turns up
  for (let grew = true; grew; ) {
    grew = false;
    const exprs: string[] = [];
    for (const id of measures) exprs.push(measById.get(id)!.expr);
    for (const c of columns) if (colByName.get(c)?.calc) exprs.push(colByName.get(c)!.calc!);
    for (const e of exprs) {
      for (const name of refs(e)) {
        if (colNames.has(name) && !columns.has(name)) {
          columns.add(name);
          grew = true;
        }
        const m = measByName.get(name);
        if (m && !measures.has(m.id)) {
          measures.add(m.id);
          grew = true;
        }
      }
    }
  }
  if (ds.rollup) {
    // totals from a summary import are stored in several columns that only work together
    for (const c of [...columns]) {
      const rm = colByName.get(c)?.rollMeasure;
      if (rm) [rm.n, rm.min, rm.max].forEach((n) => columns.add(n));
    }
    columns.add(ds.rollup.weight);
  }
  return { columns, measures };
}

// ---------- building the payload ----------

function describeFilter(f: Filter): string {
  if (f.kind === 'in') return `${f.field} = ${(f.values ?? []).join(', ')}`;
  const a = f.min ?? null;
  const b = f.max ?? null;
  if (a !== null && b !== null) return `${f.field} between ${a} and ${b}`;
  if (a !== null) return `${f.field} ≥ ${a}`;
  return `${f.field} ≤ ${b}`;
}

/** Filters that were already in force in the report (not slicers). Shown to the recipient so nothing is a surprise. */
function standingFilterNotes(report: Report, pages: Page[]): string[] {
  const notes = report.filters.map((f) => `Report filter: ${describeFilter(f)}`);
  for (const p of pages) for (const f of p.filters) notes.push(`${p.name} filter: ${describeFilter(f)}`);
  return notes;
}

export interface SharePlan {
  pages: Page[];
  rows: Row[];
  totalRows: number;
  columns: Column[];
  totalColumns: number;
  measures: Measure[];
  visuals: number;
}

export function planShare(report: Report, ds: Dataset, o: ShareOptions): SharePlan {
  const pages = report.pages.filter((p) => o.pageIds.includes(p.id));
  if (!pages.length) throw new ShareError('Choose at least one page to share.');
  const needs = needsOf(report, ds, pages);
  const measures = report.measures.filter((m) => needs.measures.has(m.id));
  const visuals = pages.reduce((n, p) => n + p.visuals.length, 0);
  if (o.data === 'summary') return { pages, rows: [], totalRows: ds.rows.length, columns: [], totalColumns: ds.columns.length, measures, visuals };

  let rows = ds.rows;
  if (o.data === 'rows') {
    if (!o.rowField || !ds.columns.some((c) => c.name === o.rowField)) throw new ShareError('Choose the column that decides which rows they get.');
    if (!o.rowValues?.length) throw new ShareError('Tick at least one value for the rows they should get.');
    const keep = new Set<Cell>(o.rowValues);
    const f = o.rowField;
    rows = ds.rows.filter((r) => keep.has(r[f] ?? null));
    if (!rows.length) throw new ShareError('No rows match that choice, so the file would be empty.');
  }
  // the column that picks the rows is kept only if the pages use it; the notes still say how rows were chosen
  const columns = o.onlyUsedColumns ? ds.columns.filter((c) => needs.columns.has(c.name)) : ds.columns;
  return { pages, rows, totalRows: ds.rows.length, columns, totalColumns: ds.columns.length, measures, visuals };
}

export function buildShare(report: Report, ds: Dataset, o: ShareOptions): SharePayload {
  const plan = planShare(report, ds, o);
  const summary = o.data === 'summary';
  const notes = standingFilterNotes(report, plan.pages);

  let outPages: Page[] = plan.pages;
  let snapshot: Record<string, VisualResult> | undefined;
  let truncated: string[] | undefined;

  if (summary) {
    // freeze every chart exactly as it looks on screen (slicer selections and filters applied, no cross-filter)
    const env = makeEnv(ds, report.measures);
    snapshot = {};
    truncated = [];
    for (const p of plan.pages) {
      const ambient = ambientFilters(report, p, env.cols, null);
      for (const v of p.visuals) {
        if (v.type === 'slicer') {
          const d = v.dims.axis?.[0];
          const f = ambient.find((x) => x.sourceId === v.id);
          if (d && f) notes.push(`${p.name}: ${describeFilter(f)}`);
          continue;
        }
        if (v.type === 'text') continue;
        const res = queryVisual(v, ds, report, env, ambient);
        if (res.out.groups.length > SNAPSHOT_MAX_GROUPS) {
          truncated.push(v.title || v.type);
          res.out = { ...res.out, groups: res.out.groups.slice(0, SNAPSHOT_MAX_GROUPS) };
        }
        snapshot[v.id] = res;
      }
    }
    // slicers cannot work without rows, so they are left out (what they had selected is in the notes)
    outPages = plan.pages.map((p) => ({ ...p, visuals: p.visuals.filter((v) => v.type !== 'slicer') }));
  } else if (o.data === 'rows' && o.rowField) {
    notes.unshift(`Only rows where ${o.rowField} is ${(o.rowValues ?? []).join(', ')} are included.`);
  }
  if (summary) notes.unshift('Summary only: this file holds the finished charts, not the underlying rows.');

  const dataset: Dataset = summary
    ? { name: ds.name, columns: [], rows: [] }
    : { name: ds.name, columns: plan.columns, rows: stripRows(plan.rows, plan.columns, plan.totalColumns), ...(ds.rollup ? { rollup: ds.rollup } : {}) };
  const out: Report = { ...report, pages: outPages, measures: plan.measures, filters: report.filters };
  return {
    app: 'bi-studio',
    kind: 'share',
    version: 1,
    label: o.label.trim() || 'Shared report',
    createdAt: Date.now(),
    mode: o.data,
    notes,
    allowCopy: summary ? false : o.allowCopy,
    report: out,
    dataset,
    snapshot,
    truncated: truncated?.length ? truncated : undefined,
  };
}

/** Rows reduced to the kept columns. Shares the original rows when every column is kept. */
function stripRows(rows: Row[], columns: Column[], total: number): Row[] {
  if (columns.length === total) return rows;
  const names = columns.map((c) => c.name);
  return rows.map((r) => {
    const o: Row = {};
    for (const n of names) o[n] = r[n] ?? null;
    return o;
  });
}

// ---------- the file: plain, or encrypted with a password ----------

const AAD = new TextEncoder().encode('bi-studio-share:1');
const ITER = 600_000;
const COMPRESS_OVER = 1_000_000;
const MODES = new Set<ShareData>(['full', 'rows', 'summary']);

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function pipe(bytes: Uint8Array, t: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(t as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function deriveKey(password: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** The text of the file to save. With a password the whole payload (name, data, everything) is scrambled with AES-256. */
export async function encodeShare(p: SharePayload, password?: string): Promise<string> {
  if (!password) {
    const json = JSON.stringify(p);
    // small files stay readable text; big ones are compressed (about 12 times smaller) so they can be emailed
    if (json.length <= COMPRESS_OVER) return `{"app":"bi-studio","kind":"share","version":1,"locked":false,"payload":${json}}`;
    const packed = await pipe(new TextEncoder().encode(json), new CompressionStream('gzip'));
    return JSON.stringify({ app: 'bi-studio', kind: 'share', version: 1, locked: false, gz: true, data: b64(packed) });
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITER);
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(p)), new CompressionStream('gzip'));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, packed as BufferSource));
  return JSON.stringify({ app: 'bi-studio', kind: 'share', version: 1, locked: true, kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), data: b64(sealed) });
}

/** Cheap look at the start of a file: is this one of ours? (A big file is not parsed just to find out.) */
export function isShareText(text: string): boolean {
  return /^\s*\{\s*"app"\s*:\s*"bi-studio"\s*,\s*"kind"\s*:\s*"share"/.test(text.slice(0, 200));
}
export function isLockedShare(text: string): boolean {
  return /"locked"\s*:\s*true/.test(text.slice(0, 300));
}

export async function decodeShare(text: string, password?: string): Promise<SharePayload> {
  let env: Record<string, unknown>;
  try {
    env = JSON.parse(text);
  } catch {
    throw new ShareError('This is not a BI Studio share file.');
  }
  if (env.app !== 'bi-studio' || env.kind !== 'share') throw new ShareError('This is not a BI Studio share file.');
  if (env.version !== 1) throw new ShareError('This share file was made by a newer version of BI Studio.');
  let payload: unknown;
  if (env.locked) {
    if (!password) throw new ShareLockedError('This file is password-protected.');
    try {
      const key = await deriveKey(password, unb64(String(env.salt)), Number(env.iter) || ITER);
      const packed = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(String(env.iv)) as BufferSource, additionalData: AAD }, key, unb64(String(env.data)) as BufferSource));
      payload = JSON.parse(new TextDecoder().decode(await pipe(packed, new DecompressionStream('gzip'))));
    } catch {
      throw new ShareLockedError('That password is not right, or the file has been changed.');
    }
  } else if (env.gz) {
    try {
      payload = JSON.parse(new TextDecoder().decode(await pipe(unb64(String(env.data)), new DecompressionStream('gzip'))));
    } catch {
      throw new ShareError('This share file is damaged or incomplete.');
    }
  } else payload = env.payload;
  return validate(payload);
}

function validate(p: unknown): SharePayload {
  const x = p as Partial<SharePayload> | null;
  const bad = () => new ShareError('This share file is damaged or incomplete.');
  if (!x || x.app !== 'bi-studio' || x.kind !== 'share' || !MODES.has(x.mode as ShareData)) throw bad();
  if (!x.report || !Array.isArray(x.report.pages) || !x.report.pages.length || !Array.isArray(x.report.measures)) throw bad();
  if (!x.dataset || !Array.isArray(x.dataset.columns) || !Array.isArray(x.dataset.rows)) throw bad();
  if (x.mode === 'summary' && (!x.snapshot || typeof x.snapshot !== 'object')) throw bad();
  return { ...(x as SharePayload), notes: Array.isArray(x.notes) ? x.notes.map(String) : [], label: String(x.label ?? 'Shared report'), allowCopy: !!x.allowCopy && x.mode !== 'summary' };
}

export function shareFileName(report: string, label: string): string {
  const clean = (s: string) => s.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '');
  return `${clean(report) || 'report'}${label.trim() ? `_${clean(label)}` : ''}.bishare.json`;
}
