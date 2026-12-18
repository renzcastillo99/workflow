import type { Database, SqlJsStatic } from 'sql.js';
import type { Dataset } from '../types';
import { buildDataset } from './infer';
import { MAX_ROWS } from './importers';
import { readDump } from './sqlDump';

/**
 * SQL support that works without a server: SQLite database files and .sql dumps are opened inside the
 * browser (SQLite compiled to WebAssembly) and the person writes a SELECT to decide what becomes the
 * dataset. Nothing is uploaded.
 *
 * Live connections to PostgreSQL / MySQL / SQL Server are NOT possible from a web page (browsers cannot
 * open database connections), so those need an export (CSV, dump) or a small bridge program.
 */

export const SQL_EXT = /\.(db|sqlite|sqlite3|db3|sql)$/i;
export const MAX_SQL_BYTES = 400 * 1024 * 1024;

export interface EngineOptions {
  /** Supply the WebAssembly bytes directly (used by tests). In the browser the bundled file is fetched. */
  wasmBinary?: ArrayBuffer;
}

let enginePromise: Promise<SqlJsStatic> | null = null;
export function loadEngine(opts: EngineOptions = {}): Promise<SqlJsStatic> {
  enginePromise ??= (async () => {
    const mod = await import('sql.js');
    const init = (mod as unknown as { default: typeof import('sql.js').default }).default;
    if (opts.wasmBinary) return init({ wasmBinary: opts.wasmBinary });
    const url = (await import('sql.js/dist/sql-wasm.wasm?url')).default;
    return init({ locateFile: () => url });
  })().catch((e) => {
    enginePromise = null;
    throw e;
  });
  return enginePromise;
}

export interface TableInfo {
  name: string;
  rows: number;
  columns: { name: string; type: string }[];
}
export interface QueryResult {
  columns: string[];
  rows: unknown[][];
  /** True when there were more rows than the limit. */
  truncated: boolean;
}

const quoteId = (s: string) => `"${s.replace(/"/g, '""')}"`;

export class SqlSession {
  tables: TableInfo[] = [];
  /** Things that went wrong while reading a dump (statements that were skipped). */
  problems: string[] = [];
  skipped = 0;
  constructor(
    readonly fileName: string,
    readonly kind: 'sqlite' | 'dump',
    private db: Database,
  ) {}

  refreshTables(): void {
    const res = this.db.exec("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name");
    const names = (res[0]?.values ?? []).map((r) => String(r[0]));
    this.tables = names.map((name) => {
      const info = this.db.exec(`PRAGMA table_info(${quoteId(name)})`)[0]?.values ?? [];
      let rows = 0;
      try {
        rows = Number(this.db.exec(`SELECT COUNT(*) FROM ${quoteId(name)}`)[0].values[0][0]);
      } catch {
        /* a view that does not run: leave 0 */
      }
      return { name, rows, columns: info.map((r) => ({ name: String(r[1]), type: String(r[2] || '') })) };
    });
  }

  /** Run one SELECT (or WITH / VALUES) and return at most `limit` rows. */
  run(query: string, limit = MAX_ROWS): QueryResult {
    const sql = checkReadOnly(query);
    const st = this.db.prepare(`SELECT * FROM (${sql}) LIMIT ${Math.floor(limit) + 1}`);
    try {
      const columns = st.getColumnNames();
      const rows: unknown[][] = [];
      while (st.step()) rows.push(st.get().map(plain));
      const truncated = rows.length > limit;
      if (truncated) rows.length = limit;
      return { columns, rows, truncated };
    } finally {
      st.free();
    }
  }

  close(): void {
    this.db.close();
  }
}

function plain(v: unknown): unknown {
  if (v instanceof Uint8Array) return null; // binary data cannot be charted
  if (typeof v === 'bigint') return Number(v);
  return v;
}

/** Only a single read query is allowed; returns it without a trailing semicolon. */
export function checkReadOnly(query: string): string {
  const sql = query.replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)+/g, '').replace(/[\s;]+$/g, '');
  if (!sql) throw new Error('Type a query first, for example: SELECT * FROM orders');
  if (!/^(select|with|values)\b/i.test(sql)) throw new Error('Only SELECT queries are allowed here. BI Studio reads your data; it never changes it.');
  // one statement only: a ';' outside quotes means a second statement
  const bare = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|--[^\n]*|\/\*[\s\S]*?\*\//g, '');
  if (bare.includes(';')) throw new Error('Run one query at a time (remove the extra “;”).');
  return sql;
}

const SQLITE_MAGIC = 'SQLite format 3';

export async function openSqlBytes(fileName: string, bytes: Uint8Array, opts?: EngineOptions): Promise<SqlSession> {
  if (bytes.length > MAX_SQL_BYTES) {
    throw new Error(`This file is ${(bytes.length / 1048576).toFixed(0)} MB, more than a browser can hold. Export just the tables you need (or a filtered query) to CSV instead.`);
  }
  const SQL = await loadEngine(opts);
  const isSqlite = new TextDecoder().decode(bytes.subarray(0, SQLITE_MAGIC.length)) === SQLITE_MAGIC;
  const isDumpName = /\.sql$/i.test(fileName);
  if (!isSqlite && !isDumpName) throw new Error('That file is not a SQLite database. For MySQL or PostgreSQL, export a .sql dump or the table as CSV.');

  if (isSqlite) {
    let db: Database;
    try {
      db = new SQL.Database(bytes);
      db.exec('SELECT 1 FROM sqlite_master LIMIT 1');
    } catch {
      throw new Error('Could not open that SQLite file. It may be encrypted or damaged.');
    }
    const s = new SqlSession(fileName, 'sqlite', db);
    s.refreshTables();
    if (!s.tables.length) throw new Error('This database has no tables.');
    return s;
  }

  const db = new SQL.Database();
  const s = new SqlSession(fileName, 'dump', db);
  loadDump(db, new TextDecoder().decode(bytes), s);
  s.refreshTables();
  if (!s.tables.length) {
    db.close();
    throw new Error(
      s.problems.length
        ? `No tables could be read from this dump. First problem: ${s.problems[0]}`
        : 'No CREATE TABLE statements were found in this file. Is it a data dump (not only a schema or a stored procedure)?',
    );
  }
  return s;
}

function loadDump(db: Database, text: string, s: SqlSession): void {
  const fail = (what: string, e: unknown) => {
    s.skipped++;
    if (s.problems.length < 6) s.problems.push(`${what}: ${e instanceof Error ? e.message : String(e)}`);
  };
  db.exec('BEGIN');
  try {
    for (const st of readDump(text)) {
      if (st.kind === 'create' || st.kind === 'insert') {
        try {
          db.run(st.sql);
        } catch (e) {
          fail(`${st.kind === 'create' ? 'CREATE' : 'INSERT into'} ${st.table}`, e);
        }
      } else if (st.kind === 'copy' && st.rows.length) {
        const cols = st.columns.length ? ` (${st.columns.map(quoteId).join(', ')})` : '';
        const width = st.columns.length || st.rows[0].length;
        try {
          const ins = db.prepare(`INSERT INTO ${quoteId(st.table)}${cols} VALUES (${Array(width).fill('?').join(',')})`);
          try {
            for (const r of st.rows) ins.run(r.slice(0, width));
          } finally {
            ins.free();
          }
        } catch (e) {
          fail(`COPY into ${st.table}`, e);
        }
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export async function openSqlFile(file: File, opts?: EngineOptions): Promise<SqlSession> {
  return openSqlBytes(file.name, new Uint8Array(await file.arrayBuffer()), opts);
}

/** Turn a query result into a dataset the report builder understands. */
export function queryToDataset(name: string, res: QueryResult): Dataset {
  if (!res.rows.length) throw new Error('That query returned no rows.');
  return buildDataset(name, res.columns, res.rows);
}

// ---- helping people join tables -----------------------------------------------------------------------

export interface JoinSuggestion {
  label: string;
  query: string;
}

const singular = (w: string) => (w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.endsWith('ses') ? w.slice(0, -2) : w.endsWith('s') ? w.slice(0, -1) : w);

/** Find likely foreign keys (`orders.customer_id` → `customers.id`) and write the join for them. */
export function suggestJoins(tables: TableInfo[]): JoinSuggestion[] {
  const byStem = new Map<string, TableInfo>();
  for (const t of tables) byStem.set(singular(t.name.toLowerCase()), t);
  const out: JoinSuggestion[] = [];
  for (const a of tables) {
    for (const col of a.columns) {
      const m = /^(.*?)_?id$/i.exec(col.name);
      if (!m || !m[1]) continue;
      const b = byStem.get(singular(m[1].toLowerCase()));
      if (!b || b === a) continue;
      const key = b.columns.find((c) => c.name.toLowerCase() === 'id') ?? b.columns.find((c) => c.name.toLowerCase() === col.name.toLowerCase());
      if (!key) continue;
      const taken = new Set(a.columns.map((c) => c.name.toLowerCase()));
      const pick = [
        ...a.columns.map((c) => `a.${quoteId(c.name)}`),
        ...b.columns
          .filter((c) => c !== key)
          .map((c) => (taken.has(c.name.toLowerCase()) ? `b.${quoteId(c.name)} AS ${quoteId(`${singular(b.name)}_${c.name}`)}` : `b.${quoteId(c.name)}`)),
      ];
      out.push({
        label: `${a.name} + ${b.name}`,
        query: `SELECT ${pick.join(',\n       ')}\nFROM ${quoteId(a.name)} a\nLEFT JOIN ${quoteId(b.name)} b ON a.${quoteId(col.name)} = b.${quoteId(key.name)}`,
      });
    }
  }
  return out;
}
