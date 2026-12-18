import type { Dataset, DimField, Grain, Measure, Page, Row, ThemeId, ValueField, Visual, VisualType } from '../types';
import { monthCoverage } from './coverage';
import { dateKey, dateKeyLabel } from './dates';
import { formatValue } from './format';
import { dateStats, profileDataset, title, type ColProfile, type DataProfile } from './profile';
import { weightOf } from './rollup';
import { newVisual } from './sample';
import { uid } from './util';

/** What the user can override in the Auto-Analyst before applying a design. */
export interface AutoConfig {
  currency: string;
  /** Measure column to headline. undefined = auto. */
  primary?: string;
  /** Date column for trends. null = no trends. undefined = auto. */
  date?: string | null;
  /** Dimensions to use, best first. undefined = auto. */
  dims?: string[];
}

export interface Design {
  id: 'executive' | 'analyst' | 'scorecard';
  name: string;
  tagline: string;
  theme: ThemeId;
  pages: Page[];
  measures: Measure[];
}

export interface Analysis {
  profile: DataProfile;
  /** Effective choices after applying overrides. */
  primary?: string;
  date?: string;
  dims: string[];
  measures: Measure[];
  insights: string[];
  designs: Design[];
}

// ---------------------------------------------------------------- measures

interface MeasureSet {
  list: Measure[];
  /** Headline measure (falls back to a row count). */
  P: Measure;
  count: Measure;
  profit?: Measure;
  margin?: Measure;
  avgPer?: Measure;
  people?: Measure;
  share?: Measure;
  /** Every base column measure, headline first. */
  base: Measure[];
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function plural(s: string): string {
  return /s$/i.test(s) ? s : /[^aeiou]y$/i.test(s) ? s.slice(0, -1) + 'ies' : s + 's';
}

function buildMeasures(ds: Dataset, p: DataProfile, primary: string | undefined): MeasureSet {
  const taken = new Set(ds.columns.map((c) => c.name));
  const list: Measure[] = [];
  const add = (idKey: string, name: string, expr: string, format: Measure['format']): Measure => {
    let n = name;
    while (taken.has(n)) n += ' (measure)';
    taken.add(n);
    const m: Measure = { id: `a_${slug(idKey)}`, name: n, expr, format };
    list.push(m);
    return m;
  };
  const col = (n: string) => p.cols.find((c) => c.name === n);
  const fmtOf = (c: ColProfile): Measure['format'] =>
    c.kind === 'money' || c.kind === 'cost' || c.kind === 'unitprice' ? 'currency' : c.kind === 'rate' ? (c.fraction ? 'percent' : 'decimal2') : 'number';
  const isAvg = (c: ColProfile) => c.kind === 'unitprice' || c.kind === 'rate';
  const colMeasure = (c: ColProfile) =>
    add(`col_${c.name}`, `${isAvg(c) ? 'Avg' : 'Total'} ${c.name}`, `${isAvg(c) ? 'AVERAGE' : 'SUM'}([${c.name}])`, fmtOf(c));

  const base: Measure[] = [];
  const primaryCol = primary ? col(primary) : undefined;
  const order = [primaryCol, p.cost && primaryCol?.kind === 'money' ? col(p.cost) : undefined, ...p.measures.map(col)].filter(
    (c, i, a): c is ColProfile => !!c && a.indexOf(c) === i,
  );
  for (const c of order.slice(0, 5)) base.push(colMeasure(c));

  // what a row is: Orders, Invoices, ... (or Records)
  const e = p.entity;
  const countName = e.idCol ? e.plural : 'Records';
  const count = e.idCol && e.repeats ? add('count', countName, `DISTINCTCOUNT([${e.idCol}])`, 'integer') : add('count', countName, 'COUNTROWS()', 'integer');

  const P = primaryCol ? base[0] : count;

  let people: Measure | undefined;
  if (p.people) {
    const nm = plural(title(p.people.replace(/[\s_-]*(id|no|number|code)$/i, '')) || 'Customer');
    people = add('people', nm, `DISTINCTCOUNT([${p.people}])`, 'integer');
  }

  let avgPer: Measure | undefined;
  if (primaryCol && !isAvg(primaryCol)) {
    avgPer = add('avg_per', `Avg ${primaryCol.name} per ${e.singular}`.slice(0, 40), `DIVIDE([${P.name}], [${count.name}])`, fmtOf(primaryCol));
  }

  // profit & margin: from a profit column, else revenue minus cost
  let profit: Measure | undefined;
  let margin: Measure | undefined;
  if (primaryCol?.kind === 'money') {
    const profitCol = p.cols.find((c) => c.role === 'measure' && c.kind === 'money' && /profit|earning/i.test(c.name) && c.name !== primary);
    const costCol = p.cost ? col(p.cost) : undefined;
    if (profitCol) {
      profit = base.find((m) => m.expr === `SUM([${profitCol.name}])`) ?? colMeasure(profitCol);
    } else if (costCol) {
      const costM = base.find((m) => m.expr === `SUM([${costCol.name}])`) ?? colMeasure(costCol);
      profit = add('profit', 'Profit', `[${P.name}] - [${costM.name}]`, 'currency');
    }
    if (profit) margin = add('margin', 'Margin %', `DIVIDE([${profit.name}], [${P.name}])`, 'percent');
  }

  let share: Measure | undefined;
  if (primaryCol && !isAvg(primaryCol)) {
    share = add('share', `${primaryCol.name} Share %`, `DIVIDE([${P.name}], CALCULATE([${P.name}], ALL()))`, 'percent');
  } else if (!primaryCol) {
    share = add('share', 'Share %', `DIVIDE([${P.name}], CALCULATE([${P.name}], ALL()))`, 'percent');
  }

  return { list, P, count, profit, margin, avgPer, people, share, base };
}

// ---------------------------------------------------------------- insights

interface Agg {
  sum: number;
  n: number;
  days: Set<number>;
}

function groupBy(ds: Dataset, valueCol: string | undefined, keyOf: (r: Dataset['rows'][number]) => string | number | null, dayCol?: string): Map<string | number, Agg> {
  const m = new Map<string | number, Agg>();
  const roll = ds.rollup;
  const weight = roll ? weightOf(roll) : null;
  const nField = roll && valueCol ? ds.columns.find((c) => c.name === valueCol)?.rollMeasure?.n : undefined;
  for (const r of ds.rows) {
    const k = keyOf(r);
    if (k === null) continue;
    const v = valueCol ? r[valueCol] : 1;
    if (typeof v !== 'number') continue;
    let a = m.get(k);
    if (!a) m.set(k, (a = { sum: 0, n: 0, days: new Set() }));
    if (roll && weight) {
      // one summarised row stands for `Rows` records; a stored total is already the sum of them
      const w = weight(r);
      a.sum += valueCol ? v : w;
      a.n += nField ? (typeof r[nField] === 'number' ? (r[nField] as number) : 0) : w;
    } else {
      a.sum += v;
      a.n++;
    }
    const d = dayCol ? r[dayCol] : null;
    if (typeof d === 'number') a.days.add(Math.floor(d / 86_400_000));
  }
  return m;
}

const pct = (x: number) => `${Math.abs(x * 100).toFixed(Math.abs(x) < 0.1 ? 1 : 0)}%`;

function buildInsights(ds: Dataset, p: DataProfile, ms: MeasureSet, primary: string | undefined, dateCol: string | undefined, dims: ColProfile[], cur: string): string[] {
  const found: { pri: number; text: string }[] = [];
  const say = (pri: number, text: string) => found.push({ pri, text });
  const pc = primary ? p.cols.find((c) => c.name === primary) : undefined;
  const avg = pc?.kind === 'unitprice' || pc?.kind === 'rate';
  const fmt = ms.P.format;
  const label = primary ?? p.entity.plural;
  const f = (v: number, ff = fmt) => formatValue(v, ff, cur, true);
  const val = (a: Agg) => (avg ? a.sum / Math.max(1, a.n) : a.sum);

  // headline
  const whole = groupBy(ds, primary, () => 0).get(0);
  const total = whole?.sum ?? 0;
  const nonNull = whole?.n ?? 0;
  const sourceRows = ds.rollup ? ds.rollup.sourceRows : ds.rows.length;
  const headline = primary ? (avg ? total / Math.max(1, nonNull) : total) : sourceRows;
  say(
    0,
    primary
      ? `${avg ? 'Average' : 'Total'} ${label}: ${f(headline)} across ${sourceRows.toLocaleString()} ${ms.count.name.toLowerCase()}.`
      : `${sourceRows.toLocaleString()} ${ms.count.name.toLowerCase()} in this dataset.`,
  );

  // time: compare complete periods only, so a half-finished month is never read as a drop
  if (dateCol) {
    const monthly = groupBy(ds, primary, (r) => (typeof r[dateCol] === 'number' ? dateKey(r[dateCol] as number, 'month') : null), dateCol);
    const cov = monthCoverage(ds, dateCol);
    const keys = [...monthly.keys()].map(Number).sort((a, b) => a - b);
    if (keys.length >= 3) {
      // Only complete months are compared (see monthCoverage): a half-finished month is never read as a drop.
      const complete = cov ? cov.complete : keys;
      if (complete.length >= 2) {
        const last = complete[complete.length - 1];
        const prev = complete[complete.length - 2];
        if (last - prev === 1) {
          const a = val(monthly.get(last)!);
          const b = val(monthly.get(prev)!);
          if (b !== 0) {
            const ch = (a - b) / Math.abs(b);
            say(1, `${dateKeyLabel(last, 'month')}: ${label} ${ch >= 0 ? 'rose' : 'fell'} ${pct(ch)} vs ${dateKeyLabel(prev, 'month')} (${f(a)} vs ${f(b)}).`);
          }
        }
      }
      // year over year, only for years that have (almost) every month
      const yearly = groupBy(ds, primary, (r) => (typeof r[dateCol] === 'number' ? dateKey(r[dateCol] as number, 'year') : null), dateCol);
      const monthsPerYear = new Map<number, number>();
      for (const k of complete) monthsPerYear.set(Math.floor(k / 12), (monthsPerYear.get(Math.floor(k / 12)) ?? 0) + 1);
      const fullYears = [...yearly.keys()].map(Number).filter((y) => (monthsPerYear.get(y) ?? 0) >= 11).sort((a, b) => a - b);
      if (fullYears.length >= 2) {
        const y1 = fullYears[fullYears.length - 1];
        const y0 = fullYears[fullYears.length - 2];
        if (y1 - y0 === 1) {
          const a = val(yearly.get(y1)!);
          const b = val(yearly.get(y0)!);
          if (b !== 0) say(2, `${y1} vs ${y0}: ${label} ${a >= b ? 'grew' : 'declined'} ${pct((a - b) / Math.abs(b))}.`);
        }
      }
      if (complete.length >= 6) {
        let hi = complete[0];
        let lo = complete[0];
        for (const k of complete) {
          if (val(monthly.get(k)!) > val(monthly.get(hi)!)) hi = k;
          if (val(monthly.get(k)!) < val(monthly.get(lo)!)) lo = k;
        }
        if (val(monthly.get(hi)!) !== val(monthly.get(lo)!)) say(5, `Peak month: ${dateKeyLabel(hi, 'month')} (${f(val(monthly.get(hi)!))}); lowest: ${dateKeyLabel(lo, 'month')} (${f(val(monthly.get(lo)!))}).`);
      }
    }
  }

  const analytic = dims.some((d) => !d.workflow) ? dims.filter((d) => !d.workflow) : dims;

  // who drives it: look at the first few dimensions and report the most concentrated one,
  // so we never announce "Walk-in leads with 26%" when four channels are really level.
  const d0 = analytic[0];
  if (d0) {
    const rankOf = (d: ColProfile) => {
      const g = groupBy(ds, primary, (r) => (r[d.name] === null || r[d.name] === undefined ? null : String(r[d.name])));
      return [...g.entries()].sort((a, b) => val(b[1]) - val(a[1]));
    };
    if (avg) {
      const ranked = rankOf(d0);
      if (ranked.length >= 2) say(3, `Highest average ${label}: ${ranked[0][0]} (${f(val(ranked[0][1]))}); lowest: ${ranked[ranked.length - 1][0]} (${f(val(ranked[ranked.length - 1][1]))}).`);
    } else {
      let best: { d: ColProfile; ranked: ReturnType<typeof rankOf>; share: number; lift: number } | undefined;
      for (const d of analytic.slice(0, 3)) {
        const ranked = rankOf(d);
        const sum = ranked.reduce((acc, [, a]) => acc + a.sum, 0);
        if (ranked.length < 2 || sum <= 0) continue;
        const share = ranked[0][1].sum / sum;
        const lift = share * ranked.length; // 1 = perfectly level
        if (!best || lift > best.lift) best = { d, ranked, share, lift };
      }
      if (best) {
        const { d, ranked, share } = best;
        const sum = ranked.reduce((acc, [, a]) => acc + a.sum, 0);
        if (best.lift >= 1.3) {
          say(3, `${ranked[0][0]} leads ${d.name} with ${pct(share)} of ${label}.`);
          if (ranked.length > 6) {
            const top3 = ranked.slice(0, 3).reduce((acc, [, a]) => acc + a.sum, 0);
            say(6, `The top 3 of ${ranked.length} ${plural(d.name)} make up ${pct(top3 / sum)} of ${label}.`);
          }
        } else {
          say(3, `${label} is spread fairly evenly across ${ranked.length} ${plural(d.name)} (the highest, ${ranked[0][0]}, has ${pct(share)}).`);
        }
      }
    }
  }
  // margin spread: look at every dimension, report the widest gap, and only when it is material
  if (p.cost && primary && ms.margin) {
    let best: { dim: string; hi: readonly [string | number, number]; lo: readonly [string | number, number]; gap: number } | undefined;
    for (const d of analytic.slice(0, 4)) {
      const key = (r: Row) => (r[d.name] === null || r[d.name] === undefined ? null : String(r[d.name]));
      const rev = groupBy(ds, primary, key);
      const cost = groupBy(ds, p.cost, key);
      const margins = [...rev.entries()]
        .filter(([, a]) => a.sum > 0 && a.n >= 5)
        .map(([k, a]) => [k, (a.sum - (cost.get(k)?.sum ?? 0)) / a.sum] as const)
        .sort((x, y) => y[1] - x[1]);
      if (margins.length < 2) continue;
      const gap = margins[0][1] - margins[margins.length - 1][1];
      if (!best || gap > best.gap) best = { dim: d.name, hi: margins[0], lo: margins[margins.length - 1], gap };
    }
    if (best && best.gap >= 0.05) say(4, `Margin varies most by ${best.dim}: highest in ${best.hi[0]} (${pct(best.hi[1])}), lowest in ${best.lo[0]} (${pct(best.lo[1])}).`);
  }
  return found.sort((a, b) => a.pri - b.pri).slice(0, 5).map((x) => x.text);
}

// ---------------------------------------------------------------- layout helpers

const mref = (m: Measure): ValueField => ({ id: uid('f'), measure: m.id });

function row(items: (Visual | undefined)[], weights: number[], y: number, h: number): Visual[] {
  const present = items.map((v, i) => ({ v, w: weights[i] })).filter((x): x is { v: Visual; w: number } => !!x.v);
  const total = present.reduce((a, b) => a + b.w, 0);
  let x = 0;
  return present.map(({ v, w }, i) => {
    const width = i === present.length - 1 ? 24 - x : Math.max(3, Math.round((24 * w) / total));
    const out = { ...v, x, y, w: width, h };
    x += width;
    return out;
  });
}

interface Ctx {
  ds: Dataset;
  p: DataProfile;
  ms: MeasureSet;
  date?: string;
  grain?: Grain;
  d0?: ColProfile;
  d1?: ColProfile;
  d2?: ColProfile;
  small: ColProfile[];
  cur: string;
  insights: string[];
  primaryName: string;
}

const V = (type: VisualType, over: Partial<Visual>) => newVisual(type, over);
const dimF = (c: ColProfile | string, grain?: Grain): DimField => ({ field: typeof c === 'string' ? c : c.name, ...(grain ? { grain } : {}) });

function titleText(c: Ctx, sub: string): Visual {
  const heading = title(c.ds.name) || 'Dashboard';
  return V('text', { showTitle: false, options: { text: `${heading}\n${sub}`, fontSize: 22, bold: true } });
}
function insightsText(c: Ctx): Visual | undefined {
  if (!c.insights.length) return undefined;
  return V('text', { title: 'Key insights', showTitle: false, options: { text: `Key insights\n\n${c.insights.map((i) => `• ${i}`).join('\n\n')}`, fontSize: 12 } });
}
function slicers(c: Ctx): Visual[] {
  const out: Visual[] = [];
  if (c.date && c.p.years >= 2) out.push(V('slicer', { title: 'Year', dims: { axis: [dimF(c.date, 'year')] }, options: { tiles: true } }));
  for (const d of c.small.slice(0, out.length ? 1 : 2)) out.push(V('slicer', { title: d.name, dims: { axis: [dimF(d)] }, options: { tiles: true } }));
  return out;
}
function header(c: Ctx, sub: string, y = 0, h = 3): Visual[] {
  const sl = slicers(c);
  return row([titleText(c, sub), ...sl], [sl.length ? 10 : 24, ...sl.map(() => 7)], y, h);
}
function kpis(c: Ctx, n: number, y: number, h = 4): Visual[] {
  const { ms } = c;
  const candidates = [ms.P, ms.profit, ms.margin, ms.count !== ms.P ? ms.count : undefined, ms.avgPer, ms.people, ...ms.base.slice(1)].filter(
    (m, i, a): m is Measure => !!m && a.findIndex((x) => x?.id === m.id) === i,
  );
  const cards = candidates.slice(0, n).map((m) => V('card', { title: m.name, vals: { values: [mref(m)] }, options: { compact: true } }));
  return row(cards, cards.map(() => 1), y, h);
}
function trend(c: Ctx, type: 'line' | 'area', measures: Measure[], legend?: ColProfile): Visual | undefined {
  if (!c.date || !c.grain) return undefined;
  const g = c.grain === 'day' ? 'day' : c.grain;
  const ttl = measures.length === 1 ? `${measures[0].name} by ${g}` : `${measures.map((m) => m.name).join(' and ')} by ${g}`;
  return V(type, {
    title: legend ? `${ttl} and ${legend.name}` : ttl,
    dims: { axis: [dimF(c.date, c.grain)], ...(legend ? { legend: [dimF(legend)] } : {}) },
    vals: { values: (legend ? measures.slice(0, 1) : measures).map(mref) },
  });
}
function ranked(_c: Ctx, d: ColProfile | undefined, m: Measure, top = 10, type: 'bar' | 'column' = 'bar'): Visual | undefined {
  if (!d) return undefined;
  const topN = d.distinct > top ? top : undefined;
  return V(type, {
    title: topN ? `Top ${topN} ${plural(d.name)} by ${m.name}` : `${m.name} by ${d.name}`,
    dims: { axis: [dimF(d)] },
    vals: { values: [mref(m)] },
    options: { topN, labels: type === 'bar' },
  });
}
function share(_c: Ctx, d: ColProfile | undefined, m: Measure, type: 'donut' | 'pie' = 'donut'): Visual | undefined {
  if (!d) return undefined;
  return V(type, { title: `${m.name} by ${d.name}`, dims: { axis: [dimF(d)] }, vals: { values: [mref(m)] }, options: { topN: d.distinct > 8 ? 8 : undefined, labels: true } });
}
function table(_c: Ctx, dims: (ColProfile | undefined)[], measures: (Measure | undefined)[], ttl: string): Visual {
  return V('table', {
    title: ttl,
    dims: { dims: dims.filter((d): d is ColProfile => !!d).map((d) => dimF(d, d.type === 'date' ? 'day' : undefined)) },
    vals: { values: measures.filter((m): m is Measure => !!m).map(mref) },
    options: { totals: true },
  });
}

// ---------------------------------------------------------------- designs

function executive(c: Ctx): Page[] {
  const { ms, d0, d1, d2 } = c;
  const lead = trend(c, 'line', [ms.P, ...(ms.profit ? [ms.profit] : [])]) ?? ranked(c, d0, ms.P, 12, 'column');
  const side = share(c, d0, ms.P) ?? ranked(c, d1, ms.P);
  const rows = [
    ...header(c, 'Executive overview'),
    ...kpis(c, 4, 3),
    ...row([lead, side], [16, 8], 7, 9),
    ...row([insightsText(c), ranked(c, d1 ?? d0, ms.P, 8), table(c, [d0 ?? d1], [ms.P, ms.margin ?? ms.avgPer ?? ms.count], 'Summary')], [8, 8, 8], 16, 9),
  ];
  void d2;
  return [{ id: uid('p'), name: 'Overview', filters: [], visuals: rows }];
}

function analyst(c: Ctx): Page[] {
  const { ms, d0, d1, d2, p } = c;
  const second = ms.profit ?? ms.base[1];
  const legendOk = d0 && d0.distinct <= 6 ? d0 : undefined;
  const overview: Visual[] = [
    ...header(c, 'Analyst view: overview'),
    ...kpis(c, 5, 3),
    ...row(
      [
        trend(c, 'line', [ms.P], legendOk) ?? trend(c, 'line', [ms.P, ...(second ? [second] : [])]),
        d0 ? V('column', { title: `${ms.P.name}${second && second !== ms.P ? ` and ${second.name}` : ''} by ${d0.name}`, dims: { axis: [dimF(d0)] }, vals: { values: [ms.P, ...(second && second !== ms.P ? [second] : [])].map(mref) }, options: { topN: 10 } }) : undefined,
      ],
      [14, 10],
      7,
      10,
    ),
    ...row([insightsText(c), ranked(c, d1, ms.P, 8)], [10, 14], 17, 9),
  ];

  const q = c.date && p.months >= 9 && d0 && c.ds.rollup?.dateStep[c.date] !== 'year' ? V('column', { title: `${ms.P.name} by quarter and ${d0.name}`, dims: { axis: [dimF(c.date, 'quarter')], legend: [dimF(d0)] }, vals: { values: [mref(ms.P)] }, options: { stacked: true } }) : undefined;
  const numeric = ms.base.filter((m) => m.id !== ms.P.id);
  const scatterY = ms.margin ?? ms.avgPer ?? numeric[1] ?? numeric[0];
  const scatterX = numeric.find((m) => m.id !== scatterY?.id && m.id !== ms.profit?.id) ?? ms.count;
  const sd = [d2, d1, d0].find((d) => d && d.distinct >= 4 && d.distinct <= 300);
  const scatter =
    sd && scatterY && scatterX && scatterX.id !== scatterY.id
      ? V('scatter', { title: `${scatterX.name} vs ${scatterY.name} by ${sd.name}`, dims: { axis: [dimF(sd)] }, vals: { x: [mref(scatterX)], y: [mref(scatterY)], size: [mref(ms.P)] } })
      : undefined;
  const drivers: Visual[] = [
    ...header(c, 'Analyst view: what drives it'),
    ...row([d1 || d0 ? V('treemap', { title: `${ms.P.name} by ${(d1 ?? d0)!.name}`, dims: { axis: [dimF((d1 ?? d0)!)] }, vals: { values: [mref(ms.P)] }, options: { topN: 30 } }) : undefined, scatter], [12, 12], 3, 11),
    ...row([q ?? ranked(c, d1 ?? d0, ms.P, 12, 'column'), ranked(c, d2 ?? d1 ?? d0, ms.P, 10)], [12, 12], 14, 10),
  ];

  const detail: Visual[] = [
    ...header(c, 'Analyst view: detail'),
    ...row([table(c, [d0, d1, d2 && d2 !== d1 ? d2 : undefined].filter(Boolean) as ColProfile[], [...ms.base.slice(0, 3), ms.margin, ms.share], 'Detail by category')], [24], 3, 18),
  ];
  return [
    { id: uid('p'), name: 'Overview', filters: [], visuals: overview },
    { id: uid('p'), name: 'Drivers', filters: [], visuals: drivers },
    { id: uid('p'), name: 'Detail', filters: [], visuals: detail },
  ];
}

function scorecard(c: Ctx): Page[] {
  const { ms, d0, d1, d2 } = c;
  const second = ms.profit ?? ms.base.find((m) => m.id !== ms.P.id);
  const visuals: Visual[] = [
    ...header(c, 'KPI scorecard'),
    ...kpis(c, 6, 3),
    ...row([trend(c, 'area', [ms.P], d0 && d0.distinct <= 6 ? d0 : undefined) ?? ranked(c, d0, ms.P, 12, 'column'), share(c, d0 ?? d1, ms.P, 'pie')], [15, 9], 7, 10),
    ...row([ranked(c, d1 ?? d0, ms.P, 8), ranked(c, d2 ?? d1, second ?? ms.P, 8), table(c, [d0 ?? d1], [ms.P, ms.margin ?? second ?? ms.count], 'Scorecard')], [8, 8, 8], 17, 9),
  ];
  return [{ id: uid('p'), name: 'Scorecard', filters: [], visuals }];
}

// ---------------------------------------------------------------- entry point

export function analyze(ds: Dataset, cfg: AutoConfig): Analysis {
  const profile = profileDataset(ds);
  const colOf = (n: string) => profile.cols.find((c) => c.name === n);

  const primary = cfg.primary !== undefined && colOf(cfg.primary)?.role === 'measure' ? cfg.primary : profile.primary;
  const date = cfg.date === null ? undefined : cfg.date && colOf(cfg.date)?.type === 'date' ? cfg.date : profile.date;
  const stats = date && date !== profile.date ? dateStats(ds.rows, date) : { months: profile.months, years: profile.years, days: profile.days };
  const p: DataProfile = { ...profile, date, months: date ? stats.months : 0, years: date ? stats.years : 0, days: date ? stats.days : 0, primary };
  // a cost-pairing only makes sense next to a money headline
  if (primary && colOf(primary)?.kind !== 'money') p.cost = undefined;

  const dimCols = (cfg.dims ?? profile.dims).map(colOf).filter((c): c is ColProfile => !!c && c.name !== date);
  const d0 = dimCols.find((c) => c.distinct >= 2 && c.distinct <= 12) ?? dimCols[0];
  const rest = dimCols.filter((c) => c !== d0);
  const d1 = rest.find((c) => c.distinct >= 2 && c.distinct <= 40) ?? rest[0];
  const rest2 = rest.filter((c) => c !== d1);
  const d2 = rest2.find((c) => c.distinct > 8) ?? rest2[0] ?? d1;
  const small = dimCols.filter((c) => c.distinct <= 8).slice(0, 2);

  const ms = buildMeasures(ds, p, primary);
  let grain: Grain | undefined = date ? (p.months >= 5 ? 'month' : p.days >= 5 ? 'day' : undefined) : undefined;
  // summarised data cannot be shown in finer steps than the one it was summarised to
  const step = date ? ds.rollup?.dateStep[date] : undefined;
  if (step === 'year' || step === 'quarter') grain = step;
  else if (step === 'month' && grain === 'day') grain = 'month';
  const insights = buildInsights(ds, p, ms, primary, date, dimCols, cfg.currency);
  const ctx: Ctx = { ds, p, ms, date, grain, d0, d1, d2, small, cur: cfg.currency, insights, primaryName: primary ?? ms.count.name };

  const mk = (id: Design['id'], name: string, tagline: string, theme: ThemeId, pages: Page[]): Design => ({ id, name, tagline, theme, pages, measures: ms.list });
  return {
    profile: p,
    primary,
    date,
    dims: dimCols.map((c) => c.name),
    measures: ms.list,
    insights,
    designs: [
      mk('executive', 'Executive overview', 'One page: headline KPIs, the trend, what drives it, and written insights.', 'classic', executive(ctx)),
      mk('analyst', 'Analyst deep-dive', 'Three pages: overview, drivers (treemap, scatter, quarterly mix) and a detail table.', 'ocean', analyst(ctx)),
      mk('scorecard', 'KPI scorecard', 'Dense, number-first view with six KPIs and ranked breakdowns for monitoring.', 'sunset', scorecard(ctx)),
    ],
  };
}
