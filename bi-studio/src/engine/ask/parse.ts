import type { AggFn, FormatKind, Grain, Measure, ValueField } from '../../types';
import type { ColProfile } from '../profile';
import type { Model, Ref, Span } from './model';
import { parseTime, type TimeSpan } from './time';
import { STOP, tokenize, type Tok } from './text';

export type Intent =
  | 'help'
  | 'schema'
  | 'values'
  | 'why'
  | 'anomaly'
  | 'compare'
  | 'trend'
  | 'rank'
  | 'share'
  | 'breakdown'
  | 'total'
  | 'unknown';

/** Something to compute: a measure, or a column aggregated with a function. */
export interface Metric {
  key: string;
  label: string;
  vf: ValueField;
  fmt: FormatKind;
  measure?: Measure;
  /** Parts add up to the whole (sums, counts, profit) — so shares and "what drove the change" make sense. */
  additive: boolean;
}
export interface DimSel {
  name: string;
  grain?: Grain;
}
export interface ValueFilter {
  col: string;
  values: string[];
  /** "Luzon" or "not Luzon" — what to print. */
  label: string;
}

export interface Interp {
  question: string;
  intent: Intent;
  metrics: Metric[];
  dims: DimSel[];
  filters: ValueFilter[];
  time?: TimeSpan;
  time2?: TimeSpan;
  compareValues?: { col: string; a: string; b: string };
  grain?: Grain;
  topN?: number;
  dir: 'desc' | 'asc';
  /** "which region is best?" — one answer wanted, not a list. */
  singular: boolean;
  /** Things I assumed that the person should know. */
  notes: string[];
  /** Words I could not place; the answer ignores them and says so. */
  warnings: string[];
  /** What this question borrowed from the previous one. */
  inherited: string[];
  explicitMetric: boolean;
  /** Close matches for words that were not understood. */
  didYouMean: string[];
}

const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20 };

export function metricFromMeasure(m: Measure): Metric {
  return {
    key: m.id,
    label: m.name,
    vf: { id: m.id, measure: m.id },
    fmt: m.format,
    measure: m,
    additive: !/DIVIDE|AVERAGE|DISTINCT|MEDIAN|MIN\(|MAX\(|CALCULATE|RANK|PERCENT/i.test(m.expr),
  };
}

export function metricFromColumn(c: ColProfile, fn: AggFn): Metric {
  const money = c.kind === 'money' || c.kind === 'cost' || c.kind === 'unitprice';
  const fmt: FormatKind = fn === 'count' || fn === 'distinct' ? 'integer' : money ? 'currency' : c.kind === 'rate' ? (c.fraction ? 'percent' : 'decimal2') : 'number';
  const verb: Record<AggFn, string> = { sum: 'Total', avg: 'Average', count: 'Count of', distinct: 'Distinct', min: 'Lowest', max: 'Highest', median: 'Median' };
  return { key: `${fn}:${c.name}`, label: `${verb[fn]} ${c.name}`, vf: { id: `${fn}:${c.name}`, field: c.name, fn }, fmt, additive: fn === 'sum' || fn === 'count' };
}

const has = (re: RegExp, s: string) => re.test(s);

const BY = new Set(['by', 'per', 'across', 'each', 'among', 'within', 'split', 'grouped', 'breakdown', 'broken']);
const NEG = new Set(['not', 'except', 'excluding', 'without', 'excl', 'other']);
const GRAIN_WORD: Record<string, Grain> = {
  daily: 'day', day: 'day', days: 'day',
  monthly: 'month', month: 'month', months: 'month',
  quarterly: 'quarter', quarter: 'quarter', quarters: 'quarter',
  yearly: 'year', annual: 'year', annually: 'year', year: 'year', years: 'year',
};

// words that carry meaning for intent / time / aggregation or are plain question filler — never "unknown"
const FILLER = new Set(
  (
    'total overall whole entire amount number value values data result results many much happened made make making sold sell sells selling earn earned bring brought generate generated generates ' +
    'come comes coming got gone went go going been being so far ever currently now today still yet just only also too very more less higher lower better worse between during over since until till ' +
    'after before through into out up down around like look looking see know want need would could should may might will shall not no any some anything something everything both either one ones thing ' +
    'things way kind type types basis sale performance perform performed performing doing done overview summary summarize analysis analyze insights insight list ' +
    'who whom whose where when why top bottom best worst highest lowest biggest largest smallest most least leading rank ranked ranking fewest greatest first last previous prior latest recent past current ' +
    'compare compared comparison versus vs against growth grew grow growing change changed increase increased decrease decreased decline declined drop dropped fell fall rise rose yoy mom qoq ' +
    'trend trends time history evolution timeline progress monthly daily yearly annual annually quarterly month months day days year years quarter quarters ' +
    'share percent percentage proportion contribution mix portion explain reason reasons driver drivers drove cause caused behind unusual anomalies anomaly outlier outliers spike spiked dip dipped ' +
    'weird strange unexpected odd suspicious abnormal average avg mean median maximum minimum max min unique distinct count different exist exists options categories category help ' +
    'columns column fields field schema dataset rows row records record mine yours ours theirs weakest strongest underperforming laggard laggards leader leaders winner winners loser losers'
  ).split(' '),
);

function distinctValues(model: Model, col: string): string[] {
  const s = new Set<string>();
  for (const r of model.ds.rows) {
    const v = r[col];
    if (typeof v === 'string' && v) s.add(v);
  }
  return [...s];
}

function pickMetric(model: Model, refs: Ref[], agg: AggFn | undefined, notes: string[]): Metric | undefined {
  const meas = refs.find((r): r is Extract<Ref, { kind: 'measure' }> => r.kind === 'measure');
  const colM = refs.find((r): r is Extract<Ref, { kind: 'column' }> => r.kind === 'column' && r.prof.role === 'measure');
  if (agg && colM) {
    // "average revenue": prefer the analyst's own "Avg Revenue" measure when it exists, else aggregate the column
    if (agg === 'avg') {
      const m = model.measures.find((x) => x.name.toLowerCase() === `avg ${colM.prof.name.toLowerCase()}`);
      if (m) return metricFromMeasure(m);
    }
    return metricFromColumn(colM.prof, agg);
  }
  if (agg && meas && !colM && agg !== 'count' && agg !== 'distinct' && !/^(avg|average)\b/i.test(meas.measure.name)) {
    const m = model.measures.find((x) => x.name.toLowerCase() === `avg ${meas.measure.name.toLowerCase().replace(/^total /, '')}`);
    if (agg === 'avg' && m) return metricFromMeasure(m);
    notes.push(`"${meas.measure.name}" is already a single calculated figure, so I did not apply "${agg === 'avg' ? 'average' : agg}" to it.`);
  }
  if (meas) return metricFromMeasure(meas.measure);
  if (colM) return metricFromColumn(colM.prof, colM.prof.kind === 'unitprice' || colM.prof.kind === 'rate' ? 'avg' : 'sum');
  return undefined;
}

export function parseQuestion(question: string, model: Model, prev?: Interp): Interp {
  const toks: Tok[] = tokenize(question);
  const W = toks.map((t) => t.w);
  const text = W.join(' ');
  const notes: string[] = [];
  const warnings: string[] = [];
  const inherited: string[] = [];

  // ---- 1. time first, so "last month" never becomes a grain or a leftover ----
  const tp = parseTime(toks, model);
  notes.push(...tp.notes);
  const spans: Span[] = model.lex.match(toks, tp.consumed);
  const used = tp.consumed.slice();
  for (const sp of spans) for (let k = sp.start; k < sp.end; k++) used[k] = true;

  // ---- 2. cue words ----
  const cue = {
    help: has(/^(help|hi|hello|hey|hola)\b|\bwhat can (you|i) (do|ask|answer)\b|\bhow (do|can) i (use|ask)\b|\bexamples?\b|\bwhat (questions|kind of questions)\b|\bsuggest\b/, text),
    schema: has(/\b(columns?|fields?|schema|dataset|describe the data|about (this|the) data|what data|what is in|what s in)\b|\bhow many (rows|lines)\b|\bwhat can i (measure|analy[sz]e|break)\b/, text),
    why: has(/\b(why|explain|reasons?|drivers?|drove|caused?|behind)\b|what (happened|changed|drove|caused|is driving|are driving)|how come/, text),
    anomaly: has(/\b(unusual|anomal\w*|outliers?|spiked?|dipped?|weird|strange|unexpected|odd|suspicious|abnormal|irregular|red flags?)\b|stand(s)? out|out of the ordinary|anything (wrong|off)/, text),
    compare: has(/\b(compare|compared|comparison|versus|vs|against|growth|grew|grow|growing|change|changed|increase|increased|decrease|decreased|decline|declined|drop|dropped|fell|fall|rise|rose|yoy|mom|qoq)\b|year over year|month over month|difference between|\bgrowth\b/, text),
    trend: has(/\b(trends?|trending|over time|monthly|daily|yearly|annually|annual|quarterly|history|evolution|timeline|seasonal\w*|progress|time series)\b|month by month|year by year/, text),
    rank: has(/\b(top|bottom|best|worst|highest|lowest|biggest|largest|smallest|most|least|leading|rank|ranked|ranking|fewest|greatest|laggards?|leaders?|winners?|losers?|weakest|strongest|underperforming)\b/, text),
    share: has(/\b(share|shares|proportion|contribution|mix|portion)\b|\b(percent|percentage|%) of\b|\bout of\b/, text),
    listy: has(/\b(list|enumerate|options|categories|exist|different|distinct|unique|values)\b|\bwhat (\w+ )?are there\b|\bare there\b|\bwhat are\b/, text),
    howMany: has(/\bhow many\b|\bnumber of\b|\bcount\b/, text),
    asc: has(/\b(bottom|worst|lowest|least|smallest|fewest|laggards?|losers?|underperforming|weakest|poorest)\b/, text),
  };
  const allTime = has(/\b(all time|overall|ever|all data|entire (data|period)|whole (data|period)|across all)\b/, text);
  if (has(/\b(today|yesterday|tomorrow|tonight|this week|last week|next week|right now)\b/, text)) {
    warnings.push('I measure time against your data, not today\'s date, so words like "yesterday" or "this week" do not work. Try a month name, a year, or "last month".');
  }
  const aggWord: AggFn | undefined = has(/\b(average|avg|mean)\b/, text)
    ? 'avg'
    : has(/\bmedian\b/, text)
      ? 'median'
      : has(/\b(maximum|max)\b/, text)
        ? 'max'
        : has(/\b(minimum|min)\b/, text)
          ? 'min'
          : has(/\b(unique|distinct)\b/, text)
            ? 'distinct'
            : undefined;

  // ---- 3. what each phrase refers to ----
  const dims: { prof: ColProfile; grain?: Grain; idx: number; byCue: boolean }[] = [];
  const mentionedDims: { prof: ColProfile; idx: number }[] = [];
  const metricSpans: { refs: Ref[]; idx: number; ambiguousDim?: ColProfile }[] = [];
  const valueSel = new Map<string, { values: string[]; neg: boolean }>();
  let dateRef: { idx: number; byCue: boolean } | undefined;

  const rankish = cue.rank || cue.share;
  spans.forEach((sp, si) => {
    const prevW = W[sp.start - 1] ?? '';
    const prev2 = W[sp.start - 2] ?? '';
    const byCue = BY.has(prevW) || (prevW === 'for' && prev2 === 'each') || (prevW === 'and' && dims.length > 0 && dims[dims.length - 1].byCue && sp.start - 1 === spans[si - 1]?.end);
    const vals = sp.refs.filter((r): r is Extract<Ref, { kind: 'value' }> => r.kind === 'value');
    const cols = sp.refs.filter((r): r is Extract<Ref, { kind: 'column' }> => r.kind === 'column');
    const measRef = sp.refs.some((r) => r.kind === 'measure');
    const colMeasure = cols.some((c) => c.prof.role === 'measure');
    const dimRef = cols.find((c) => (c.prof.role === 'dimension' || c.prof.role === 'identifier') && (c.prof.type === 'text' || c.prof.type === 'boolean'));
    const dateCol = cols.find((c) => c.prof.role === 'date');

    if (vals.length && !measRef && !dimRef) {
      // a category value: "Luzon". If it could belong to several columns, take the one with fewest distinct values.
      const v = [...vals].sort((a, b) => (model.profile.cols.find((c) => c.name === a.col.name)?.distinct ?? 0) - (model.profile.cols.find((c) => c.name === b.col.name)?.distinct ?? 0))[0];
      const neg = NEG.has(prevW) || (prevW === 'than' && prev2 === 'other');
      const cur = valueSel.get(v.col.name) ?? { values: [], neg };
      if (!cur.values.includes(v.value)) cur.values.push(v.value);
      valueSel.set(v.col.name, cur);
      return;
    }
    if (dateCol) {
      dateRef = { idx: sp.start, byCue };
      return;
    }
    if (byCue && dimRef) {
      dims.push({ prof: dimRef.prof, idx: sp.start, byCue: true });
      return;
    }
    if (measRef || colMeasure) {
      // "customers" is both a count and a column: it stays a measure unless the question is about ranking *who*
      metricSpans.push({ refs: sp.refs, idx: sp.start, ambiguousDim: measRef && dimRef ? dimRef.prof : undefined });
      return;
    }
    if (dimRef) mentionedDims.push({ prof: dimRef.prof, idx: sp.start });
  });

  // an ambiguous "customers" becomes the grouping when someone asks for a ranking and no other grouping is given
  if (!dims.length && !mentionedDims.length && rankish) {
    const amb = metricSpans.findIndex((m) => m.ambiguousDim);
    if (amb >= 0 && (metricSpans.length > 1 || !cue.howMany)) {
      mentionedDims.push({ prof: metricSpans[amb].ambiguousDim!, idx: metricSpans[amb].idx });
      metricSpans.splice(amb, 1);
    }
  }

  // ---- 4. metrics ----
  const metrics: Metric[] = [];
  for (const ms of metricSpans) {
    const m = pickMetric(model, ms.refs, aggWord, notes);
    if (m && !metrics.some((x) => x.key === m.key)) metrics.push(m);
  }
  // "revenue share" resolved to the share measure: use the real measure and let the share intent do the work
  for (let i = 0; i < metrics.length; i++) {
    if (metrics[i].measure?.id === 'a_share') metrics[i] = metricFromMeasure(model.primary);
  }
  const explicitMetric = metrics.length > 0;
  if (cue.howMany && !explicitMetric && !dims.length && !mentionedDims.length && !valueSel.size) metrics.push(metricFromMeasure(model.count));
  if (metrics.length > 3) metrics.length = 3;

  // ---- 5. time words that mean "by period" ----
  let timeGrain: Grain | undefined;
  for (let i = 0; i < toks.length; i++) {
    if (used[i]) continue;
    const g = GRAIN_WORD[W[i]];
    if (g) {
      if (BY.has(W[i - 1] ?? '') || /ly$|^annual$/.test(W[i])) {
        timeGrain = g;
        used[i] = true;
      } else if (cue.rank && !dims.length && !mentionedDims.length) {
        // "best month", "which year had the highest …"
        timeGrain = g;
        used[i] = true;
      }
    }
    if (W[i] === 'weekly' || (W[i] === 'week' && BY.has(W[i - 1] ?? ''))) {
      notes.push('Weekly grouping is not supported yet, so I used months.');
      timeGrain = 'month';
      used[i] = true;
    }
  }
  if (dateRef && !timeGrain) timeGrain = dateRef.byCue || cue.trend ? 'month' : undefined;
  if (dateRef) for (let k = dateRef.idx; k < dateRef.idx + 1; k++) used[k] = true;
  const wantsTimeDim = !!(timeGrain && model.date);
  if (timeGrain && !model.date) {
    warnings.push('This data has no date column, so I cannot group by time.');
    timeGrain = undefined;
  }

  // ---- 6. topN / direction ----
  let topN: number | undefined;
  for (let i = 0; i < toks.length; i++) {
    const w = W[i];
    const n = /^\d{1,3}$/.test(w) ? Number(w) : NUM_WORDS[w];
    if (!n || n > 100 || tp.consumed[i] || spans.some((s) => i >= s.start && i < s.end)) continue;
    const near = [W[i - 1], W[i + 1], W[i + 2]].some((x) => x && /^(top|bottom|best|worst|highest|lowest|biggest|largest|smallest|leading|first|fewest|least|most)$/.test(x));
    if (near || (cue.rank && topN === undefined)) {
      topN = n;
      used[i] = true;
    }
  }
  const singular = cue.rank && topN === undefined && (/\b(which|who|what is the)\b/.test(text) || /\bthe (best|worst|highest|lowest|biggest|largest|smallest)\b/.test(text)) && !/\b(top|bottom)\b/.test(text);

  // ---- 7. dimensions ----
  const dimSels: DimSel[] = [];
  if (wantsTimeDim && !cue.rank) {
    dimSels.push({ name: model.date!.col, grain: timeGrain });
    const extra = dims[0] ?? mentionedDims[0];
    if (extra) dimSels.push({ name: extra.prof.name });
  } else if (wantsTimeDim && cue.rank) {
    dimSels.push({ name: model.date!.col, grain: timeGrain });
  } else {
    const pool = dims.length ? dims : mentionedDims;
    for (const d of pool.slice(0, 2)) if (!dimSels.some((x) => x.name === d.prof.name)) dimSels.push({ name: d.prof.name });
  }

  // ---- 8. filters, comparing two values ----
  const filters: ValueFilter[] = [];
  let compareValues: Interp['compareValues'];
  for (const [col, sel] of valueSel) {
    if (sel.neg) {
      const rest = distinctValues(model, col).filter((v) => !sel.values.includes(v));
      filters.push({ col, values: rest, label: `not ${sel.values.join(' or ')}` });
    } else if (sel.values.length >= 2 && cue.compare && !compareValues) {
      compareValues = { col, a: sel.values[0], b: sel.values[1] };
    } else {
      filters.push({ col, values: sel.values, label: sel.values.join(' or ') });
    }
  }

  // ---- 9. intent ----
  const hasDim = dimSels.length > 0;
  const timeSpans = tp.spans;
  let intent: Intent;
  const anyContent = metrics.length > 0 || hasDim || valueSel.size > 0 || timeSpans.length > 0 || spans.length > 0;
  if (cue.help && !anyContent) intent = 'help';
  else if (cue.schema) intent = 'schema';
  else if (cue.why) intent = 'why';
  else if (cue.anomaly) intent = 'anomaly';
  else if (cue.compare) intent = 'compare';
  else if (cue.share) intent = 'share';
  else if (cue.rank) intent = 'rank';
  else if (wantsTimeDim || cue.trend) intent = 'trend';
  else if ((cue.listy || cue.howMany) && hasDim && !explicitMetric) intent = 'values';
  else if (hasDim) intent = 'breakdown';
  else if (timeSpans.length >= 2) intent = 'compare';
  else if (explicitMetric || valueSel.size || timeSpans.length || cue.howMany) intent = 'total';
  else intent = 'unknown';

  // a "compare" with a dimension and no time reads as a breakdown ("compare regions")
  if (intent === 'compare' && hasDim && !timeSpans.length && !compareValues && !cue.why) intent = 'breakdown';
  // "growth" with a time axis is really a trend question
  if (intent === 'compare' && (wantsTimeDim || cue.trend) && !timeSpans.length && !compareValues) intent = 'trend';

  // ---- 10. follow-ups: borrow what the question leaves out ----
  const contentTokens = toks.filter((t, i) => !used[i] && !STOP.has(t.w)).length;
  const startsFollow = /^(and|also|now|then|what about|how about|same|instead|only|just|but)\b/.test(text);
  const hasIntentCue = cue.rank || cue.share || cue.compare || cue.trend || cue.why || cue.anomaly || cue.listy || cue.howMany || cue.help || cue.schema;
  const isFollow =
    !!prev &&
    prev.intent !== 'unknown' &&
    prev.intent !== 'help' &&
    prev.intent !== 'schema' &&
    intent !== 'help' &&
    intent !== 'schema' &&
    (startsFollow || (!explicitMetric && anyContent && contentTokens <= 4) || (!explicitMetric && hasIntentCue && contentTokens <= 4));
  let metricsOut = metrics;
  let dimsOut = dimSels;
  let filtersOut = filters;
  let time: TimeSpan | undefined = timeSpans[0];
  let time2: TimeSpan | undefined = timeSpans[1];
  let grain = timeGrain;
  let top = topN;
  let dir: 'desc' | 'asc' = cue.asc ? 'asc' : 'desc';
  if (isFollow && prev) {
    if (!metricsOut.length) {
      metricsOut = prev.metrics;
      inherited.push(prev.metrics.map((m) => m.label).join(' and '));
    }
    // a new kind of question ("any trend?", "anything unusual?") starts from the whole data, unless it says "and …"
    const keepTime = !allTime && (startsFollow || !(intent === 'trend' || intent === 'anomaly' || intent === 'values'));
    if (!timeSpans.length && prev.time && keepTime) {
      time = prev.time;
      time2 = prev.time2;
      inherited.push(prev.time.label);
      notes.push(`Using ${prev.time.label} from your previous question — say "all time" to look at everything.`);
    }
    // keep earlier filters unless this question filters the same column again
    const keep = prev.filters.filter((f) => !filters.some((n) => n.col === f.col));
    if (keep.length) {
      filtersOut = [...keep, ...filters];
      inherited.push(keep.map((f) => f.label).join(', '));
    }
    if (!hasIntentCue && intent !== 'trend') {
      // "and by channel?" / "what about 2023?" / "only Luzon" keep the same kind of answer
      if (!hasDim && (prev.intent === 'rank' || prev.intent === 'breakdown' || prev.intent === 'share' || prev.intent === 'trend')) {
        dimsOut = prev.dims;
        grain = grain ?? prev.grain;
        if (dimsOut.length) inherited.push(`grouped by ${dimsOut[0].name}`);
      }
      if (prev.intent !== 'total' || !hasDim) intent = hasDim ? (prev.intent === 'rank' ? 'rank' : prev.intent === 'share' ? 'share' : 'breakdown') : prev.intent;
      if (intent === 'unknown') intent = prev.intent;
      if (prev.intent === 'rank') {
        top = top ?? prev.topN;
        dir = cue.asc ? 'asc' : prev.dir;
      }
      if (prev.intent === 'compare' && !timeSpans.length) {
        time = prev.time;
        time2 = prev.time2;
      }
    } else if (intent === 'rank' || intent === 'breakdown' || intent === 'share' || intent === 'trend') {
      if (!dimsOut.length && !wantsTimeDim) dimsOut = prev.dims.filter((d) => intent !== 'trend' || !!d.grain);
    }
  }

  // ---- 11. defaults that every intent needs ----
  if (!metricsOut.length && intent !== 'help' && intent !== 'schema' && intent !== 'values' && intent !== 'unknown') {
    metricsOut = [metricFromMeasure(model.primary)];
    if (anyContent && !explicitMetric) notes.push(`You did not name a measure, so I used ${model.primary.name}.`);
  }
  if ((intent === 'rank' || intent === 'share' || intent === 'breakdown') && !dimsOut.length && !valueSel.size) {
    const d = model.dims[0];
    if (d) {
      dimsOut = [{ name: d.name }];
      notes.push(`You did not say what to group by, so I used ${d.name}.`);
    } else intent = 'total';
  }
  if (intent === 'trend' && !dimsOut.length) {
    if (model.date) dimsOut = [{ name: model.date.col, grain: grain ?? defaultGrain(model) }];
    else {
      warnings.push('This data has no date column, so I cannot show a trend.');
      intent = 'total';
    }
  } else if (intent === 'trend' && dimsOut[0] && !dimsOut[0].grain && dimsOut[0].name === model.date?.col) dimsOut[0].grain = grain ?? defaultGrain(model);
  if (intent === 'rank' && time2 && !time) time = time2;
  if ((intent === 'compare' || intent === 'why') && !model.date && !compareValues) {
    if (intent === 'why') warnings.push('Explaining a change needs a date column to compare periods.');
  }

  // ---- 12. anything I could not place ----
  const leftovers: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const w = W[i];
    if (used[i] || STOP.has(w) || FILLER.has(w) || BY.has(w) || NEG.has(w) || /^\d+$/.test(w) || w.length < 3 || w === '%' || w === '&') continue;
    if (GRAIN_WORD[w] || /^(today|yesterday|tomorrow|tonight|week|weeks|weekly|now|right)$/.test(w)) continue;
    leftovers.push(w);
  }
  const didYouMean: string[] = [];
  if (leftovers.length) {
    for (const w of leftovers) {
      const s = suggestWord(model, w);
      if (s && !didYouMean.includes(s)) didYouMean.push(s);
    }
    if (intent !== 'unknown') warnings.push(`I did not recognise ${leftovers.map((w) => `"${w}"`).join(', ')}, so I left ${leftovers.length > 1 ? 'them' : 'it'} out.`);
  }
  if (!anyContent && !hasIntentCue && !isFollow) intent = 'unknown';
  if (spans.some((s) => s.fuzzy)) {
    for (const s of spans.filter((x) => x.fuzzy)) {
      const typed = W.slice(s.start, s.end).join(' ');
      const r = s.refs[0];
      const real = r.kind === 'measure' ? r.measure.name : r.kind === 'column' ? r.col.name : r.value;
      notes.push(`I read "${typed}" as ${real}.`);
    }
  }

  return {
    question,
    intent,
    metrics: metricsOut,
    dims: dimsOut,
    filters: filtersOut,
    time,
    time2,
    compareValues,
    grain: grain ?? (dimsOut[0]?.grain as Grain | undefined),
    topN: top,
    dir,
    singular,
    notes,
    warnings,
    inherited,
    explicitMetric,
    didYouMean,
  };
}

/** Month for most data; day for short ranges; quarter when the range is long. */
export function defaultGrain(model: Model): Grain {
  const d = model.date;
  if (!d) return 'month';
  if (d.cov.keys.length <= 1) return 'day';
  if (d.cov.keys.length > 48) return 'quarter';
  return 'month';
}

function suggestWord(model: Model, w: string): string | undefined {
  if (w.length < 4) return undefined;
  let best: { w: string; d: number } | undefined;
  for (const k of model.lex.words()) {
    if (Math.abs(k.length - w.length) > 2 || k[0] !== w[0]) continue;
    let d = 0;
    // cheap bounded edit distance via two-row DP
    const a = w;
    const b = k;
    let prevRow = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prevRow[j] + 1, cur[j - 1] + 1, prevRow[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prevRow = cur;
    }
    d = prevRow[b.length];
    if (d <= 2 && (!best || d < best.d)) best = { w: k, d };
  }
  return best?.w;
}
