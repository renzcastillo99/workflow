import type { Cell, Column, Dataset, Measure, Rollup, Row } from '../types';
import { RollAcc, countRows, isRollColumn, needsRows } from './rollup';

/**
 * A small DAX-style formula language.
 *
 *   Measures      SUM([Revenue]) - SUM([Cost])           evaluated once per group (per bar, per row of a table…)
 *   Columns       [Revenue] - [Cost]                      evaluated once per row
 *
 * [Name] refers to a column (inside an aggregate or a column formula) or to another measure.
 * Aggregates accept any row expression, so SUM([Units] * [UnitPrice]) works like DAX's SUMX.
 */

export class ExprError extends Error {}

export type Node =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'ref'; name: string }
  | { t: 'call'; fn: string; args: Node[] }
  | { t: 'bin'; op: string; l: Node; r: Node }
  | { t: 'un'; op: string; x: Node };

interface Tok {
  k: 'num' | 'str' | 'id' | 'ref' | 'op' | 'eof';
  v: string;
  pos: number;
}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(src.slice(i))!;
      out.push({ k: 'num', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) s += src[j++];
      if (j >= src.length) throw new ExprError(`Unterminated text starting at position ${i + 1}`);
      out.push({ k: 'str', v: s, pos: i });
      i = j + 1;
      continue;
    }
    if (c === '[') {
      const j = src.indexOf(']', i);
      if (j < 0) throw new ExprError(`Missing "]" for the "[" at position ${i + 1}`);
      out.push({ k: 'ref', v: src.slice(i + 1, j).trim(), pos: i });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ k: 'id', v: src.slice(i, j), pos: i });
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<>', '<=', '>=', '&&', '||', '=='].includes(two)) {
      out.push({ k: 'op', v: two === '==' ? '=' : two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/^(),=<>&!'.includes(c)) {
      out.push({ k: 'op', v: c, pos: i });
      i++;
      continue;
    }
    throw new ExprError(`Unexpected character "${c}" at position ${i + 1}`);
  }
  out.push({ k: 'eof', v: '', pos: src.length });
  return out;
}

class Parser {
  private p = 0;
  constructor(private toks: Tok[]) {}
  private get cur() {
    return this.toks[this.p];
  }
  private atEnd() {
    return this.toks[this.p].k === 'eof';
  }
  private isOp(v: string) {
    return this.cur.k === 'op' && this.cur.v === v;
  }
  private eat(v: string) {
    if (!this.isOp(v)) throw new ExprError(`Expected "${v}" at position ${this.cur.pos + 1}`);
    this.p++;
  }
  parse(): Node {
    if (this.atEnd()) throw new ExprError('The formula is empty');
    const n = this.or();
    if (!this.atEnd()) throw new ExprError(`Unexpected "${this.cur.v}" at position ${this.cur.pos + 1}`);
    return n;
  }
  private or(): Node {
    let l = this.and();
    while (this.isOp('||')) {
      this.p++;
      l = { t: 'bin', op: '||', l, r: this.and() };
    }
    return l;
  }
  private and(): Node {
    let l = this.cmp();
    while (this.isOp('&&')) {
      this.p++;
      l = { t: 'bin', op: '&&', l, r: this.cmp() };
    }
    return l;
  }
  private cmp(): Node {
    let l = this.concat();
    while (this.cur.k === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(this.cur.v)) {
      const op = this.cur.v;
      this.p++;
      l = { t: 'bin', op, l, r: this.concat() };
    }
    return l;
  }
  private concat(): Node {
    let l = this.add();
    while (this.isOp('&')) {
      this.p++;
      l = { t: 'bin', op: '&', l, r: this.add() };
    }
    return l;
  }
  private add(): Node {
    let l = this.mul();
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.cur.v;
      this.p++;
      l = { t: 'bin', op, l, r: this.mul() };
    }
    return l;
  }
  private mul(): Node {
    let l = this.pow();
    while (this.isOp('*') || this.isOp('/')) {
      const op = this.cur.v;
      this.p++;
      l = { t: 'bin', op, l, r: this.pow() };
    }
    return l;
  }
  private pow(): Node {
    const l = this.unary();
    if (this.isOp('^')) {
      this.p++;
      return { t: 'bin', op: '^', l, r: this.pow() };
    }
    return l;
  }
  private unary(): Node {
    if (this.isOp('-') || this.isOp('+') || this.isOp('!')) {
      const op = this.cur.v;
      this.p++;
      return { t: 'un', op, x: this.unary() };
    }
    return this.primary();
  }
  private primary(): Node {
    const t = this.cur;
    if (t.k === 'num') {
      this.p++;
      return { t: 'num', v: Number(t.v) };
    }
    if (t.k === 'str') {
      this.p++;
      return { t: 'str', v: t.v };
    }
    if (t.k === 'ref') {
      this.p++;
      return { t: 'ref', name: t.v };
    }
    if (t.k === 'id') {
      this.p++;
      const up = t.v.toUpperCase();
      if (this.isOp('(')) {
        this.p++;
        const args: Node[] = [];
        if (!this.isOp(')')) {
          args.push(this.or());
          while (this.isOp(',')) {
            this.p++;
            args.push(this.or());
          }
        }
        this.eat(')');
        return { t: 'call', fn: up, args };
      }
      if (up === 'TRUE') return { t: 'bool', v: true };
      if (up === 'FALSE') return { t: 'bool', v: false };
      if (up === 'BLANK') return { t: 'call', fn: 'BLANK', args: [] };
      return { t: 'ref', name: t.v };
    }
    if (this.isOp('(')) {
      this.p++;
      const n = this.or();
      this.eat(')');
      return n;
    }
    throw new ExprError(
      t.k === 'eof' ? 'The formula ends unexpectedly' : `Unexpected "${t.v}" at position ${t.pos + 1}`,
    );
  }
}

const cache = new Map<string, Node>();
export function parse(src: string): Node {
  let n = cache.get(src);
  if (!n) {
    n = new Parser(tokenize(src)).parse();
    if (cache.size > 500) cache.clear();
    cache.set(src, n);
  }
  return n;
}

export interface Env {
  cols: Map<string, Column>;
  measuresByName: Map<string, Measure>;
  /** Present when the rows are groups made while importing a big file (see rollup.ts). */
  rollup?: Rollup;
}
export function makeEnv(ds: Dataset, measures: Measure[]): Env {
  return {
    cols: new Map(ds.columns.map((c) => [c.name, c])),
    measuresByName: new Map(measures.map((m) => [m.name, m])),
    rollup: ds.rollup,
  };
}

export interface Ctx extends Env {
  /** Rows of the current group (the filter context). */
  rows: Row[];
  /** Every row that survives slicers & filters, ignoring the visual's grouping. */
  allRows: Row[];
  /** Set while evaluating inside an aggregate or a calculated column. */
  row?: Row;
  depth: number;
}

const AGGS = new Set(['SUM', 'AVERAGE', 'AVG', 'MIN', 'MAX', 'COUNT', 'DISTINCTCOUNT', 'MEDIAN', 'COUNTROWS']);

function num(v: Cell): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
function truthy(v: Cell): boolean {
  return v === true || (typeof v === 'number' && v !== 0) || (typeof v === 'string' && v !== '');
}

export function evaluate(n: Node, c: Ctx): Cell {
  switch (n.t) {
    case 'num':
    case 'str':
    case 'bool':
      return n.v;
    case 'ref':
      return evalRef(n.name, c);
    case 'un': {
      const v = evaluate(n.x, c);
      if (n.op === '!') return !truthy(v);
      const x = num(v);
      return x === null ? null : n.op === '-' ? -x : x;
    }
    case 'bin':
      return evalBin(n, c);
    case 'call':
      return evalCall(n.fn, n.args, c);
  }
}

function evalRef(name: string, c: Ctx): Cell {
  if (c.row && c.cols.has(name)) return c.row[name] ?? null;
  const m = c.measuresByName.get(name);
  if (m) {
    if (c.depth > 25) throw new ExprError(`Measure [${name}] refers back to itself`);
    return evaluate(parse(m.expr), { ...c, row: undefined, depth: c.depth + 1 });
  }
  if (c.cols.has(name)) {
    throw new ExprError(`[${name}] is a column. Wrap it in an aggregate, e.g. SUM([${name}])`);
  }
  throw new ExprError(`Unknown column or measure [${name}]`);
}

function evalBin(n: Extract<Node, { t: 'bin' }>, c: Ctx): Cell {
  if (n.op === '&&') return truthy(evaluate(n.l, c)) && truthy(evaluate(n.r, c));
  if (n.op === '||') return truthy(evaluate(n.l, c)) || truthy(evaluate(n.r, c));
  const l = evaluate(n.l, c);
  const r = evaluate(n.r, c);
  switch (n.op) {
    case '&':
      return `${l ?? ''}${r ?? ''}`;
    case '=':
      return l === r || (l === null && r === '') || (l === '' && r === null);
    case '<>':
      return !(l === r || (l === null && r === '') || (l === '' && r === null));
    case '<':
    case '>':
    case '<=':
    case '>=': {
      if (l === null || r === null) return false;
      const a = typeof l === 'boolean' ? +l : l;
      const b = typeof r === 'boolean' ? +r : r;
      if (typeof a !== typeof b) return false;
      return n.op === '<' ? a < b : n.op === '>' ? a > b : n.op === '<=' ? a <= b : a >= b;
    }
  }
  // arithmetic: blanks count as 0 for + and -, and make * / ^ blank
  const a = num(l);
  const b = num(r);
  if (n.op === '+') return a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  if (n.op === '-') return a === null && b === null ? null : (a ?? 0) - (b ?? 0);
  if (a === null || b === null) return null;
  if (n.op === '*') return a * b;
  if (n.op === '/') return b === 0 ? null : a / b;
  if (n.op === '^') return Math.pow(a, b);
  throw new ExprError(`Unknown operator ${n.op}`);
}

const ROLL_FN: Record<string, 'sum' | 'avg' | 'min' | 'max' | 'count'> = { SUM: 'sum', AVERAGE: 'avg', AVG: 'avg', MIN: 'min', MAX: 'max', COUNT: 'count' };

/** Aggregates over summarised rows: weighted by how many source rows each group stands for. */
function aggregateRolled(fn: string, arg: Node, c: Ctx, roll: Rollup): Cell {
  if (arg.t !== 'ref' || !c.cols.has(arg.name)) throw new ExprError(needsRows(`${fn}() can only take one column, like ${fn}([Revenue]),`));
  const col = c.cols.get(arg.name);
  if (col?.hidden) throw new ExprError(`${arg.name} is a bookkeeping column of the summary and cannot be used.`);
  const f = ROLL_FN[fn];
  if (!f) {
    if (fn === 'DISTINCTCOUNT' && !col?.rollMeasure) {
      const seen = new Set<Cell>();
      for (const r of c.rows) {
        const v = r[arg.name];
        if (v !== null && v !== undefined) seen.add(v);
      }
      return seen.size;
    }
    throw new ExprError(needsRows(`${fn === 'MEDIAN' ? 'the median' : 'the distinct count'} of ${arg.name} cannot be worked out`));
  }
  const a = new RollAcc(arg.name, col, roll.weight);
  for (let i = 0; i < c.rows.length; i++) a.addRow(c.rows[i]);
  return a.result(f);
}

function aggregate(fn: string, arg: Node | undefined, c: Ctx): Cell {
  if (fn === 'COUNTROWS') return c.rollup ? countRows(c.rows, c.rollup) : c.rows.length;
  if (!arg) throw new ExprError(`${fn}() needs a column, e.g. ${fn}([Column])`);
  if (c.rollup) return aggregateRolled(fn, arg, c, c.rollup);
  const rows = c.rows;
  const n = rows.length;
  // The common case is a plain column, e.g. SUM([Revenue]): read the cell directly instead of walking the
  // expression tree for every row.
  const name = arg.t === 'ref' && c.cols.has(arg.name) ? arg.name : null;
  const rc: Ctx = { ...c, row: undefined };
  const read = (r: Row): Cell => {
    if (name !== null) return r[name] ?? null;
    rc.row = r;
    return evaluate(arg, rc);
  };
  if (fn === 'COUNT') {
    let k = 0;
    for (let i = 0; i < n; i++) {
      const v = read(rows[i]);
      if (v !== null && v !== '') k++;
    }
    return k;
  }
  if (fn === 'DISTINCTCOUNT') {
    const seen = new Set<Cell>();
    for (let i = 0; i < n; i++) {
      const v = read(rows[i]);
      if (v !== null) seen.add(v);
    }
    return seen.size;
  }
  if (fn === 'SUM' || fn === 'AVERAGE' || fn === 'AVG' || fn === 'MIN' || fn === 'MAX') {
    let sum = 0;
    let k = 0;
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < n; i++) {
      const v = num(read(rows[i]));
      if (v === null) continue;
      sum += v;
      lo = k === 0 ? v : Math.min(lo, v);
      hi = k === 0 ? v : Math.max(hi, v);
      k++;
    }
    if (fn === 'SUM') return sum;
    if (!k) return null;
    return fn === 'MIN' ? lo : fn === 'MAX' ? hi : sum / k;
  }
  const nums: number[] = [];
  for (let i = 0; i < n; i++) {
    const v = num(read(rows[i]));
    if (v !== null) nums.push(v);
  }
  if (!nums.length) return null;
  nums.sort((x, y) => x - y);
  const mid = nums.length >> 1;
  return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

/**
 * CALCULATE(expr, ALL()) does not depend on the group being drawn, so a table with 50,000 groups would
 * otherwise recompute the same grand total 50,000 times (that was the slowest thing in the app). The answer is
 * remembered per (rows, measures, expression) and dropped with them.
 */
const allCache = new WeakMap<object, WeakMap<object, WeakMap<object, Cell>>>();

function refsOf(n: Node, out: string[] = []): string[] {
  if (n.t === 'ref') out.push(n.name);
  else if (n.t === 'call') n.args.forEach((a) => refsOf(a, out));
  else if (n.t === 'bin') (refsOf(n.l, out), refsOf(n.r, out));
  else if (n.t === 'un') refsOf(n.x, out);
  return out;
}

function calculateOn(args: Node[], filters: Node[], rowsIn: Row[], c: Ctx): Cell {
  let rows = rowsIn;
  if (filters.length && c.rollup) {
    // a condition on a total ("Revenue > 100") would test the group's total, not each source row
    for (const f of filters) for (const name of refsOf(f)) if (isRollColumn(c.cols.get(name))) throw new ExprError(needsRows(`a condition on ${name} cannot be tested`));
  }
  if (filters.length) {
    const rc: Ctx = { ...c, row: undefined };
    rows = rows.filter((r) => {
      rc.row = r;
      return filters.every((f) => truthy(evaluate(f, rc)));
    });
  }
  return evaluate(args[0], { ...c, rows, row: undefined });
}

function arity(fn: string, args: Node[], min: number, max = min) {
  if (args.length < min || args.length > max) {
    const want = min === max ? `${min}` : `${min}–${max}`;
    throw new ExprError(`${fn}() takes ${want} argument${max === 1 ? '' : 's'}, got ${args.length}`);
  }
}

function evalCall(fn: string, args: Node[], c: Ctx): Cell {
  if (fn === 'MIN' || fn === 'MAX') {
    if (args.length === 2) {
      const a = num(evaluate(args[0], c));
      const b = num(evaluate(args[1], c));
      if (a === null || b === null) return a ?? b;
      return fn === 'MIN' ? Math.min(a, b) : Math.max(a, b);
    }
  }
  if (AGGS.has(fn)) {
    arity(fn, args, fn === 'COUNTROWS' ? 0 : 1);
    return aggregate(fn, args[0], c);
  }
  const ev = (i: number) => evaluate(args[i], c);
  switch (fn) {
    case 'BLANK':
      return null;
    case 'IF': {
      arity(fn, args, 2, 3);
      return truthy(ev(0)) ? ev(1) : args[2] ? ev(2) : null;
    }
    case 'DIVIDE': {
      arity(fn, args, 2, 3);
      const a = num(ev(0));
      const b = num(ev(1));
      if (a === null || b === null || b === 0) return args[2] ? ev(2) : null;
      return a / b;
    }
    case 'COALESCE': {
      for (let i = 0; i < args.length; i++) {
        const v = ev(i);
        if (v !== null && v !== '') return v;
      }
      return null;
    }
    case 'ISBLANK':
      arity(fn, args, 1);
      return ev(0) === null;
    case 'AND':
      arity(fn, args, 2);
      return truthy(ev(0)) && truthy(ev(1));
    case 'OR':
      arity(fn, args, 2);
      return truthy(ev(0)) || truthy(ev(1));
    case 'NOT':
      arity(fn, args, 1);
      return !truthy(ev(0));
    case 'ROUND': {
      arity(fn, args, 1, 2);
      const x = num(ev(0));
      if (x === null) return null;
      const d = args[1] ? (num(ev(1)) ?? 0) : 0;
      const f = Math.pow(10, d);
      return Math.round(x * f) / f;
    }
    case 'ABS': {
      arity(fn, args, 1);
      const x = num(ev(0));
      return x === null ? null : Math.abs(x);
    }
    case 'SQRT': {
      arity(fn, args, 1);
      const x = num(ev(0));
      return x === null || x < 0 ? null : Math.sqrt(x);
    }
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
    case 'QUARTER': {
      arity(fn, args, 1);
      const x = num(ev(0));
      if (x === null) return null;
      const d = new Date(x);
      if (fn === 'YEAR') return d.getUTCFullYear();
      if (fn === 'MONTH') return d.getUTCMonth() + 1;
      if (fn === 'QUARTER') return Math.floor(d.getUTCMonth() / 3) + 1;
      return d.getUTCDate();
    }
    case 'UPPER':
    case 'LOWER':
    case 'LEN': {
      arity(fn, args, 1);
      const v = ev(0);
      if (v === null) return null;
      const s = String(v);
      return fn === 'UPPER' ? s.toUpperCase() : fn === 'LOWER' ? s.toLowerCase() : s.length;
    }
    case 'LEFT': {
      arity(fn, args, 2);
      const v = ev(0);
      return v === null ? null : String(v).slice(0, num(ev(1)) ?? 0);
    }
    case 'CONCATENATE':
      return args.map((_, i) => ev(i) ?? '').join('');
    case 'ALL':
    case 'ALLSELECTED':
      throw new ExprError(`${fn}() can only be used inside CALCULATE(), e.g. CALCULATE(SUM([Sales]), ${fn}())`);
    case 'CALCULATE': {
      if (args.length < 1) throw new ExprError('CALCULATE() needs an expression, e.g. CALCULATE(SUM([Sales]), [Region] = "Luzon")');
      let rows = c.rows;
      let all = false;
      const filters: Node[] = [];
      for (const a of args.slice(1)) {
        if (a.t === 'call' && (a.fn === 'ALL' || a.fn === 'ALLSELECTED')) {
          rows = c.allRows;
          all = true;
        } else filters.push(a);
      }
      if (all) {
        // same rows + same measures + same expression = same answer, whichever group asks
        let byEnv = allCache.get(c.allRows);
        if (!byEnv) allCache.set(c.allRows, (byEnv = new WeakMap()));
        let byArgs = byEnv.get(c.measuresByName);
        if (!byArgs) byEnv.set(c.measuresByName, (byArgs = new WeakMap()));
        if (byArgs.has(args)) return byArgs.get(args) as Cell;
        const out = calculateOn(args, filters, rows, c);
        byArgs.set(args, out);
        return out;
      }
      return calculateOn(args, filters, rows, c);
    }
    default:
      throw new ExprError(`Unknown function ${fn}()`);
  }
}

export interface Check {
  ok: boolean;
  value?: Cell;
  error?: string;
}

/** Try a formula against the data so the editor can show a live preview or a helpful error. */
export function check(src: string, ds: Dataset, measures: Measure[], mode: 'measure' | 'column'): Check {
  try {
    const node = parse(src);
    const env = makeEnv(ds, measures);
    if (mode === 'column') {
      const row = ds.rows[0] ?? {};
      return { ok: true, value: evaluate(node, { ...env, rows: ds.rows, allRows: ds.rows, row, depth: 0 }) };
    }
    return { ok: true, value: evaluate(node, { ...env, rows: ds.rows, allRows: ds.rows, depth: 0 }) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Compute a calculated column for every row (in order, so later columns can use earlier ones). */
export function computeColumn(ds: Dataset, measures: Measure[], col: Column): Row[] {
  const node = parse(col.calc ?? '');
  const env = makeEnv(ds, measures);
  const ctxBase: Ctx = { ...env, rows: ds.rows, allRows: ds.rows, depth: 0 };
  return ds.rows.map((r) => {
    const v = evaluate(node, { ...ctxBase, row: r });
    const out: Cell = typeof v === 'number' && !Number.isFinite(v) ? null : v;
    return { ...r, [col.name]: out };
  });
}
