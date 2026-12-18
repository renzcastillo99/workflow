import type { Cell, Column, DimField, Filter, Grain, Measure, Row, Visual, VisualType } from '../../types';
import { dateKeyLabel } from '../dates';
import { formatValue } from '../format';
import { filterRows, runQuery, type Group } from '../query';
import { newVisual } from '../sample';
import { defaultGrain, parseQuestion, type DimSel, type Interp, type Intent, type Metric } from './parse';
import { weightOf } from '../rollup';
import type { Model } from './model';
import { monthSpan, previousSpan, type TimeSpan } from './time';
import { starterQuestions } from './suggest';

export type Block =
  | { type: 'text'; text: string }
  | { type: 'stat'; label: string; value: string; sub?: string; tone?: 'up' | 'down' | 'flat' }
  | { type: 'bullets'; items: string[] }
  | { type: 'table'; columns: string[]; rows: string[][]; note?: string };

export interface Answer {
  ok: boolean;
  intent: Intent;
  blocks: Block[];
  /** One line saying exactly how the question was understood. */
  how: string;
  notes: string[];
  warnings: string[];
  visual?: { visual: Visual; measures: Measure[] };
  followups: string[];
  /** Raw numbers behind the answer (used by tests and by anyone who wants to double check). */
  data: Record<string, unknown>;
  /** The interpretation, passed back in so follow-up questions can build on it. */
  ctx: Interp;
}

const MAX_TABLE = 15;

// ------------------------------------------------------------------ small helpers

let fid = 0;
const nextId = (p: string) => `${p}${++fid}`;

const num = (c: Cell | undefined): number | null => (typeof c === 'number' && Number.isFinite(c) ? c : null);
const abs = Math.abs;

function bold(s: string) {
  return `**${s}**`;
}

function fmtMetric(model: Model, m: Metric, v: number | null, compact = false): string {
  return v === null ? '–' : formatValue(v, m.fmt, model.currency, compact);
}
function signed(model: Model, m: Metric, d: number): string {
  if (m.fmt === 'percent') return `${d >= 0 ? '+' : '−'}${(abs(d) * 100).toFixed(1)} pts`;
  return `${d >= 0 ? '+' : '−'}${formatValue(abs(d), m.fmt, model.currency)}`;
}
/** "up 12.3%" — or points for rates, or n/a when there is nothing to compare with. */
function change(_model: Model, m: Metric, a: number | null, b: number | null): { text: string; tone: 'up' | 'down' | 'flat'; pct: number | null } {
  if (a === null || b === null) return { text: 'n/a', tone: 'flat', pct: null };
  if (m.fmt === 'percent') {
    const d = a - b;
    return { text: abs(d) < 0.0005 ? 'flat' : `${d > 0 ? 'up' : 'down'} ${(abs(d) * 100).toFixed(1)} pts`, tone: abs(d) < 0.0005 ? 'flat' : d > 0 ? 'up' : 'down', pct: d };
  }
  if (b === 0) return { text: a === 0 ? 'flat' : 'new (nothing before)', tone: a === 0 ? 'flat' : 'up', pct: null };
  const p = (a - b) / abs(b);
  if (abs(p) < 0.0005) return { text: 'flat', tone: 'flat', pct: p };
  return { text: `${p > 0 ? 'up' : 'down'} ${(abs(p) * 100).toFixed(1)}%`, tone: p > 0 ? 'up' : 'down', pct: p };
}

const plural = (w: string) => (/[^aeiou]y$/i.test(w) ? w.replace(/y$/i, 'ies') : /(s|x|ch|sh)$/i.test(w) ? `${w}es` : `${w}s`);
const metricNames = (ms: Metric[]) => ms.map((m) => m.label).join(' and ');

function dateFilterFor(model: Model, span: TimeSpan): Filter {
  return { id: nextId('ask_t'), field: model.date!.col, kind: 'range', min: span.min, max: span.max };
}
function valueFilters(it: Interp): Filter[] {
  return it.filters.map((f) => ({ id: nextId('ask_v'), field: f.col, kind: 'in', values: f.values }));
}
function filtersFor(model: Model, it: Interp, span?: TimeSpan | null, withValues = true): Filter[] {
  const out: Filter[] = [];
  if (span && model.date) out.push(dateFilterFor(model, span));
  if (withValues) out.push(...valueFilters(it));
  return out;
}

function rowsOf(model: Model, filters: Filter[]): Row[] {
  return filterRows(model.ds, filters, undefined, model.env.cols);
}
function scalar(model: Model, rows: Row[], m: Metric): number | null {
  const out = runQuery(model.report, model.env, rows, { dims: [], vals: [m.vf] });
  return out.error ? null : num(out.groups[0]?.vals[m.vf.id]);
}
function scalars(model: Model, rows: Row[], ms: Metric[]): (number | null)[] {
  const out = runQuery(model.report, model.env, rows, { dims: [], vals: ms.map((m) => m.vf) });
  return ms.map((m) => (out.error ? null : num(out.groups[0]?.vals[m.vf.id])));
}
function groupBy(model: Model, rows: Row[], dims: DimField[], ms: Metric[], sort: { by: 'axis' | 'value'; dir?: 'asc' | 'desc'; topN?: number } = { by: 'value' }): Group[] {
  const out = runQuery(model.report, model.env, rows, { dims, vals: ms.map((m) => m.vf), sortBy: sort.by, sortDir: sort.dir, topN: sort.topN });
  return out.error ? [] : out.groups;
}

const colOf = (model: Model, name: string): Column => model.ds.columns.find((c) => c.name === name)!;
const dimField = (d: DimSel): DimField => (d.grain ? { field: d.name, grain: d.grain } : { field: d.name });
const isDateDim = (model: Model, d?: DimSel) => !!d && colOf(model, d.name)?.type === 'date';
const grainWord: Record<Grain, string> = { day: 'day', month: 'month', quarter: 'quarter', year: 'year' };

/** Is a period bucket only partly covered by the data (so it must not be read as a fall)? */
function isPartial(model: Model, grain: Grain | undefined, key: number): boolean {
  const cov = model.date?.cov;
  if (!cov || cov.monthLevel || !grain || grain === 'day') return false;
  const months =
    grain === 'month' ? [key] : grain === 'quarter' ? [key * 3, key * 3 + 1, key * 3 + 2] : Array.from({ length: 12 }, (_, i) => key * 12 + i);
  return months.some((k) => cov.keys.includes(k) && !cov.complete.includes(k)) || (grain !== 'month' && months.some((k) => k < cov.keys[0] || k > cov.keys[cov.keys.length - 1]));
}

function scopeText(model: Model, it: Interp, span?: TimeSpan | null): string {
  const parts: string[] = [];
  if (span) parts.push(span.label);
  for (const f of it.filters) parts.push(f.label);
  if (!parts.length) {
    const d = model.date;
    return d ? `across all the data (${dateKeyLabel(d.cov.keys[0], 'month')} to ${dateKeyLabel(d.cov.keys[d.cov.keys.length - 1], 'month')})` : 'across all the data';
  }
  return parts.join(', ');
}

/** " in 2024 for NCR" / " excluding NCR" / "" — reads naturally after a number. */
function scopePhrase(it: Interp, span?: TimeSpan | null): string {
  const bits: string[] = [];
  if (span) bits.push(span.open || /^(the )?(last|since)/.test(span.label) || /^the /.test(span.label) ? span.label.replace(/^the /, 'the ') : `in ${span.label}`);
  const pos = it.filters.filter((f) => !f.label.startsWith('not '));
  const neg = it.filters.filter((f) => f.label.startsWith('not '));
  if (pos.length) bits.push(`for ${pos.map((f) => f.label).join(' and ')}`);
  if (neg.length) bits.push(`excluding ${neg.map((f) => f.label.replace(/^not /, '')).join(' and ')}`);
  return bits.length ? ' ' + bits.join(' ') : '';
}

/** Measures this visual needs, including the measures those measures are built from. */
function closure(model: Model, ms: Measure[]): Measure[] {
  const out = new Map<string, Measure>();
  const visit = (m: Measure) => {
    if (out.has(m.id)) return;
    out.set(m.id, m);
    for (const mm of m.expr.matchAll(/\[([^\]]+)\]/g)) {
      const dep = model.measures.find((x) => x.name === mm[1]);
      if (dep) visit(dep);
    }
  };
  ms.forEach(visit);
  return [...out.values()];
}

interface VisualSpec {
  type: VisualType;
  title: string;
  axis?: DimSel[];
  legend?: DimSel;
  metrics: Metric[];
  filters?: Filter[];
  options?: Visual['options'];
}
function mkVisual(model: Model, s: VisualSpec): NonNullable<Answer['visual']> {
  const dims: Visual['dims'] = {};
  if (s.type === 'table') dims.dims = (s.axis ?? []).map(dimField);
  else if (s.axis?.length) dims.axis = [dimField(s.axis[0])];
  if (s.legend) dims.legend = [dimField(s.legend)];
  const vals = s.metrics.map((m) => ({ ...m.vf }));
  const visual = newVisual(s.type, {
    title: s.title,
    dims,
    vals: { values: vals },
    options: { labels: s.type !== 'line' && s.type !== 'area' && s.type !== 'table' ? true : undefined, ...s.options },
    filters: s.filters?.length ? s.filters : undefined,
  });
  if (s.type === 'card') visual.options.compact = false;
  return { visual, measures: closure(model, s.metrics.flatMap((m) => (m.measure ? [m.measure] : []))) };
}

function describe(_model: Model, it: Interp): string {
  const parts: string[] = [];
  const label: Record<Intent, string> = {
    help: 'Help', schema: 'About the data', values: 'List of values', why: 'What changed', anomaly: 'Unusual months', compare: 'Comparison', trend: 'Trend',
    rank: it.dir === 'asc' ? 'Bottom' : 'Top', share: 'Share', breakdown: 'Breakdown', total: 'Total', unknown: '',
  };
  if (it.intent === 'rank') parts.push(it.singular ? (it.dir === 'asc' ? 'Lowest' : 'Highest') : `${label.rank} ${it.topN ?? 5}`);
  else if (label[it.intent]) parts.push(label[it.intent]);
  if (it.metrics.length) parts.push(metricNames(it.metrics));
  if (it.dims.length) {
    const d = it.dims[0];
    parts.push(`by ${d.grain ? grainWord[d.grain] : d.name}${it.dims[1] ? ` and ${it.dims[1].name}` : ''}`);
  }
  if (it.intent === 'compare' && it.compareValues) {
    parts.push(`${it.compareValues.a} vs ${it.compareValues.b}`);
    if (it.time) parts.push(it.time.label);
  } else if (it.time) parts.push(it.time2 ? `${it.time.label} vs ${it.time2.label}` : it.time.label);
  for (const f of it.filters) parts.push(f.label);
  return parts.join(' · ');
}

function tableOf(columns: string[], rows: string[][], note?: string): Block {
  return { type: 'table', columns, rows, note };
}

// ------------------------------------------------------------------ the answerer

export function ask(question: string, model: Model, prev?: Interp): Answer {
  const it = parseQuestion(question, model, prev);
  // periods need a date column
  if (!model.date && (it.time || it.time2)) {
    it.warnings.push('This data has no date column, so I ignored the time period you mentioned.');
    it.time = undefined;
    it.time2 = undefined;
  }
  const ans: Answer = { ok: true, intent: it.intent, blocks: [], how: '', notes: it.notes, warnings: it.warnings, followups: [], data: {}, ctx: it };
  try {
    switch (it.intent) {
      case 'help':
        answerHelp(model, ans);
        break;
      case 'schema':
        answerSchema(model, ans);
        break;
      case 'values':
        answerValues(model, it, ans);
        break;
      case 'total':
        answerTotal(model, it, ans);
        break;
      case 'breakdown':
      case 'rank':
      case 'share':
        answerGroups(model, it, ans);
        break;
      case 'trend':
        answerTrend(model, it, ans);
        break;
      case 'compare':
        answerCompare(model, it, ans);
        break;
      case 'why':
        answerWhy(model, it, ans);
        break;
      case 'anomaly':
        answerAnomaly(model, it, ans);
        break;
      default:
        answerUnknown(model, it, ans);
    }
  } catch (e) {
    ans.ok = false;
    ans.blocks = [{ type: 'text', text: `Something went wrong while working that out (${e instanceof Error ? e.message : String(e)}). Try rephrasing the question.` }];
  }
  if (!ans.how && it.intent !== 'unknown') ans.how = describe(model, it);
  if (!ans.followups.length) ans.followups = followupsFor(model, it);
  ans.intent = it.intent;
  return ans;
}

function say(ans: Answer, text: string) {
  ans.blocks.push({ type: 'text', text });
}

// ---- help / schema / unknown --------------------------------------------------

function answerHelp(model: Model, ans: Answer) {
  ans.how = 'Help';
  say(ans, `I answer questions about **${model.ds.name}** using only what is on this device — no AI service, no sign-in, nothing is sent anywhere. I am not a general chatbot: I understand common analyst questions, and I always show you how I read yours.`);
  ans.blocks.push({
    type: 'bullets',
    items: [
      'Totals: "What is total revenue?", "How many orders in 2024?"',
      'Breakdowns: "Revenue by region", "Profit by category and channel"',
      'Rankings: "Top 5 customers by revenue", "Which region is weakest?"',
      'Trends: "Revenue trend by month", "Profit by quarter"',
      'Comparisons: "Compare 2023 vs 2024", "Luzon vs Visayas", "How did revenue change last month?"',
      'Explanations: "Why did revenue drop in March?"',
      'Checks: "Anything unusual?", "What columns do I have?"',
    ],
  });
  say(ans, 'Dates like "last month" mean the latest complete month **in your data**, not today\'s date. You can follow up with short questions such as "and by channel?" or "what about 2023?".');
  ans.followups = starterQuestions(model).slice(0, 4);
}

function answerSchema(model: Model, ans: Answer) {
  const p = model.profile;
  const d = model.date;
  say(ans, `**${model.ds.name}** has ${bold((model.ds.rollup?.sourceRows ?? model.ds.rows.length).toLocaleString('en-US'))} rows and ${bold(String(model.ds.columns.filter((c) => !c.hidden).length))} columns${d ? `, covering ${dateKeyLabel(d.cov.keys[0], 'month')} to ${dateKeyLabel(d.cov.keys[d.cov.keys.length - 1], 'month')}` : ''}.`);
  const roleWord: Record<string, string> = { date: 'date', measure: 'number to measure', dimension: 'category', identifier: 'identifier', ignore: 'not used' };
  ans.blocks.push(
    tableOf(
      ['Column', 'Type', 'What it is'],
      p.cols.filter((c) => !model.ds.columns.find((x) => x.name === c.name)?.hidden).map((c) => [c.name, c.type, `${roleWord[c.role] ?? c.role}${c.role === 'dimension' ? ` (${c.distinct} values)` : ''}`]),
    ),
  );
  ans.blocks.push({ type: 'bullets', items: [`Measures I can answer with: ${model.measures.map((m) => m.name).join(', ')}`, `Ways to break it down: ${model.dims.slice(0, 6).map((c) => c.name).join(', ') || 'none found'}`] });
  ans.data = { rows: model.ds.rollup?.sourceRows ?? model.ds.rows.length, columns: model.ds.columns.filter((c) => !c.hidden).length };
  ans.how = 'About this dataset';
}

function answerUnknown(model: Model, it: Interp, ans: Answer) {
  ans.ok = false;
  say(ans, 'I could not tell what you want to know. I understand questions about the measures and categories in this data — and I would rather say so than guess.');
  if (it.didYouMean.length) say(ans, `Did you mean ${it.didYouMean.map((w) => `"${w}"`).join(' or ')}?`);
  ans.blocks.push({
    type: 'bullets',
    items: [`Measures: ${model.measures.slice(0, 6).map((m) => m.name).join(', ')}`, `Categories: ${model.dims.slice(0, 5).map((c) => c.name).join(', ') || 'none'}`],
  });
  say(ans, 'Try one of these:');
  ans.followups = starterQuestions(model).slice(0, 4);
  ans.how = '';
}

// ---- values -------------------------------------------------------------------

function answerValues(model: Model, it: Interp, ans: Answer) {
  const d = it.dims[0];
  const col = colOf(model, d.name);
  const counts = new Map<string, number>();
  const w = model.ds.rollup ? weightOf(model.ds.rollup) : () => 1;
  for (const r of model.ds.rows) {
    const v = r[d.name];
    if (v === null || v === undefined || v === '') continue;
    const k = String(v);
    counts.set(k, (counts.get(k) ?? 0) + w(r));
  }
  const list = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  say(ans, `**${col.name}** has ${bold(String(list.length))} different value${list.length === 1 ? '' : 's'}${list.length > 12 ? ' — the most common are:' : ':'}`);
  ans.blocks.push(tableOf([col.name, 'Rows'], list.slice(0, 20).map(([k, n]) => [k, n.toLocaleString('en-US')]), list.length > 20 ? `Showing 20 of ${list.length}.` : undefined));
  ans.data = { column: col.name, distinct: list.length, values: list.map(([k]) => k) };
  ans.how = `Distinct values of ${col.name}`;
  if (it.metrics.length === 0) it.metrics = [{ ...metricOfPrimary(model) }];
}
const metricOfPrimary = (model: Model): Metric => ({
  key: model.primary.id,
  label: model.primary.name,
  vf: { id: model.primary.id, measure: model.primary.id },
  fmt: model.primary.format,
  measure: model.primary,
  additive: true,
});

// ---- total --------------------------------------------------------------------

function answerTotal(model: Model, it: Interp, ans: Answer) {
  const span = it.time ?? null;
  const rows = rowsOf(model, filtersFor(model, it, span));
  const vals = scalars(model, rows, it.metrics);
  const prevSpan = span ? previousSpan(span) : undefined;
  const prevRows = prevSpan ? rowsOf(model, filtersFor(model, it, prevSpan)) : [];
  const prevVals = prevSpan && prevRows.length ? scalars(model, prevRows, it.metrics) : undefined;
  const scope = scopeText(model, it, span);
  const data: Record<string, number | null> = {};
  it.metrics.forEach((m, i) => {
    data[m.label] = vals[i];
    const ch = prevVals ? change(model, m, vals[i], prevVals[i]) : undefined;
    ans.blocks.push({
      type: 'stat',
      label: m.label,
      value: fmtMetric(model, m, vals[i]),
      sub: ch && prevSpan && ch.text !== 'n/a' ? `${ch.text} vs ${prevSpan.label}` : scope,
      tone: ch?.tone,
    });
  });
  if (!rows.length) {
    say(ans, `There are no rows for ${scope}, so there is nothing to total.`);
    ans.ok = false;
  } else {
    const m = it.metrics[0];
    const sp = scopePhrase(it, span);
    let line = `${bold(m.label)} is ${bold(fmtMetric(model, m, vals[0]))}${sp || ` ${scope}`}.`;
    // one slice of a bigger whole: say how big a slice
    if (it.filters.length && m.additive) {
      const whole = scalar(model, rowsOf(model, filtersFor(model, it, span, false)), m);
      if (whole && vals[0] !== null) {
        line += ` That is ${bold(`${((vals[0] / whole) * 100).toFixed(1)}%`)} of the ${span ? `${span.label} ` : 'overall '}total (${fmtMetric(model, m, whole)}).`;
        data.shareOfWhole = vals[0] / whole;
      }
    }
    say(ans, line);
    if (it.metrics.length === 1 && prevVals && prevSpan) {
      const ch = change(model, m, vals[0], prevVals[0]);
      if (ch.text !== 'n/a') say(ans, `That is ${bold(ch.text)} compared with ${prevSpan.label} (${fmtMetric(model, m, prevVals[0])}).`);
    }
  }
  ans.data = { values: data, rows: rows.length };
  ans.visual = mkVisual(model, {
    type: it.metrics.length > 1 ? 'table' : 'card',
    title: `${metricNames(it.metrics)}${scope.startsWith('across') ? '' : ` · ${scope}`}`,
    metrics: it.metrics,
    filters: filtersFor(model, it, span),
  });
}

// ---- breakdown / rank / share -------------------------------------------------

function answerGroups(model: Model, it: Interp, ans: Answer) {
  const span = it.time ?? null;
  const baseFilters = filtersFor(model, it, span);
  const rows = rowsOf(model, baseFilters);
  const m = it.metrics[0];
  const metrics = it.intent === 'rank' || it.intent === 'share' ? [m] : it.metrics;
  const scope = scopeText(model, it, span);

  // "what share of revenue is Luzon?" — no grouping, just a slice of the whole
  if (it.intent === 'share' && !it.dims.length && it.filters.length) {
    const whole = scalar(model, rowsOf(model, filtersFor(model, it, span, false)), m);
    const part = scalar(model, rows, m);
    if (!m.additive) return answerTotal(model, { ...it, intent: 'total' }, ans);
    if (!whole || part === null) {
      say(ans, 'There is nothing to take a share of here.');
      ans.ok = false;
      return;
    }
    const f = it.filters.map((x) => x.label).join(', ');
    say(ans, `${bold(f)} accounts for ${bold(`${((part / whole) * 100).toFixed(1)}%`)} of ${m.label}${span ? ` in ${span.label}` : ''} (${fmtMetric(model, m, part)} of ${fmtMetric(model, m, whole)}).`);
    ans.blocks.push({ type: 'stat', label: `${f} share of ${m.label}`, value: `${((part / whole) * 100).toFixed(1)}%`, sub: `${fmtMetric(model, m, part)} of ${fmtMetric(model, m, whole)}` });
    ans.data = { share: part / whole, part, whole };
    return;
  }

  const d = it.dims[0];
  const col = colOf(model, d.name);
  const dateDim = col.type === 'date';
  const dims: DimField[] = [dimField(d)];
  if (it.dims[1] && it.intent === 'breakdown' && !dateDim) dims.push(dimField(it.dims[1]));

  let share = it.intent === 'share';
  if (share && !m.additive) {
    it.notes.push(`${m.label} is a ratio, so it does not add up to a whole; I show it by ${d.name} instead of as a share.`);
    share = false;
  }
  const wantTop = it.intent === 'rank' ? (it.singular ? 5 : it.topN ?? 5) : undefined;
  const sortDir = it.dir;
  let groups = groupBy(model, rows, dims, metrics, dateDim ? { by: 'axis', dir: 'asc' } : { by: 'value', dir: sortDir });
  if (dateDim) {
    const partial = groups.filter((g) => isPartial(model, d.grain, g.keys[0] as number));
    if (partial.length && it.intent === 'rank') {
      groups = groups.filter((g) => !partial.includes(g));
      it.notes.push(`I left out ${partial.map((g) => g.labels[0]).join(' and ')}: the data does not cover the whole period, so it cannot be compared fairly.`);
    }
    if (it.intent === 'rank') groups.sort((a, b) => ((num(b.vals[m.vf.id]) ?? -Infinity) - (num(a.vals[m.vf.id]) ?? -Infinity)) * (sortDir === 'asc' ? -1 : 1));
  }
  // with two groupings, rank the first one by its total
  const twoDims = dims.length === 2;
  if (!groups.length) {
    say(ans, `There is no data for ${scope}.`);
    ans.ok = false;
    return;
  }
  const total = m.additive ? scalar(model, rows, m) : null;

  if (twoDims) {
    const cols = [dims[0].field, dims[1].field, ...metrics.map((x) => x.label)];
    const rowsOut = groups.slice(0, MAX_TABLE * 2).map((g) => [...g.labels, ...metrics.map((x) => fmtMetric(model, x, num(g.vals[x.vf.id])))]);
    say(ans, `${bold(m.label)} by ${bold(dims[0].field)} and ${bold(dims[1].field)} ${scopePhrase(it, span)} — ${groups.length} combinations.`);
    ans.blocks.push(tableOf(cols, rowsOut, groups.length > MAX_TABLE * 2 ? `Showing ${MAX_TABLE * 2} of ${groups.length}.` : undefined));
    ans.data = { rows: groups.map((g) => ({ labels: g.labels, vals: metrics.map((x) => num(g.vals[x.vf.id])) })) };
    ans.visual = mkVisual(model, { type: 'column', title: `${m.label} by ${dims[0].field} and ${dims[1].field}`, axis: [{ name: dims[0].field }], legend: { name: dims[1].field }, metrics: [m], filters: baseFilters, options: { stacked: true } });
    return;
  }

  const shown = groups.slice(0, wantTop ?? MAX_TABLE);
  const lead = shown[0];
  const leadVal = num(lead.vals[m.vf.id]);
  const sharePct = (v: number | null) => (v !== null && total ? `${((v / total) * 100).toFixed(1)}%` : '');
  const what = dateDim ? (d.grain ? grainWord[d.grain] : 'period') : d.name;
  const whatPl = plural(what);

  // headline
  if (it.intent === 'rank') {
    const adj = it.dir === 'asc' ? 'lowest' : 'highest';
    if (it.singular) {
      say(ans, `${bold(lead.labels[0])} has the ${adj} ${bold(m.label)}${span ? ` in ${span.label}` : ''}: ${bold(fmtMetric(model, m, leadVal))}${total && leadVal !== null ? ` (${sharePct(leadVal)} of the total)` : ''}.`);
      if (groups[1]) say(ans, `Next is ${groups[1].labels[0]} at ${fmtMetric(model, m, num(groups[1].vals[m.vf.id]))}.`);
    } else {
      say(ans, `${it.dir === 'asc' ? 'Bottom' : 'Top'} ${shown.length} ${shown.length === 1 ? what : whatPl} by ${bold(m.label)}${span ? ` in ${span.label}` : ''}: ${bold(lead.labels[0])} ${it.dir === 'asc' ? 'is lowest' : 'leads'} with ${bold(fmtMetric(model, m, leadVal))}${total && leadVal !== null ? ` (${sharePct(leadVal)} of the total)` : ''}.`);
    }
  } else if (share) {
    const top3 = shown.slice(0, 3).reduce((a, g) => a + (num(g.vals[m.vf.id]) ?? 0), 0);
    say(ans, `${bold(lead.labels[0])} is the biggest slice of ${m.label} at ${bold(sharePct(leadVal))}${shown.length > 3 && total ? `; the top 3 together make up ${bold(`${((top3 / total) * 100).toFixed(0)}%`)}` : ''}.`);
  } else {
    say(ans, `${bold(m.label)} by ${bold(what)}${scopePhrase(it, span)}: ${bold(lead.labels[0])} ${it.dir === 'asc' ? 'is lowest' : 'is highest'} at ${bold(fmtMetric(model, m, leadVal))}${total && leadVal !== null && metrics.length === 1 ? ` (${sharePct(leadVal)} of the total)` : ''}.`);
    const last = groups[groups.length - 1];
    if (groups.length > 2 && !dateDim && last !== lead) say(ans, `The lowest is ${last.labels[0]} at ${fmtMetric(model, m, num(last.vals[m.vf.id]))}.`);
  }

  const cols = [d.grain ? grainWord[d.grain].replace(/^./, (c) => c.toUpperCase()) : d.name, ...metrics.map((x) => x.label)];
  if (share || (m.additive && metrics.length === 1 && total && groups.length > 1)) cols.push('Share');
  const body = shown.map((g) => {
    const r = [g.labels[0], ...metrics.map((x) => fmtMetric(model, x, num(g.vals[x.vf.id])))];
    if (cols.length > r.length) r.push(sharePct(num(g.vals[m.vf.id])));
    return r;
  });
  const hidden = groups.length - shown.length;
  ans.blocks.push(tableOf(cols, body, hidden > 0 ? `Showing ${shown.length} of ${groups.length}.` : undefined));

  ans.data = {
    rows: groups.map((g) => ({ label: g.labels[0], key: g.keys[0], vals: metrics.map((x) => num(g.vals[x.vf.id])) })),
    total,
    count: groups.length,
  };

  // the chart
  let type: VisualType;
  let options: Visual['options'] = {};
  if (dateDim) type = it.intent === 'rank' ? 'bar' : 'column';
  else if (share && groups.length <= 7) type = 'donut';
  else if (it.intent === 'rank' || groups.length > 6) type = 'bar';
  else type = 'column';
  if (!dateDim) options = { sortBy: 'value', sortDir: sortDir, topN: wantTop ?? (groups.length > 12 ? 12 : undefined) };
  const titleBase = `${metrics.map((x) => x.label).join(' and ')} by ${d.grain ? grainWord[d.grain] : d.name}`;
  ans.visual = mkVisual(model, {
    type,
    title: it.intent === 'rank' ? (it.singular ? `${whatPl} ranked by ${m.label}` : `${it.dir === 'asc' ? 'Bottom' : 'Top'} ${wantTop} ${whatPl} by ${m.label}`) + (span ? ` · ${span.label}` : '') : span ? `${titleBase} · ${span.label}` : titleBase,
    axis: [d],
    metrics,
    filters: baseFilters,
    options,
  });
}

// ---- trend --------------------------------------------------------------------

function answerTrend(model: Model, it: Interp, ans: Answer) {
  const dm = model.date!;
  const span = it.time ?? null;
  const d = it.dims[0];
  const grain = d.grain ?? it.grain ?? defaultGrain(model);
  const m = it.metrics[0];
  const baseFilters = filtersFor(model, it, span);
  const rows = rowsOf(model, baseFilters);
  const legend = it.dims[1];
  const groupsAll = groupBy(model, rows, [{ field: dm.col, grain }], [m], { by: 'axis', dir: 'asc' });
  if (!groupsAll.length) {
    say(ans, `There is no data for ${scopeText(model, it, span)}.`);
    ans.ok = false;
    return;
  }
  const series = groupsAll.map((g) => ({ key: g.keys[0] as number, label: g.labels[0], v: num(g.vals[m.vf.id]), partial: isPartial(model, grain, g.keys[0] as number) }));
  const full = series.filter((s) => !s.partial && s.v !== null);
  const unit = grainWord[grain];
  const first = series[0].label;
  const last = series[series.length - 1].label;
  const rangeTxt = series.length > 1 ? `${first} to ${last}` : first;

  let head = `${bold(m.label)} by ${unit}, ${rangeTxt}`;
  if (m.additive) {
    const tot = scalar(model, rows, m);
    head += `: ${bold(fmtMetric(model, m, tot))} in total`;
  }
  head += `${scopePhrase(it, span)}.`.replace(/^\./, '.');
  say(ans, head);

  if (full.length >= 2) {
    const peak = full.reduce((a, b) => (b.v! > a.v! ? b : a));
    const low = full.reduce((a, b) => (b.v! < a.v! ? b : a));
    const lastFull = full[full.length - 1];
    const prevFull = full[full.length - 2];
    const ch = change(model, m, lastFull.v, prevFull.v);
    const firstFull = full[0];
    const overall = change(model, m, lastFull.v, firstFull.v);
    const bits = [
      `Highest: ${bold(peak.label)} (${fmtMetric(model, m, peak.v)})`,
      `lowest: ${bold(low.label)} (${fmtMetric(model, m, low.v)})`,
      `latest full ${unit} ${bold(lastFull.label)} is ${bold(ch.text)} on ${prevFull.label}`,
    ];
    if (full.length >= 4 && overall.pct !== null) bits.push(`from ${firstFull.label} to ${lastFull.label} it is ${bold(overall.text)}`);
    say(ans, bits.join('; ') + '.');
    ans.data.peak = { label: peak.label, v: peak.v };
    ans.data.low = { label: low.label, v: low.v };
    ans.data.latestChange = ch.pct;
  }
  if (series.some((s) => s.partial)) {
    const p = series.filter((s) => s.partial).map((s) => s.label);
    it.notes.push(`${p.join(' and ')} ${p.length > 1 ? 'are' : 'is'} only partly covered by the data, so ${p.length > 1 ? 'they are' : 'it is'} left out of the comparisons above.`);
  }
  const showN = 12;
  const shown = series.slice(-showN);
  ans.blocks.push(
    tableOf(
      [unit.replace(/^./, (c) => c.toUpperCase()), m.label],
      shown.map((s) => [s.label + (s.partial ? ' (partial)' : ''), fmtMetric(model, m, s.v)]),
      series.length > showN ? `Showing the latest ${showN} of ${series.length}.` : undefined,
    ),
  );
  ans.data = { ...ans.data, series: series.map((s) => ({ label: s.label, key: s.key, v: s.v, partial: s.partial })), grain };
  ans.visual = mkVisual(model, {
    type: m.additive && series.length <= 8 ? 'column' : 'line',
    title: `${m.label} by ${unit}${legend ? ` and ${legend.name}` : ''}${span ? ` · ${span.label}` : ''}`,
    axis: [{ name: dm.col, grain }],
    legend: legend ? { name: legend.name } : undefined,
    metrics: [m],
    filters: baseFilters,
  });
}

// ---- compare ------------------------------------------------------------------

/** Two periods to compare: what was asked, else the latest complete month against the one before. */
function periodsFor(model: Model, it: Interp, ans: Answer): { a: TimeSpan; b: TimeSpan } | null {
  const dm = model.date;
  if (!dm) return null;
  let a = it.time;
  let b = it.time2;
  if (!a) {
    a = monthSpan(dm.latestMonth);
    ans.notes.push(`No period given, so I compared ${a.label} (the latest complete month in your data) with the month before.`);
  }
  if (!b) b = previousSpan(a);
  else if (a.min < b.min) [a, b] = [b, a]; // "2023 vs 2024" reads as 2024 compared with 2023
  if (!b) return null;
  if (a.open && !it.time2) return null;
  if (b.max < dm.cov.min || b.min > dm.cov.max) {
    ans.notes.push(`The data has nothing for ${b.label}, so there is nothing to compare ${a.label} with.`);
    return null;
  }
  return { a, b };
}

function answerCompare(model: Model, it: Interp, ans: Answer) {
  const m = it.metrics[0];
  const metrics = it.metrics;

  // two values of one column: "Luzon vs Visayas"
  if (it.compareValues) {
    const cv = it.compareValues;
    const span = it.time ?? null;
    const f: Filter[] = [...filtersFor(model, it, span), { id: nextId('ask_v'), field: cv.col, kind: 'in', values: [cv.a, cv.b] }];
    const rows = rowsOf(model, f);
    const groups = groupBy(model, rows, [{ field: cv.col }], metrics, { by: 'value', dir: 'desc' });
    const ga = groups.find((g) => g.labels[0] === cv.a);
    const gb = groups.find((g) => g.labels[0] === cv.b);
    const va = ga ? num(ga.vals[m.vf.id]) : null;
    const vb = gb ? num(gb.vals[m.vf.id]) : null;
    const diff = va !== null && vb !== null ? va - vb : null;
    const ch = change(model, m, va, vb);
    if (va === null && vb === null) {
      say(ans, `I found no data for ${cv.a} or ${cv.b}${span ? ` in ${span.label}` : ''}.`);
      ans.ok = false;
      return;
    }
    say(ans, `${bold(m.label)}: ${bold(cv.a)} ${fmtMetric(model, m, va)} vs ${bold(cv.b)} ${fmtMetric(model, m, vb)}${diff !== null ? ` — ${cv.a} is ${bold(ch.text.replace('up', 'higher by').replace('down', 'lower by'))} (${signed(model, m, diff)})` : ''}${scopePhrase(it, span)}.`);
    ans.blocks.push(
      tableOf(
        [cv.col, ...metrics.map((x) => x.label)],
        [cv.a, cv.b].map((v) => {
          const g = groups.find((x) => x.labels[0] === v);
          return [v, ...metrics.map((x) => fmtMetric(model, x, g ? num(g.vals[x.vf.id]) : null))];
        }),
      ),
    );
    ans.data = { a: va, b: vb, diff, pct: ch.pct };
    ans.visual = mkVisual(model, { type: 'column', title: `${m.label}: ${cv.a} vs ${cv.b}`, axis: [{ name: cv.col }], metrics: [m], filters: f, options: { sortBy: 'value', sortDir: 'desc' } });
    return;
  }

  const per = periodsFor(model, it, ans);
  if (!per) {
    if (!ans.notes.some((n) => n.startsWith('The data has nothing'))) ans.notes.push('I need two periods to compare (for example "2023 vs 2024"), so I show a plain total instead.');
    return answerTotal(model, { ...it, intent: 'total' }, ans);
  }
  const { a, b } = per;
  const d = it.dims[0] && !isDateDim(model, it.dims[0]) ? it.dims[0] : undefined;
  const rowsA = rowsOf(model, filtersFor(model, it, a));
  const rowsB = rowsOf(model, filtersFor(model, it, b));
  if (!rowsA.length && !rowsB.length) {
    say(ans, `There is no data for ${a.label} or ${b.label}.`);
    ans.ok = false;
    return;
  }
  const vA = scalars(model, rowsA, metrics);
  const vB = scalars(model, rowsB, metrics);
  const scope = it.filters.length ? ` (${it.filters.map((f) => f.label).join(', ')})` : '';
  const ch0 = change(model, m, vA[0], vB[0]);
  say(ans, `${bold(m.label)}${scope}: ${bold(a.label)} ${bold(fmtMetric(model, m, vA[0]))} vs ${b.label} ${fmtMetric(model, m, vB[0])} — ${bold(ch0.text)}${vA[0] !== null && vB[0] !== null ? ` (${signed(model, m, vA[0] - vB[0])})` : ''}.`);
  if (!rowsB.length) it.notes.push(`The data has nothing for ${b.label}, so there is nothing to compare ${a.label} with.`);
  ans.data = { a: vA[0], b: vB[0], pct: ch0.pct, periodA: a.label, periodB: b.label };

  if (!d) {
    ans.blocks.push(
      tableOf(
        ['Measure', a.label, b.label, 'Change', '%'],
        metrics.map((x, i) => {
          const c = change(model, x, vA[i], vB[i]);
          return [x.label, fmtMetric(model, x, vA[i]), fmtMetric(model, x, vB[i]), vA[i] !== null && vB[i] !== null ? signed(model, x, vA[i]! - vB[i]!) : '–', c.pct === null ? c.text : x.fmt === 'percent' ? c.text.replace(/^(up|down) /, '') : `${c.pct > 0 ? '+' : '−'}${(abs(c.pct) * 100).toFixed(1)}%`];
        }),
      ),
    );
  } else {
    const ga = groupBy(model, rowsA, [dimField(d)], [m]);
    const gb = groupBy(model, rowsB, [dimField(d)], [m]);
    const keys = new Map<string, { label: string; a: number | null; b: number | null }>();
    for (const g of ga) keys.set(String(g.keys[0]), { label: g.labels[0], a: num(g.vals[m.vf.id]), b: null });
    for (const g of gb) {
      const e = keys.get(String(g.keys[0])) ?? { label: g.labels[0], a: null, b: null };
      e.b = num(g.vals[m.vf.id]);
      keys.set(String(g.keys[0]), e);
    }
    const list = [...keys.values()].sort((x, y) => abs((y.a ?? 0) - (y.b ?? 0)) - abs((x.a ?? 0) - (x.b ?? 0)));
    ans.blocks.push(
      tableOf(
        [d.name, a.label, b.label, 'Change', '%'],
        list.slice(0, MAX_TABLE).map((e) => {
          const c = change(model, m, e.a, e.b);
          const dd = (e.a ?? 0) - (e.b ?? 0);
          return [e.label, fmtMetric(model, m, e.a), fmtMetric(model, m, e.b), signed(model, m, dd), c.pct === null ? c.text : m.fmt === 'percent' ? c.text.replace(/^(up|down) /, '') : `${c.pct > 0 ? '+' : '−'}${(abs(c.pct) * 100).toFixed(1)}%`];
        }),
        list.length > MAX_TABLE ? `Showing the ${MAX_TABLE} biggest movers of ${list.length}.` : 'Sorted by size of change.',
      ),
    );
    const mover = list[0];
    if (mover) say(ans, `The biggest mover is ${bold(mover.label)} (${signed(model, m, (mover.a ?? 0) - (mover.b ?? 0))}).`);
    ans.data.rows = list.map((e) => ({ label: e.label, a: e.a, b: e.b }));
  }

  // chart: both periods, over a date axis (or side by side per category)
  const sameKind = a.kind === b.kind && a.kind !== 'range' && a.key !== undefined && b.key !== undefined;
  const grain: Grain | undefined = a.kind === 'year' ? 'year' : a.kind === 'quarter' ? 'quarter' : a.kind === 'month' ? 'month' : undefined;
  const dmCol = model.date!.col;
  const periodFilter: Filter = sameKind && grain
    ? { id: nextId('ask_t'), field: dmCol, grain, kind: 'in', values: [a.key!, b.key!] }
    : { id: nextId('ask_t'), field: dmCol, kind: 'range', min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) };
  const chartGrain: Grain = grain ?? 'month';
  const vf = [...valueFilters(it), periodFilter];
  ans.visual = d
    ? mkVisual(model, { type: 'column', title: `${m.label} by ${d.name}: ${a.label} vs ${b.label}`, axis: [{ name: d.name }], legend: { name: dmCol, grain: chartGrain }, metrics: [m], filters: vf })
    : mkVisual(model, { type: 'column', title: `${m.label}: ${a.label} vs ${b.label}`, axis: [{ name: dmCol, grain: chartGrain }], metrics: [m], filters: vf });
}

// ---- why did it change --------------------------------------------------------

function answerWhy(model: Model, it: Interp, ans: Answer) {
  const m = it.metrics[0];
  const per = periodsFor(model, it, ans);
  if (!per || !model.date) {
    say(ans, 'To explain a change I need two periods to look at — for example "Why did revenue drop in March?" — and a date column in the data.');
    ans.ok = false;
    return;
  }
  const { a, b } = per;
  const rowsA = rowsOf(model, filtersFor(model, it, a));
  const rowsB = rowsOf(model, filtersFor(model, it, b));
  const vA = scalar(model, rowsA, m);
  const vB = scalar(model, rowsB, m);
  if (vA === null || vB === null || (!rowsA.length && !rowsB.length)) {
    say(ans, `There is not enough data in ${a.label} and ${b.label} to explain a change.`);
    ans.ok = false;
    return;
  }
  const ch = change(model, m, vA, vB);
  const delta = vA - vB;
  const flat = ch.tone === 'flat' || (ch.pct !== null && abs(ch.pct) < 0.01 && m.fmt !== 'percent');
  say(ans, `${bold(m.label)} ${flat ? 'barely moved' : `is ${bold(ch.text)}`} in ${bold(a.label)}: ${fmtMetric(model, m, vA)} vs ${fmtMetric(model, m, vB)} in ${b.label} (${signed(model, m, delta)}).`);
  ans.data = { a: vA, b: vB, delta, pct: ch.pct, periodA: a.label, periodB: b.label };
  const askedDrop = /\b(drop|dropped|fall|fell|decline|declined|decrease|decreased|down|dip|dipped|lower|worse)\b/i.test(it.question);
  const askedRise = /\b(rise|rose|increase|increased|grew|grow|up|spike|spiked|higher|better)\b/i.test(it.question);
  if (!flat && askedDrop && delta > 0) say(ans, `Note: you asked about a drop, but ${m.label} actually went up in ${a.label}.`);
  if (!flat && askedRise && !askedDrop && delta < 0) say(ans, `Note: you asked about a rise, but ${m.label} actually went down in ${a.label}.`);

  const bullets: string[] = [];
  // volume vs. value per order
  const cm = metricOfCount(model);
  if (m.additive && cm && cm.key !== m.key && vB !== 0) {
    const cA = scalar(model, rowsA, cm);
    const cB = scalar(model, rowsB, cm);
    if (cA && cB && cA > 0 && cB > 0) {
      const rA = vA / cA;
      const rB = vB / cB;
      const volume = (cA - cB) * rB;
      const rate = (rA - rB) * cA;
      const cc = change(model, cm, cA, cB);
      const rc = change(model, { ...m, fmt: m.fmt }, rA, rB);
      bullets.push(`${cm.label}: ${fmtMetric(model, cm, cB)} → ${fmtMetric(model, cm, cA)} (${cc.text}) — worth ${signed(model, m, volume)} of the change.`);
      bullets.push(`${m.label} per ${model.entity.singular}: ${fmtMetric(model, m, rB)} → ${fmtMetric(model, m, rA)} (${rc.text}) — worth ${signed(model, m, rate)}.`);
      ans.data.volume = volume;
      ans.data.rate = rate;
    }
  }

  // which categories moved it
  const cands = [...it.dims.filter((x) => !isDateDim(model, x)).map((x) => model.dims.find((c) => c.name === x.name)!).filter(Boolean), ...model.dims.filter((c) => !c.workflow)]
    .filter((c, i, arr) => c && arr.findIndex((z) => z.name === c.name) === i && c.type === 'text' && c.distinct >= 2 && c.distinct <= 300)
    .slice(0, 4);
  type Mover = { label: string; a: number; b: number; d: number };
  const results: { dim: string; score: number; movers: Mover[] }[] = [];
  for (const c of cands) {
    const ga = groupBy(model, rowsA, [{ field: c.name }], [m]);
    const gb = groupBy(model, rowsB, [{ field: c.name }], [m]);
    const map = new Map<string, Mover>();
    for (const g of ga) map.set(String(g.keys[0]), { label: g.labels[0], a: num(g.vals[m.vf.id]) ?? 0, b: 0, d: 0 });
    for (const g of gb) {
      const e = map.get(String(g.keys[0])) ?? { label: g.labels[0], a: 0, b: 0, d: 0 };
      e.b = num(g.vals[m.vf.id]) ?? 0;
      map.set(String(g.keys[0]), e);
    }
    const movers = [...map.values()].map((e) => ({ ...e, d: e.a - e.b })).sort((x, y) => abs(y.d) - abs(x.d));
    const tot = movers.reduce((s, e) => s + abs(e.d), 0);
    if (!tot) continue;
    // a dimension "explains" the change when a couple of its values carry most of the movement
    const score = (abs(movers[0].d) + (movers[1] ? abs(movers[1].d) : 0)) / tot - c.distinct * 0.002;
    results.push({ dim: c.name, score, movers });
  }
  results.sort((x, y) => y.score - x.score);
  const best = results[0];
  if (best && abs(delta) > 0) {
    const movers = best.movers.slice(0, 5);
    if (m.additive) {
      const same = movers.filter((e) => Math.sign(e.d) === Math.sign(delta)).slice(0, 2);
      if (same.length) bullets.push(`By ${best.dim}, ${same.map((e) => `${bold(e.label)} (${signed(model, m, e.d)}${e.d / delta <= 1 ? `, ${Math.round((e.d / delta) * 100)}% of the change` : ''})`).join(' and ')} drove most of it.`);
      const opp = movers.find((e) => Math.sign(e.d) === -Math.sign(delta));
      if (opp) bullets.push(`Pulling the other way: ${bold(opp.label)} (${signed(model, m, opp.d)}).`);
    } else {
      bullets.push(`By ${best.dim}, the biggest shift is ${bold(movers[0].label)} (${fmtMetric(model, m, movers[0].b)} → ${fmtMetric(model, m, movers[0].a)}).`);
    }
    ans.blocks.push({ type: 'bullets', items: bullets });
    ans.blocks.push(
      tableOf(
        [best.dim, b.label, a.label, 'Change'],
        movers.map((e) => [e.label, fmtMetric(model, m, e.b), fmtMetric(model, m, e.a), signed(model, m, e.d)]),
        `Biggest movers by ${best.dim}.`,
      ),
    );
    ans.data.movers = { dim: best.dim, rows: best.movers.slice(0, 5) };
  } else if (bullets.length) ans.blocks.push({ type: 'bullets', items: bullets });
  if (!bullets.length && !best) say(ans, 'I could not find a category that explains it — the change is spread evenly.');

  const pad = a.kind === 'month' || a.kind === 'quarter' ? 5 : 0;
  const lo = Math.min(a.min, b.min);
  const start = pad ? Date.UTC(new Date(lo).getUTCFullYear(), new Date(lo).getUTCMonth() - pad, 1) : lo;
  const range: Filter = { id: nextId('ask_t'), field: model.date.col, kind: 'range', min: start, max: Math.max(a.max, b.max) };
  ans.visual = mkVisual(model, {
    type: 'column',
    title: `${m.label} by ${a.kind === 'year' ? 'quarter' : 'month'}`,
    axis: [{ name: model.date.col, grain: a.kind === 'year' ? 'quarter' : 'month' }],
    metrics: [m],
    filters: [...valueFilters(it), range],
  });
  ans.how = `Why ${m.label} changed · ${a.label} vs ${b.label}`;
}

function metricOfCount(model: Model): Metric | undefined {
  const c = model.count;
  if (!c) return undefined;
  return { key: c.id, label: c.name, vf: { id: c.id, measure: c.id }, fmt: c.format, measure: c, additive: false };
}

// ---- anything unusual ---------------------------------------------------------

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length ? (s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2) : 0;
};

function answerAnomaly(model: Model, it: Interp, ans: Answer) {
  const dm = model.date;
  const m = it.metrics[0] ?? metricOfPrimary(model);
  it.metrics = [m];
  if (!dm) {
    say(ans, 'Checking for unusual months needs a date column, and this data has none.');
    ans.ok = false;
    return;
  }
  const rows = rowsOf(model, filtersFor(model, it, it.time));
  const groups = groupBy(model, rows, [{ field: dm.col, grain: 'month' }], [m], { by: 'axis', dir: 'asc' });
  const series = groups.filter((g) => dm.cov.complete.includes(g.keys[0] as number) && num(g.vals[m.vf.id]) !== null).map((g) => ({ label: g.labels[0], v: num(g.vals[m.vf.id])! }));
  const flagged: { label: string; v: number; exp: number; rel: number; z: number }[] = [];
  if (series.length >= 6) {
    const resid: { i: number; rel: number; exp: number }[] = [];
    for (let i = 3; i < series.length; i++) {
      const exp = median([series[i - 1].v, series[i - 2].v, series[i - 3].v]);
      if (exp > 0) resid.push({ i, rel: (series[i].v - exp) / exp, exp });
    }
    const med = median(resid.map((r) => r.rel));
    const mad = median(resid.map((r) => abs(r.rel - med))) * 1.4826;
    const scale = Math.max(mad, 0.05);
    for (const r of resid) {
      const z = (r.rel - med) / scale;
      if ((abs(z) >= 2.5 && abs(r.rel) >= 0.15) || (abs(z) >= 2 && abs(r.rel) >= 0.4)) flagged.push({ label: series[r.i].label, v: series[r.i].v, exp: r.exp, rel: r.rel, z });
    }
    flagged.sort((a, b) => abs(b.z) - abs(a.z));
    flagged.length = Math.min(flagged.length, 4);
    flagged.sort((a, b) => series.findIndex((s) => s.label === a.label) - series.findIndex((s) => s.label === b.label));
  }
  if (series.length < 6) {
    say(ans, `There are only ${series.length} complete months of data, which is too few to say what is normal. Months need at least 6 to compare.`);
  } else if (!flagged.length) {
    say(ans, `No month is an extreme outlier: every month of ${bold(m.label)} is within its usual swing compared with the 3 months before it (${series.length} complete months checked).`);
  } else {
    say(ans, `${bold(String(flagged.length))} month${flagged.length > 1 ? 's' : ''} of ${bold(m.label)} stand${flagged.length === 1 ? 's' : ''} out against the 3 months before:`);
    ans.blocks.push(
      tableOf(
        ['Month', m.label, 'Expected', 'Difference'],
        flagged.map((f) => [f.label, fmtMetric(model, m, f.v), fmtMetric(model, m, f.exp), `${f.rel > 0 ? '+' : '−'}${(abs(f.rel) * 100).toFixed(0)}%`]),
        'Expected = the median of the 3 months before.',
      ),
    );
  }
  if (series.length >= 3) {
    const swings = series
      .slice(1)
      .map((s2, i) => ({ label: s2.label, from: series[i].label, rel: series[i].v ? (s2.v - series[i].v) / abs(series[i].v) : 0 }))
      .sort((a, b) => abs(b.rel) - abs(a.rel))
      .slice(0, 3);
    say(ans, 'Biggest month-to-month swings:');
    ans.blocks.push({ type: 'bullets', items: swings.map((x) => `${bold(x.label)} ${x.rel >= 0 ? '+' : '−'}${(abs(x.rel) * 100).toFixed(0)}% vs ${x.from}`) });
    ans.data.swings = swings;
  }
  const extra = model.insights.slice(0, 3);
  if (extra.length) {
    say(ans, 'Other findings from the automatic analysis:');
    ans.blocks.push({ type: 'bullets', items: extra });
  }
  ans.data = { ...ans.data, flagged, months: series.length };
  ans.visual = mkVisual(model, { type: 'line', title: `${m.label} by month`, axis: [{ name: dm.col, grain: 'month' }], metrics: [m], filters: filtersFor(model, it, it.time) });
  ans.how = `Unusual months · ${m.label}`;
}

// ------------------------------------------------------------------ follow-up suggestions

export function followupsFor(model: Model, it: Interp): string[] {
  const m = it.metrics[0]?.label ?? model.primary.name;
  const out: string[] = [];
  const d0 = model.dims[0]?.name;
  const d1 = model.dims.find((c) => c.name !== it.dims[0]?.name && c.name !== d0)?.name ?? model.dims[1]?.name;
  const cur = it.dims[0]?.name;
  const other = model.dims.find((c) => c.name !== cur)?.name;
  switch (it.intent) {
    case 'total':
      if (d0) out.push(`${m} by ${d0}`);
      if (model.date) out.push(`${m} trend by month`);
      if (d1) out.push(`Top 5 ${d1} by ${m}`);
      break;
    case 'breakdown':
    case 'rank':
      if (it.intent === 'breakdown' && cur) out.push(`Share of ${m} by ${cur}`);
      if (other) out.push(`and by ${other}?`);
      if (model.date) out.push(`${m} trend by month`);
      break;
    case 'share':
      if (cur) out.push(`Top 3 ${cur}`);
      if (model.date) out.push(`${m} trend by month`);
      break;
    case 'trend':
      if (model.date) out.push(`Why did ${m} change in ${dateKeyLabel(model.date.latestMonth, 'month')}?`);
      out.push('Anything unusual?');
      if (model.date && model.date.years.length >= 2) out.push(`Compare ${model.date.years[model.date.years.length - 1]} vs ${model.date.years[model.date.years.length - 2]}`);
      break;
    case 'compare':
      out.push('Why did it change?');
      if (d0) out.push(`and by ${d0}?`);
      break;
    case 'why':
      if (d0) out.push(`${m} by ${d0}`);
      out.push('Anything unusual?');
      break;
    case 'anomaly':
      out.push(`${m} trend by month`);
      if (d0) out.push(`${m} by ${d0}`);
      break;
    case 'values':
      if (cur) out.push(`${m} by ${cur}`);
      break;
    default:
      break;
  }
  return [...new Set(out)].slice(0, 3);
}
