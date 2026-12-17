import type { ColType, Dataset } from '../types';

/**
 * Column profiling for the Auto-Analyst: decide what every column *means*
 * (date, measure, dimension, identifier) from its name and its values.
 */

export type Role = 'date' | 'measure' | 'dimension' | 'identifier' | 'ignore';
/** How a numeric column should be aggregated and shown. */
export type Kind = 'money' | 'cost' | 'quantity' | 'unitprice' | 'rate' | 'other';

export interface ColProfile {
  name: string;
  type: ColType;
  role: Role;
  kind?: Kind;
  distinct: number;
  blanks: number;
  min?: number;
  max?: number;
  /** For rates: values look like 0–1 fractions, so show as percent. */
  fraction?: boolean;
  /** Higher = better candidate for a chart axis / slicer. */
  score: number;
  /** A status / stage / flag column: good to filter by, a poor basis for "who drives the result". */
  workflow?: boolean;
}

export interface Entity {
  singular: string;
  plural: string;
  idCol?: string;
  /** The id repeats (e.g. several lines per order), so count distinct ids instead of rows. */
  repeats: boolean;
}

export interface DataProfile {
  rows: number;
  cols: ColProfile[];
  date?: string;
  /** Number of distinct calendar months / years in the primary date column. */
  months: number;
  years: number;
  days: number;
  primary?: string;
  cost?: string;
  /** Measure columns, best first. */
  measures: string[];
  /** Dimension columns, best first. */
  dims: string[];
  entity: Entity;
  /** A "customer"-like column worth counting distinct values of. */
  people?: string;
  notes: string[];
}

const DISTINCT_CAP = 5001;

const RE = {
  id: /(^|[\s_\-./])(id|no|num|number|code|zip|postal|phone|sku|index|uuid|key)$/i,
  year: /(^|[\s_-])(year|yr|fy)$/i,
  rate: /pct|percent|%|ratio|margin|discount|rate\b|growth|share/i,
  unit: /(unit|avg|average|per|each)[\s_-]*(price|cost|value|rate)|\bprice\b/i,
  score: /score|rating|age\b|satisfaction|nps/i,
  cost: /cost|expense|cogs|spend|refund|loss/i,
  money: /revenue|sales|amount|income|turnover|gmv|mrr|arr|payment|salary|wage|budget|profit|fee|total|value|gross|net|price|earning/i,
  qty: /units|qty|quantity|volume|count|pcs|items|visits|views|clicks|orders|sessions|stock|inventory|seats|hours/i,
  /** Workflow flags: great to filter by, poor as the main breakdown ("Delivered leads with 88%"). */
  workflow: /status|state|stage|flag|active|archived|deleted|returned|cancel|paid|approved|resolved|closed/i,
  dimHint: /region|category|channel|segment|type|status|department|product|city|country|branch|store|plan|gender|class|group|brand|source|tier|stage|state|province|area|district|team|campaign|industry/i,
  people: /customer|client|user|member|employee|student|patient|account|company|supplier|vendor|agent|rep\b|salesperson/i,
  entityId: /order|invoice|transaction|ticket|booking|sale|receipt|case|request|ref/i,
};

/** Revenue-like names first: the headline number of a dashboard. */
const PRIMARY_ORDER = [/revenue/i, /sales/i, /income|turnover|gmv/i, /mrr|arr/i, /amount|total|payment/i, /profit|earning/i, /value|gross|net/i];

function monthKeyOf(ms: number): number {
  const d = new Date(ms);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
}

export function profileDataset(ds: Dataset): DataProfile {
  const n = ds.rows.length;
  const sample = ds.rows.length > 60_000 ? ds.rows.filter((_, i) => i % Math.ceil(ds.rows.length / 60_000) === 0) : ds.rows;
  const cols: ColProfile[] = [];

  for (const c of ds.columns) {
    const seen = new Set<unknown>();
    let blanks = 0;
    let min = Infinity;
    let max = -Infinity;
    let allInt = true;
    let capped = false;
    for (const r of sample) {
      const v = r[c.name];
      if (v === null || v === undefined || v === '') {
        blanks++;
        continue;
      }
      if (!capped) {
        seen.add(v);
        if (seen.size >= DISTINCT_CAP) capped = true;
      }
      if (typeof v === 'number') {
        if (v < min) min = v;
        if (v > max) max = v;
        if (!Number.isInteger(v)) allInt = false;
      }
    }
    const scale = n / Math.max(1, sample.length);
    const nonNull = Math.max(1, sample.length - blanks);
    const distinct = capped ? DISTINCT_CAP : seen.size;
    const base: ColProfile = {
      name: c.name,
      type: c.type,
      role: 'ignore',
      distinct,
      blanks: Math.round(blanks * scale),
      min: Number.isFinite(min) ? min : undefined,
      max: Number.isFinite(max) ? max : undefined,
      score: 0,
    };
    const ratio = distinct / nonNull;
    const name = c.name;

    if (c.type === 'date') {
      base.role = distinct > 1 ? 'date' : 'ignore';
    } else if (c.type === 'boolean') {
      base.role = distinct >= 2 ? 'dimension' : 'ignore';
      base.score = 2;
    } else if (c.type === 'number') {
      const idLike = RE.id.test(name) || (allInt && ratio > 0.98 && n > 20 && !RE.money.test(name) && !RE.qty.test(name));
      const yearLike = RE.year.test(name) || (allInt && (base.min ?? 0) >= 1900 && (base.max ?? 0) <= 2100 && distinct <= 60 && !RE.money.test(name));
      if (distinct <= 1) base.role = 'ignore';
      else if (idLike) base.role = 'identifier';
      else if (yearLike) {
        base.role = 'dimension';
        base.score = 3;
      } else if (allInt && distinct <= 6 && n > 30 && !RE.money.test(name) && !RE.qty.test(name)) {
        base.role = 'dimension';
        base.score = 2;
      } else {
        base.role = 'measure';
        if (RE.cost.test(name) && !RE.unit.test(name)) base.kind = 'cost';
        else if (RE.rate.test(name)) base.kind = 'rate';
        else if (RE.unit.test(name)) base.kind = 'unitprice';
        else if (RE.score.test(name)) base.kind = 'rate';
        else if (RE.money.test(name)) base.kind = 'money';
        else if (RE.qty.test(name)) base.kind = 'quantity';
        else base.kind = 'other';
        if (base.kind === 'rate') base.fraction = (base.min ?? 0) >= -1.0001 && (base.max ?? 0) <= 1.0001 && !RE.score.test(name);
      }
    } else {
      // text
      if (distinct <= 1) base.role = 'ignore';
      else if (capped || (ratio > 0.5 && distinct > 30)) base.role = 'identifier';
      else {
        base.role = 'dimension';
        let s = RE.dimHint.test(name) ? 3 : 0;
        if (distinct >= 3 && distinct <= 12) s += 3;
        else if (distinct > 12 && distinct <= 30) s += 2;
        else if (distinct === 2) s += 1;
        else if (distinct <= 200) s += 1;
        if (RE.workflow.test(name)) {
          s -= 4;
          base.workflow = true;
        }
        base.score = s;
      }
    }
    if (ds.rollup) {
      // Summarised data: the file's roles were chosen by the user at import. Totals are measures, the rest group.
      if (c.hidden) base.role = 'ignore';
      else if (c.rollMeasure) {
        base.role = 'measure';
        base.kind = RE.cost.test(name) && !RE.unit.test(name) ? 'cost' : RE.rate.test(name) ? 'rate' : RE.unit.test(name) ? 'unitprice' : RE.score.test(name) ? 'rate' : RE.money.test(name) ? 'money' : RE.qty.test(name) ? 'quantity' : 'other';
        // a stored total cannot be averaged as if it were a single value
        if (base.kind === 'rate' || base.kind === 'unitprice') base.kind = 'other';
      } else if (c.type === 'date') base.role = distinct > 1 ? 'date' : 'ignore';
      else if (distinct <= 1) base.role = 'ignore';
      else {
        base.role = 'dimension';
        base.score = (base.score || 0) + 1;
      }
    }
    cols.push(base);
  }

  // ---- primary date ----
  const dateCols = cols.filter((c) => c.role === 'date');
  const dateCol =
    dateCols.sort((a, b) => Number(/order|date|created|invoice|sale|transaction/i.test(b.name)) - Number(/order|date|created|invoice|sale|transaction/i.test(a.name)) || b.distinct - a.distinct)[0];
  const stat = dateCol ? dateStats(sample, dateCol.name) : { months: 0, years: 0, days: 0 };
  const real = dateCol ? ds.rollup?.dates?.[dateCol.name] : undefined;
  const { months, years } = stat;
  const days = real ? Math.round((real.max - real.min) / 86_400_000) : stat.days;

  // ---- measures ----
  const measureCols = cols.filter((c) => c.role === 'measure');
  const rank = (c: ColProfile) => {
    const i = PRIMARY_ORDER.findIndex((re) => re.test(c.name));
    const kindRank = c.kind === 'money' ? 0 : c.kind === 'quantity' ? 20 : c.kind === 'other' ? 30 : c.kind === 'unitprice' ? 40 : c.kind === 'rate' ? 50 : 60;
    return kindRank + (i < 0 ? 10 : i);
  };
  const ordered = [...measureCols].sort((a, b) => rank(a) - rank(b));
  const primaryCol = ordered.find((c) => c.kind === 'money') ?? ordered.find((c) => c.kind === 'quantity' || c.kind === 'other') ?? ordered[0];
  const costCol =
    primaryCol && (primaryCol.kind === 'money' ? measureCols.find((c) => c.kind === 'cost') : undefined);

  // ---- dimensions ----
  const dims = cols
    .filter((c) => c.role === 'dimension')
    .sort((a, b) => b.score - a.score || a.distinct - b.distinct);

  // ---- entity (what a row *is*) ----
  const idCol =
    cols.filter((c) => c.role === 'identifier' && c.type === 'text').sort((a, b) => Number(RE.entityId.test(b.name)) - Number(RE.entityId.test(a.name)))[0] ??
    cols.filter((c) => c.role === 'identifier')[0];
  const singular = idCol ? title(idCol.name.replace(RE.id, '').replace(/[\s_\-./]+$/, '').trim()) || 'Record' : 'Record';
  const plural = /s$/i.test(singular) ? singular : /[^aeiou]y$/i.test(singular) ? singular.slice(0, -1) + 'ies' : singular + 's';
  const repeats = idCol ? idCol.distinct < 0.98 * Math.max(1, n - idCol.blanks) : false;

  const people = cols.find(
    (c) => c.type === 'text' && c.name !== idCol?.name && RE.people.test(c.name) && c.distinct >= 2 && c.distinct <= Math.max(2, n * 0.9) && c.role !== 'ignore',
  )?.name;

  const notes: string[] = [];
  for (const c of cols) {
    if (n > 0 && c.blanks / n > 0.1 && c.role !== 'ignore') notes.push(`${c.name} is ${Math.round((c.blanks / n) * 100)}% blank`);
  }
  if (!dateCol) notes.push('No date column found, so trend charts are skipped');
  if (!primaryCol) notes.push('No numeric measure found, so the dashboard counts rows');

  return {
    rows: ds.rollup?.sourceRows ?? n,
    cols,
    date: dateCol?.name,
    months,
    years,
    days,
    primary: primaryCol?.name,
    cost: costCol?.name,
    measures: ordered.map((c) => c.name),
    dims: dims.map((c) => c.name),
    entity: { singular, plural, idCol: idCol?.name, repeats },
    people,
    notes,
  };
}

export function title(s: string): string {
  return s.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

export function dateStats(rows: Dataset['rows'], col: string): { months: number; years: number; days: number } {
  const ms = new Set<number>();
  const ys = new Set<number>();
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of rows) {
    const v = r[col];
    if (typeof v !== 'number') continue;
    ms.add(monthKeyOf(v));
    ys.add(new Date(v).getUTCFullYear());
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { months: ms.size, years: ys.size, days: Number.isFinite(lo) ? Math.round((hi - lo) / 86_400_000) : 0 };
}
