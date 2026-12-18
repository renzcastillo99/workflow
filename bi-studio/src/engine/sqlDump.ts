/**
 * Reads a SQL dump (mysqldump, pg_dump, sqlite .dump, or a hand-written script) and turns it into
 * statements SQLite can run. We only need the data, so this keeps CREATE TABLE (column names and a
 * coarse type) and INSERT / COPY rows, and quietly ignores everything else (indexes, keys, grants, SET…).
 *
 * It is a tolerant reader, not a SQL parser: anything it cannot make sense of is counted and reported.
 */

export type Dialect = 'mysql' | 'postgres' | 'generic';

export type DumpStatement =
  | { kind: 'create'; table: string; sql: string }
  | { kind: 'insert'; table: string; sql: string }
  | { kind: 'copy'; table: string; columns: string[]; rows: (string | null)[][] }
  | { kind: 'ignore' };

export function detectDialect(text: string): Dialect {
  const head = text.slice(0, 300_000);
  if (/ENGINE\s*=|\/\*!\d{5}|mysqldump|\bLOCK TABLES\b|AUTO_INCREMENT/i.test(head)) return 'mysql';
  if (/pg_dump|\bCOPY\s+\S+.*\bFROM\s+stdin\b|search_path|::\s*(text|integer|date|timestamp|numeric|character)/i.test(head)) return 'postgres';
  return 'generic';
}

interface Tok {
  k: 'str' | 'qid' | 'word' | 'punct' | 'ws';
  v: string;
}

const isWordChar = (c: string) => /[A-Za-z0-9_$\u0080-\uffff]/.test(c);

class Lexer {
  pos = 0;
  constructor(
    readonly text: string,
    readonly dialect: Dialect,
  ) {}

  /** Tokens up to and including the next top-level ';'. Null at the end of the text. */
  next(): Tok[] | null {
    const t = this.text;
    const n = t.length;
    const toks: Tok[] = [];
    while (this.pos < n) {
      const c = t[this.pos];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
        while (this.pos < n && /\s/.test(t[this.pos])) this.pos++;
        if (toks.length) toks.push({ k: 'ws', v: ' ' });
      } else if (c === '-' && t[this.pos + 1] === '-') {
        while (this.pos < n && t[this.pos] !== '\n') this.pos++;
      } else if (c === '#' && this.dialect === 'mysql' && (this.pos === 0 || t[this.pos - 1] === '\n')) {
        while (this.pos < n && t[this.pos] !== '\n') this.pos++;
      } else if (c === '/' && t[this.pos + 1] === '*') {
        const end = t.indexOf('*/', this.pos + 2);
        this.pos = end < 0 ? n : end + 2;
      } else if (c === "'") {
        // an E'..' string uses backslash escapes in PostgreSQL; N'..' is just a string
        let esc = this.dialect === 'mysql';
        const last = toks[toks.length - 1];
        if (last && last.k === 'word' && last.v.length === 1 && this.pos > 0 && t[this.pos - 1] === last.v) {
          if (/e/i.test(last.v)) {
            esc = true;
            toks.pop();
          } else if (/n/i.test(last.v)) toks.pop();
        }
        toks.push({ k: 'str', v: this.readString(esc) });
      } else if (c === '"' || c === '`') {
        toks.push({ k: 'qid', v: this.readQuoted(c) });
      } else if (c === '$' && /^\$[A-Za-z_]*\$/.test(t.slice(this.pos, this.pos + 40))) {
        const tag = /^\$[A-Za-z_]*\$/.exec(t.slice(this.pos, this.pos + 40))![0];
        const end = t.indexOf(tag, this.pos + tag.length);
        toks.push({ k: 'str', v: t.slice(this.pos + tag.length, end < 0 ? n : end) });
        this.pos = end < 0 ? n : end + tag.length;
      } else if (c === ';') {
        this.pos++;
        toks.push({ k: 'punct', v: ';' });
        return toks;
      } else if (isWordChar(c)) {
        const s = this.pos;
        while (this.pos < n && isWordChar(t[this.pos])) this.pos++;
        toks.push({ k: 'word', v: t.slice(s, this.pos) });
      } else {
        toks.push({ k: 'punct', v: c });
        this.pos++;
      }
    }
    return toks.length ? toks : null;
  }

  private readString(backslash: boolean): string {
    const t = this.text;
    const n = t.length;
    let out = '';
    this.pos++; // opening quote
    while (this.pos < n) {
      const c = t[this.pos];
      if (c === "'") {
        if (t[this.pos + 1] === "'") {
          out += "'";
          this.pos += 2;
          continue;
        }
        this.pos++;
        return out;
      }
      if (c === '\\' && backslash && this.pos + 1 < n) {
        const e = t[this.pos + 1];
        out += unescape(e);
        this.pos += 2;
        continue;
      }
      out += c;
      this.pos++;
    }
    return out;
  }

  private readQuoted(q: string): string {
    const t = this.text;
    const n = t.length;
    let out = '';
    this.pos++;
    while (this.pos < n) {
      const c = t[this.pos];
      if (c === q) {
        if (t[this.pos + 1] === q) {
          out += q;
          this.pos += 2;
          continue;
        }
        this.pos++;
        return out;
      }
      out += c;
      this.pos++;
    }
    return out;
  }

  /** The rows of a `COPY … FROM stdin;` block: tab-separated lines up to a line holding only `\.`. */
  readCopyBody(): (string | null)[][] {
    const t = this.text;
    const rows: (string | null)[][] = [];
    let i = t.indexOf('\n', this.pos);
    i = i < 0 ? t.length : i + 1;
    while (i < t.length) {
      let end = t.indexOf('\n', i);
      if (end < 0) end = t.length;
      const line = t.slice(i, end).replace(/\r$/, '');
      i = end + 1;
      if (line === '\\.') break;
      rows.push(line.split('\t').map((f) => (f === '\\N' ? null : f.replace(/\\(.)/g, (_m, ch: string) => unescape(ch)))));
    }
    this.pos = Math.min(i, t.length);
    return rows;
  }
}

function unescape(e: string): string {
  switch (e) {
    case 'n':
      return '\n';
    case 't':
      return '\t';
    case 'r':
      return '\r';
    case 'b':
      return '\b';
    case 'f':
      return '\f';
    case 'v':
      return '\v';
    case '0':
      return '';
    case 'Z':
      return '\x1a';
    default:
      return e; // \' \" \\ and anything else: the character itself
  }
}

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const up = (t: Tok | undefined) => (t && t.k === 'word' ? t.v.toUpperCase() : '');

/** Coarse SQLite column type from whatever the source database called it. */
export function affinity(type: string): 'INTEGER' | 'REAL' | 'TEXT' | 'BLOB' {
  const t = type.toLowerCase();
  if (/blob|bytea|binary|varbinary/.test(t)) return 'BLOB';
  if (/char|text|clob|uuid|enum|set|json|date|time|year|interval|point|geom|xml|inet/.test(t)) return 'TEXT';
  if (/int|serial|bool|bit/.test(t)) return 'INTEGER';
  if (/real|floa|doub|dec|numeric|number|money/.test(t)) return 'REAL';
  return 'TEXT';
}

const CONSTRAINT_START = new Set(['PRIMARY', 'UNIQUE', 'KEY', 'INDEX', 'CONSTRAINT', 'FOREIGN', 'CHECK', 'FULLTEXT', 'SPATIAL', 'EXCLUDE', 'LIKE', 'PERIOD']);
const TYPE_STOP = new Set(['NOT', 'NULL', 'DEFAULT', 'PRIMARY', 'UNIQUE', 'AUTO_INCREMENT', 'AUTOINCREMENT', 'COMMENT', 'COLLATE', 'CHARSET', 'REFERENCES', 'CHECK', 'GENERATED', 'ON', 'IDENTITY', 'CONSTRAINT', 'AS']);

/** Index of the name's last part after skipping `schema.` prefixes; returns [name, indexAfterName]. */
function readName(nw: Tok[], i: number): [string, number] {
  let name = '';
  while (i < nw.length && (nw[i].k === 'word' || nw[i].k === 'qid')) {
    name = nw[i].v;
    i++;
    if (nw[i]?.k === 'punct' && nw[i].v === '.') i++;
    else break;
  }
  return [name, i];
}

function splitTop(nw: Tok[], from: number): { items: Tok[][]; end: number } {
  const items: Tok[][] = [];
  let depth = 0;
  let cur: Tok[] = [];
  let i = from;
  for (; i < nw.length; i++) {
    const t = nw[i];
    if (t.k === 'punct' && t.v === '(') {
      depth++;
      if (depth === 1) continue;
    } else if (t.k === 'punct' && t.v === ')') {
      depth--;
      if (depth === 0) {
        if (cur.length) items.push(cur);
        return { items, end: i };
      }
    } else if (t.k === 'punct' && t.v === ',' && depth === 1) {
      items.push(cur);
      cur = [];
      continue;
    }
    cur.push(t);
  }
  if (cur.length) items.push(cur);
  return { items, end: nw.length };
}

function convertCreate(nw: Tok[]): DumpStatement {
  let i = 1;
  while (i < nw.length && ['TEMP', 'TEMPORARY', 'UNLOGGED', 'GLOBAL', 'LOCAL', 'OR', 'REPLACE'].includes(up(nw[i]))) i++;
  if (up(nw[i]) !== 'TABLE') return { kind: 'ignore' };
  i++;
  if (up(nw[i]) === 'IF' && up(nw[i + 1]) === 'NOT') i += 3;
  const [table, after] = readName(nw, i);
  if (!table || !(nw[after]?.k === 'punct' && nw[after].v === '(')) return { kind: 'ignore' };
  const { items } = splitTop(nw, after);
  const cols: string[] = [];
  for (const item of items) {
    const first = item[0];
    if (!first) continue;
    if (first.k === 'word' && CONSTRAINT_START.has(first.v.toUpperCase())) continue;
    if (first.k !== 'word' && first.k !== 'qid') continue;
    const words: string[] = [];
    for (let j = 1; j < item.length; j++) {
      const t = item[j];
      if (t.k !== 'word') continue;
      const w = t.v.toUpperCase();
      if (w === 'CHARACTER' && up(item[j + 1]) === 'SET') break;
      if (TYPE_STOP.has(w)) break;
      words.push(t.v);
    }
    cols.push(`${q(first.v)} ${affinity(words.join(' '))}`);
  }
  if (!cols.length) return { kind: 'ignore' };
  return { kind: 'create', table, sql: `CREATE TABLE IF NOT EXISTS ${q(table)} (${cols.join(', ')})` };
}

/** Write tokens back out as SQLite SQL, dropping PostgreSQL casts (`::date`) and MySQL string prefixes (`_binary`). */
function render(toks: Tok[]): string {
  let out = '';
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.k === 'punct' && t.v === ':' && toks[i + 1]?.k === 'punct' && toks[i + 1].v === ':') {
      i += 2;
      while (toks[i]?.k === 'ws') i++;
      while (toks[i]?.k === 'word') {
        i++;
        if (toks[i]?.k === 'ws' && ['VARYING', 'PRECISION', 'WITH', 'WITHOUT', 'TIME', 'ZONE'].includes(up(toks[i + 1]))) i++;
        else break;
      }
      if (toks[i]?.k === 'punct' && toks[i].v === '(') while (i < toks.length && !(toks[i].k === 'punct' && toks[i].v === ')')) i++;
      else i--;
      continue;
    }
    if (t.k === 'word' && /^_[A-Za-z0-9]+$/.test(t.v) && (toks[i + 1]?.k === 'str' || (toks[i + 1]?.k === 'ws' && toks[i + 2]?.k === 'str'))) continue;
    out += t.k === 'str' ? lit(t.v) : t.k === 'qid' ? q(t.v) : t.v;
  }
  return out;
}

function convertInsert(nw: Tok[]): DumpStatement {
  let i = 1;
  while (['IGNORE', 'LOW_PRIORITY', 'DELAYED', 'HIGH_PRIORITY', 'OR'].includes(up(nw[i]))) i += up(nw[i]) === 'OR' ? 2 : 1;
  if (up(nw[i]) === 'INTO') i++;
  const [table, after] = readName(nw, i);
  if (!table) return { kind: 'ignore' };
  let j = after;
  let cols = '';
  if (nw[j]?.k === 'punct' && nw[j].v === '(') {
    const { items, end } = splitTop(nw, j);
    cols = ` (${items.map((it) => q(it[0]?.v ?? '')).join(', ')})`;
    j = end + 1;
  }
  if (up(nw[j]) !== 'VALUES') return { kind: 'ignore' }; // INSERT … SELECT and friends
  // everything after VALUES, minus a trailing ';' and any ON CONFLICT / ON DUPLICATE KEY tail
  let rest = nw.slice(j + 1);
  const cut = rest.findIndex((t, k) => up(t) === 'ON' && (up(rest[k + 1]) === 'CONFLICT' || up(rest[k + 1]) === 'DUPLICATE'));
  if (cut >= 0) rest = rest.slice(0, cut);
  const values = render(rest.filter((t) => !(t.k === 'punct' && t.v === ';'))).trim();
  return { kind: 'insert', table, sql: `INSERT INTO ${q(table)}${cols} VALUES ${values}` };
}

/** Walks a dump one statement at a time (so a 100 MB file never has to be held as tokens at once). */
export function* readDump(text: string, dialect: Dialect = detectDialect(text)): Generator<DumpStatement> {
  const lx = new Lexer(text, dialect);
  for (let toks = lx.next(); toks; toks = lx.next()) {
    const nw = toks.filter((t) => t.k !== 'ws');
    const first = up(nw[0]);
    if (first === 'CREATE') yield convertCreate(nw);
    else if (first === 'INSERT' || first === 'REPLACE') yield convertInsert(nw);
    else if (first === 'COPY' && nw.some((t) => up(t) === 'STDIN')) {
      const [table, after] = readName(nw, 1);
      let columns: string[] = [];
      if (nw[after]?.k === 'punct' && nw[after].v === '(') columns = splitTop(nw, after).items.map((it) => it[0]?.v ?? '');
      yield { kind: 'copy', table, columns, rows: lx.readCopyBody() };
    } else yield { kind: 'ignore' };
  }
}
