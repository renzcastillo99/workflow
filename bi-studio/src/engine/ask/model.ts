import type { Column, Dataset, Measure, Report } from '../../types';
import { analyze } from '../autodash';
import { monthCoverage, type Coverage } from '../coverage';
import { makeEnv, type Env } from '../expr';
import type { ColProfile, DataProfile } from '../profile';
import { keyOfStems, looksLike, STOP, stems, tokenize, type Tok } from './text';

export type Ref =
  | { kind: 'measure'; measure: Measure }
  | { kind: 'column'; col: Column; prof: ColProfile }
  | { kind: 'value'; col: Column; value: string };

export interface Span {
  start: number;
  end: number; // exclusive
  refs: Ref[];
  fuzzy: boolean;
}

/** Vocabulary index: phrases (as stems) → what they refer to. */
export class Lexicon {
  private map = new Map<string, Ref[]>();
  private singles: { key: string; refs: Ref[] }[] = [];
  private maxLen = 1;

  add(phrase: string, ref: Ref): void {
    const st = stems(phrase);
    if (!st.length || st.length > 8) return;
    const key = keyOfStems(st);
    const cur = this.map.get(key);
    if (cur) {
      if (!cur.some((r) => sameRef(r, ref))) cur.push(ref);
    } else {
      this.map.set(key, [ref]);
      if (st.length === 1 && st[0].length >= 6) this.singles.push({ key, refs: this.map.get(key)! });
    }
    this.maxLen = Math.max(this.maxLen, st.length);
  }

  /** Every known single-word key, for "did you mean" suggestions. */
  words(): string[] {
    return [...this.map.keys()].filter((k) => !k.includes(' '));
  }

  has(phrase: string): boolean {
    return this.map.has(keyOfStems(stems(phrase)));
  }

  /** Non-overlapping phrase matches, longest first; typo-tolerant for single long words. */
  match(toks: Tok[], skip: boolean[]): Span[] {
    const cands: (Span & { len: number })[] = [];
    for (let i = 0; i < toks.length; i++) {
      if (skip[i]) continue;
      for (let len = Math.min(this.maxLen, toks.length - i); len >= 1; len--) {
        if (skip.slice(i, i + len).some(Boolean)) continue;
        const key = keyOfStems(toks.slice(i, i + len).map((t) => t.s));
        const refs = this.map.get(key);
        if (refs) cands.push({ start: i, end: i + len, refs, fuzzy: false, len });
      }
      const t = toks[i];
      if (t.w.length >= 5 && !STOP.has(t.w) && !this.map.has(t.s)) {
        // a slip of the keyboard ("regoin"), or a clipped word ("churn" for "Churned") when only one word fits
        let hit = t.w.length >= 6 ? this.singles.find((s) => looksLike(t.s, s.key)) : undefined;
        if (!hit) {
          const pre = this.singles.filter((s) => s.key.startsWith(t.s) && s.key.length - t.s.length <= 3);
          if (pre.length === 1) hit = pre[0];
        }
        if (hit) cands.push({ start: i, end: i + 1, refs: hit.refs, fuzzy: true, len: 1 });
      }
    }
    cands.sort((a, b) => b.len - a.len || Number(a.fuzzy) - Number(b.fuzzy) || a.start - b.start);
    const used = new Array<boolean>(toks.length).fill(false);
    const out: Span[] = [];
    for (const c of cands) {
      if (used.slice(c.start, c.end).some(Boolean)) continue;
      for (let k = c.start; k < c.end; k++) used[k] = true;
      out.push({ start: c.start, end: c.end, refs: c.refs, fuzzy: c.fuzzy });
    }
    return out.sort((a, b) => a.start - b.start);
  }
}

function sameRef(a: Ref, b: Ref): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'measure') return a.measure.id === (b as typeof a).measure.id;
  if (a.kind === 'column') return a.col.name === (b as typeof a).col.name;
  return a.col.name === (b as typeof a).col.name && a.value === (b as typeof a).value;
}

export interface DateInfo {
  col: string;
  cov: Coverage;
  /** Latest complete month — what "last month" means in this data (never the real calendar). */
  latestMonth: number;
  years: number[];
}

export interface Model {
  ds: Dataset;
  /** The report with every analyst measure merged in, so any question can be run against it. */
  report: Report;
  env: Env;
  profile: DataProfile;
  currency: string;
  /** Measures in the order they should be offered. */
  measures: Measure[];
  primary: Measure;
  count: Measure;
  /** Breakdown candidates, best first (workflow columns last). */
  dims: ColProfile[];
  /** Text columns that identify rows (Order ID): usable for "top 5 orders" but not as a default breakdown. */
  idDims: ColProfile[];
  date?: DateInfo;
  entity: { singular: string; plural: string };
  lex: Lexicon;
  /** The Auto-Analyst's written findings (reused for "anything unusual?"). */
  insights: string[];
}

const SYNONYMS: [string, string][] = [
  ['sales', 'revenue'],
  ['income', 'revenue'],
  ['turnover', 'revenue'],
  ['earnings', 'profit'],
  ['earning', 'profit'],
  ['spend', 'cost'],
  ['spending', 'cost'],
  ['expense', 'cost'],
  ['expenses', 'cost'],
  ['buyer', 'customer'],
  ['client', 'customer'],
  ['user', 'customer'],
  ['transaction', 'order'],
  ['purchase', 'order'],
  ['profitability', 'margin'],
  ['profitable', 'profit'],
];

export function buildModel(ds: Dataset, report: Report, currency = report.currency): Model {
  const analysis = analyze(ds, { currency });
  const profile = analysis.profile;
  // user measures keep their ids; analyst measures fill in what is missing
  const have = new Set(report.measures.map((m) => m.name));
  const merged: Measure[] = [...report.measures, ...analysis.measures.filter((m) => !have.has(m.name) && !report.measures.some((x) => x.id === m.id))];
  const full: Report = { ...report, measures: merged, currency };
  const env = makeEnv(ds, merged);

  const primary = (analysis.primary && analysis.measures[0]) || analysis.measures.find((m) => /^count|records|orders/i.test(m.name)) || analysis.measures[0] || merged[0];
  const count = analysis.measures.find((m) => m.expr === 'COUNTROWS()' || m.expr.startsWith('DISTINCTCOUNT(')) ?? primary;

  const colOf = (n: string) => ds.columns.find((c) => c.name === n)!;
  const dimsAll = profile.cols.filter((c) => c.role === 'dimension');
  const dims = [...dimsAll.filter((c) => !c.workflow), ...dimsAll.filter((c) => c.workflow)].sort((a, b) => {
    const wa = a.workflow ? 1 : 0;
    const wb = b.workflow ? 1 : 0;
    return wa - wb || b.score - a.score || a.distinct - b.distinct;
  });
  const idDims = profile.cols.filter((c) => c.role === 'identifier' && c.type === 'text');

  let date: DateInfo | undefined;
  if (profile.date) {
    const cov = monthCoverage(ds, profile.date);
    if (cov) {
      const years = [...new Set(cov.keys.map((k) => Math.floor(k / 12)))];
      date = { col: profile.date, cov, latestMonth: cov.complete[cov.complete.length - 1] ?? cov.keys[cov.keys.length - 1], years };
    }
  }

  // ---- vocabulary ----
  const lex = new Lexicon();
  const stripName = (n: string) => n.replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
  const lastCount = new Map<string, number>();
  const bump = (n: string) => lastCount.set(n, (lastCount.get(n) ?? 0) + 1);
  const lastTok = (name: string) => {
    const t = stems(stripName(name));
    return t.length >= 2 ? t[t.length - 1] : '';
  };
  for (const c of profile.cols) {
    const l = lastTok(c.name);
    if (l) bump(l);
  }

  for (const m of merged) {
    const ref: Ref = { kind: 'measure', measure: m };
    lex.add(stripName(m.name), ref);
    const bare = stripName(m.name).replace(/^(total|avg|average|sum of|sum)\s+/i, '');
    if (bare !== stripName(m.name)) lex.add(bare, ref);
    if (/%$/.test(m.name.trim())) lex.add(m.name.replace(/\s*%$/, ''), ref); // "Margin %" → "margin"
    if (/^margin/i.test(m.name)) lex.add('profit margin', ref);
    // "average order value" is the "Avg Revenue per Order" measure
    if (/^avg .* per /i.test(m.name)) {
      const per = m.name.replace(/^.* per /i, '');
      lex.add(`${per} value`, ref);
      lex.add(`average ${per} value`, ref);
      lex.add(`avg ${per} value`, ref);
      if (/^order$/i.test(per)) lex.add('aov', ref);
    }
  }
  for (const c of profile.cols) {
    if (c.role === 'ignore') continue;
    const col = colOf(c.name);
    const ref: Ref = { kind: 'column', col, prof: c };
    const base = stripName(c.name);
    lex.add(base, ref);
    // "Product Category" → "category", unless several columns would claim the same word
    const l = lastTok(c.name);
    if (l && l.length >= 4 && lastCount.get(l) === 1 && !/^(id|date|name|code|type|number)$/.test(l)) lex.add(l, ref);
  }
  // the thing a row is: "orders", "invoices", "records"
  if (count) {
    lex.add(profile.entity.plural, { kind: 'measure', measure: count });
    lex.add(profile.entity.singular, { kind: 'measure', measure: count });
  }
  // everyday words for the same idea ("sales" for Revenue) — only when the real word isn't in the data
  for (const [word, target] of SYNONYMS) {
    if (lex.has(word)) continue;
    const key = keyOfStems(stems(target));
    // reuse whatever `target` resolves to
    const hit = lex.match(tokenize(target), []);
    if (hit.length && hit[0].end - hit[0].start === key.split(' ').length) for (const r of hit[0].refs) lex.add(word, r);
  }

  // category values: "Luzon", "Home & Living", "Customer 138"
  for (const c of dimsAll) {
    if (c.type !== 'text' || c.distinct > 2000) continue;
    const col = colOf(c.name);
    const seen = new Set<string>();
    for (const r of ds.rows) {
      const v = r[c.name];
      if (typeof v === 'string' && v.trim()) seen.add(v);
      if (seen.size > 2000) break;
    }
    for (const v of seen) {
      const st = stems(v);
      if (!st.length || st.every((x) => /^\d+$/.test(x))) continue;
      if (st.length === 1 && (st[0].length < 2 || STOP.has(st[0]))) continue;
      lex.add(v, { kind: 'value', col, value: v });
    }
  }

  return {
    ds,
    report: full,
    env,
    profile,
    currency,
    measures: merged,
    primary,
    count,
    dims,
    idDims,
    date,
    entity: { singular: profile.entity.singular, plural: profile.entity.plural },
    lex,
    insights: analysis.insights,
  };
}
