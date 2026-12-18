import Papa from 'papaparse';
import type { Cell, ColType, Column, Dataset, Grain, Rollup, Row } from '../types';
import { cleanHeaders, coerce, buildDataset } from './infer';
import { dateKey, dateKeyStart } from './dates';
import { profileDataset } from './profile';
import { ROLL_WEIGHT, companion } from './rollup';

/**
 * Summarise while importing: read a file of any length in one pass and keep one row per group, with totals,
 * instead of one row per record. Memory depends on the number of groups, not on the number of rows.
 */

export type Role = 'group' | 'sum' | 'skip';
export interface ColPlan {
  name: string;
  type: ColType;
  role: Role;
  /** Date columns: the step dates are cut to. */
  step?: Grain;
}

export class SummaryError extends Error {}

/** More groups than this would not fit comfortably in memory (and would not be a summary any more). */
export const MAX_GROUPS = 500_000;
export const SAMPLE_ROWS = 20_000;
const CHUNK = 4 * 1024 * 1024;
const SEP = '\u0001';
const NIL = '\u0002';

export const STEP_LABEL: Record<Grain, string> = { day: 'Day', month: 'Month', quarter: 'Quarter', year: 'Year' };

function bucket(ms: number, step: Grain): number {
  return step === 'day' ? ms : dateKeyStart(dateKey(ms, step), step);
}

/** Groups per page of totals: one typed array per page instead of one per group keeps memory small. */
const PAGE = 16_384;

export class Summarizer {
  readonly rowsRead: { n: number } = { n: 0 };
  /** group key → group number */
  private readonly index = new Map<string, number>();
  /** the group-by values of every group, one after another */
  private readonly dimFlat: Cell[] = [];
  /** per group: records, then (sum, count, min, max) for each total column */
  private readonly pages: Float64Array[] = [];
  private readonly stride: number;
  private readonly group: { i: number; plan: ColPlan }[] = [];
  private readonly sums: { i: number; plan: ColPlan }[] = [];
  private readonly dateMemo = new Map<string, [number, number] | null>();
  /** Values in a number column that were not numbers (and so were left out of its totals). */
  readonly unparsed = new Map<string, number>();
  /** Per date column: the real first/last day and the set of different days seen (bounded). */
  private readonly dateSeen = new Map<string, { min: number; max: number; days: Set<number>; capped: boolean }>();

  constructor(
    _headers: string[],
    plan: ColPlan[],
    private readonly source: string,
  ) {
    plan.forEach((p, i) => {
      if (p.role === 'group') this.group.push({ i, plan: p });
      else if (p.role === 'sum') this.sums.push({ i, plan: p });
    });
    if (!this.group.length && !this.sums.length) throw new SummaryError('Choose at least one column to group by or add up.');
    this.stride = 1 + this.sums.length * 4;
  }

  get groups(): number {
    return this.index.size;
  }

  private dim(raw: string | undefined, p: ColPlan): Cell {
    if (raw === undefined || raw === null) return null;
    if (p.type === 'date') {
      let hit = this.dateMemo.get(raw);
      if (hit === undefined) {
        const ms = coerce(raw, 'date');
        hit = typeof ms === 'number' ? [ms, bucket(ms, p.step ?? 'month')] : null;
        if (this.dateMemo.size > 100_000) this.dateMemo.clear();
        this.dateMemo.set(raw, hit);
      }
      if (hit === null) return null;
      const ms = hit[0];
      let e = this.dateSeen.get(p.name);
      if (!e) this.dateSeen.set(p.name, (e = { min: ms, max: ms, days: new Set(), capped: false }));
      if (ms < e.min) e.min = ms;
      if (ms > e.max) e.max = ms;
      if (!e.capped) {
        e.days.add(Math.floor(ms / 86_400_000));
        if (e.days.size >= 200_000) e.capped = true;
      }
      return hit[1];
    }
    return coerce(raw, p.type);
  }

  add(row: string[]): void {
    this.rowsRead.n++;
    const g = this.group;
    let key = '';
    for (let k = 0; k < g.length; k++) {
      const v = this.dim(row[g[k].i], g[k].plan);
      this.scratch[k] = v;
      key += (k ? SEP : '') + (v === null ? NIL : typeof v === 'string' ? 's' + v : typeof v);
      if (v !== null && typeof v !== 'string') key += v;
    }
    let gi = this.index.get(key);
    if (gi === undefined) {
      gi = this.index.size;
      if (gi >= MAX_GROUPS) {
        throw new SummaryError(`There are more than ${MAX_GROUPS.toLocaleString()} different combinations of the columns you chose to group by. Group by fewer columns, or choose a coarser date step (for example Month or Year), and try again.`);
      }
      this.index.set(key, gi);
      for (let k = 0; k < g.length; k++) this.dimFlat.push(this.scratch[k]);
      if (gi % PAGE === 0) this.pages.push(new Float64Array(PAGE * this.stride));
    }
    const st = this.pages[(gi / PAGE) | 0];
    const base = (gi % PAGE) * this.stride;
    st[base]++;
    const s = this.sums;
    for (let k = 0; k < s.length; k++) {
      const raw = row[s[k].i];
      if (raw === undefined || raw === null || raw === '') continue;
      const v = coerce(raw, 'number');
      if (typeof v !== 'number') {
        const name = s[k].plan.name;
        this.unparsed.set(name, (this.unparsed.get(name) ?? 0) + (/^\s*$/.test(raw) ? 0 : 1));
        continue;
      }
      const o = base + 1 + k * 4; // sum, count, min, max
      if (st[o + 1] === 0) {
        st[o + 2] = v;
        st[o + 3] = v;
      } else {
        if (v < st[o + 2]) st[o + 2] = v;
        if (v > st[o + 3]) st[o + 3] = v;
      }
      st[o] += v;
      st[o + 1]++;
    }
  }
  private readonly scratch: Cell[] = [];

  finish(name: string): Dataset {
    const columns: Column[] = [];
    for (const { plan } of this.group) columns.push({ name: plan.name, type: plan.type });
    for (const { plan } of this.sums) {
      columns.push({
        name: plan.name,
        type: 'number',
        rollMeasure: { n: companion(plan.name, 'n'), min: companion(plan.name, 'min'), max: companion(plan.name, 'max') },
      });
    }
    for (const { plan } of this.sums) for (const k of ['n', 'min', 'max'] as const) columns.push({ name: companion(plan.name, k), type: 'number', hidden: true });
    columns.push({ name: ROLL_WEIGHT, type: 'number', hidden: true });

    const rows: Row[] = [];
    const nd = this.group.length;
    for (let gi = 0; gi < this.index.size; gi++) {
      const st = this.pages[(gi / PAGE) | 0];
      const base = (gi % PAGE) * this.stride;
      const r: Row = {};
      for (let k = 0; k < nd; k++) r[this.group[k].plan.name] = this.dimFlat[gi * nd + k];
      for (let k = 0; k < this.sums.length; k++) {
        const o = base + 1 + k * 4;
        const plan = this.sums[k].plan;
        const n = st[o + 1];
        r[plan.name] = n ? st[o] : null;
        r[companion(plan.name, 'n')] = n;
        r[companion(plan.name, 'min')] = n ? st[o + 2] : null;
        r[companion(plan.name, 'max')] = n ? st[o + 3] : null;
      }
      r[ROLL_WEIGHT] = st[base];
      rows.push(r);
    }
    const dateStep: Record<string, Grain> = {};
    for (const { plan } of this.group) if (plan.type === 'date') dateStep[plan.name] = plan.step ?? 'month';
    const dates: NonNullable<Rollup['dates']> = {};
    for (const [k, e] of this.dateSeen) dates[k] = { min: e.min, max: e.max, days: e.days.size };
    return { name, columns, rows, rollup: { weight: ROLL_WEIGHT, sourceRows: this.rowsRead.n, dateStep, dates, source: this.source } };
  }
}

// ---------------------------------------------------------------- choosing what to do with each column

export interface Proposal {
  headers: string[];
  plan: ColPlan[];
  /** The first rows, as text, for previews and for counting groups. */
  sample: string[][];
  /** Average size of a row in the file, to estimate how many rows it holds. */
  bytesPerRow: number;
}

/** Look at the first rows and suggest what each column is for: group by, add up, or leave out. */
export function propose(headersRaw: unknown[], sample: string[][], bytesPerRow: number): Proposal {
  const headers = cleanHeaders(headersRaw);
  const ds = buildDataset('sample', headers, sample);
  const prof = profileDataset(ds);
  const days = prof.days;
  const plan: ColPlan[] = ds.columns.map((c) => {
    const p = prof.cols.find((x) => x.name === c.name);
    let role: Role = 'skip';
    if (p?.role === 'date') role = 'group';
    else if (p?.role === 'dimension') role = 'group';
    else if (p?.role === 'measure') role = 'sum';
    const step: Grain | undefined = c.type === 'date' ? (days > 0 && days < 120 ? 'day' : days > 365 * 15 ? 'year' : 'month') : undefined;
    return { name: c.name, type: c.type, role, step };
  });
  // at least one date column keeps its dates; a second date column is left out unless asked for
  let seenDate = false;
  for (const p of plan) {
    if (p.type !== 'date' || p.role !== 'group') continue;
    if (seenDate) p.role = 'skip';
    seenDate = true;
  }
  return { headers, plan, sample, bytesPerRow };
}

/**
 * How many different groups the sample alone makes with this plan (a lower bound for the whole file), and how fast
 * new groups were still appearing in the second half of the sample: close to 1 means nearly every record is its own
 * group (an ID, a timestamp, free text), a low number means the groups are filling up and will stop growing.
 */
export function sampleGroups(p: Proposal, plan: ColPlan[]): { groups: number; newRate: number } | null {
  if (!plan.some((c) => c.role === 'group' || c.role === 'sum')) return null;
  try {
    const s = new Summarizer(p.headers, plan, '');
    const half = p.sample.length >> 1;
    let atHalf = 0;
    p.sample.forEach((r, i) => {
      if (i === half) atHalf = s.groups;
      s.add(r);
    });
    return { groups: s.groups, newRate: p.sample.length > half ? (s.groups - atHalf) / (p.sample.length - half) : 0 };
  } catch {
    return null;
  }
}

export const delimiterFor = (name: string): string | undefined => (/\.tsv$/i.test(name) ? '\t' : undefined);

/** Read the first rows of a file. */
export async function readProposal(file: File): Promise<Proposal> {
  const head = await file.slice(0, 4 * 1024 * 1024).text();
  const cut = file.size > head.length ? head.slice(0, head.lastIndexOf('\n') + 1 || head.length) : head;
  const res = Papa.parse<string[]>(cut.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy', delimiter: delimiterFor(file.name) });
  if (res.data.length < 2) throw new SummaryError('The file needs a header row and at least one row of data.');
  const [header, ...body] = res.data;
  const rows = body.slice(0, SAMPLE_ROWS);
  const bytesPerRow = cut.length / Math.max(1, res.data.length);
  return propose(header, rows, bytesPerRow);
}

// ---------------------------------------------------------------- the pass over the file

export interface Progress {
  rows: number;
  groups: number;
  /** 0..1 */
  done: number;
}

/**
 * Stream `source` (a File in the browser, or text in tests) through a Summarizer. The page stays responsive:
 * work is done a chunk at a time with a pause in between. Resolves with the dataset; rejects with SummaryError.
 */
export function summarize(
  source: File | string,
  plan: ColPlan[],
  opts: { name: string; fileName: string; delimiter?: string; chunkSize?: number; onProgress?: (p: Progress) => void; signal?: AbortSignal },
): Promise<{ dataset: Dataset; unparsed: Map<string, number> }> {
  return new Promise((resolve, reject) => {
    let sum: Summarizer | null = null;
    let failed = false;
    const total = typeof source === 'string' ? source.length : source.size;
    const fail = (e: unknown, parser?: Papa.Parser) => {
      if (failed) return;
      failed = true;
      parser?.abort();
      reject(e);
    };
    Papa.parse<string[]>(source as never, {
      skipEmptyLines: 'greedy',
      delimiter: opts.delimiter,
      chunkSize: opts.chunkSize ?? CHUNK,
      chunk: (res: Papa.ParseResult<string[]>, parser: Papa.Parser) => {
        if (failed) return;
        if (opts.signal?.aborted) return fail(new SummaryError('Cancelled.'), parser);
        try {
          let data = res.data;
          if (!sum) {
            const header = data[0].map((h: string, i: number) => (i === 0 ? String(h).replace(/^\uFEFF/, '') : h));
            const headers = cleanHeaders(header);
            // the plan was made from the same header, so columns line up by position
            const aligned = plan.map((p, i) => ({ ...p, name: headers[i] ?? p.name }));
            if (aligned.length !== headers.length) throw new SummaryError('The file’s columns changed since the preview. Open it again.');
            sum = new Summarizer(headers, aligned, opts.fileName);
            data = data.slice(1);
          }
          for (const r of data) sum.add(r);
          opts.onProgress?.({ rows: sum.rowsRead.n, groups: sum.groups, done: Math.min(1, (res.meta.cursor ?? 0) / Math.max(1, total)) });
        } catch (e) {
          return fail(e, parser);
        }
        parser.pause();
        setTimeout(() => !failed && parser.resume(), 0);
      },
      complete: () => {
        if (failed) return;
        if (!sum) return fail(new SummaryError('The file is empty.'));
        resolve({ dataset: sum.finish(opts.name), unparsed: sum.unparsed });
      },
      error: (e: Error) => fail(e),
    } as never);
  });
}
