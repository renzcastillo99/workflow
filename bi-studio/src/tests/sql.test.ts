import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { affinity, detectDialect, readDump } from '../engine/sqlDump';
import { checkReadOnly, openSqlBytes, queryToDataset, suggestJoins, type EngineOptions } from '../engine/sql';

const require = createRequire(import.meta.url);
let opts: EngineOptions;
beforeAll(() => {
  const wasm = readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
  opts = { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer };
});
const enc = (s: string) => new TextEncoder().encode(s);

const MYSQL = `-- MySQL dump 10.13  Distrib 8.0.34
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
DROP TABLE IF EXISTS \`customers\`;
CREATE TABLE \`customers\` (
  \`id\` int unsigned NOT NULL AUTO_INCREMENT,
  \`name\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`region\` varchar(40) DEFAULT NULL,
  \`joined\` date DEFAULT NULL,
  PRIMARY KEY (\`id\`),
  KEY \`idx_region\` (\`region\`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
LOCK TABLES \`customers\` WRITE;
INSERT INTO \`customers\` VALUES (1,'Dela Cruz\\'s Store','NCR','2023-01-15'),(2,'Santos; Sons','Cebu','2023-02-01'),(3,'Line\\nBreak','NCR',NULL);
UNLOCK TABLES;
CREATE TABLE \`orders\` (
  \`id\` int NOT NULL AUTO_INCREMENT,
  \`customer_id\` int NOT NULL,
  \`amount\` decimal(10,2) NOT NULL,
  \`ordered_at\` datetime NOT NULL,
  PRIMARY KEY (\`id\`),
  CONSTRAINT \`fk_c\` FOREIGN KEY (\`customer_id\`) REFERENCES \`customers\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO \`orders\` VALUES (1,1,1200.50,'2024-01-03 10:00:00'),(2,1,300.00,'2024-02-10 09:30:00'),(3,2,99.99,'2024-02-11 12:00:00');
`;

const PG = `--
-- PostgreSQL database dump
--
SET statement_timeout = 0;
SET search_path = public, pg_catalog;
CREATE TABLE public.products (
    id integer NOT NULL,
    sku character varying(20) NOT NULL,
    price numeric(12,2),
    active boolean DEFAULT true,
    created timestamp without time zone,
    note text
);
CREATE SEQUENCE public.products_id_seq START WITH 1;
COPY public.products (id, sku, price, active, created, note) FROM stdin;
1\tAB-1\t10.50\tt\t2024-03-01 08:00:00\tfirst
2\tAB-2\t\\N\tf\t2024-03-02 09:00:00\ttab\\there
3\tAB-3\t7.25\tt\t\\N\tback\\\\slash
\\.
ALTER TABLE ONLY public.products ADD CONSTRAINT products_pkey PRIMARY KEY (id);
CREATE TABLE public.sales (
    product_id integer,
    qty integer,
    day date,
    memo text
);
INSERT INTO public.sales (product_id, qty, day, memo) VALUES (1, 5, '2024-03-05'::date, E'it\\'s ok\\nline2');
INSERT INTO public.sales (product_id, qty, day, memo) VALUES (2, 3, '2024-03-06'::date, 'plain \\ backslash');
`;

describe('dump reader', () => {
  it('detects the dialect', () => {
    expect(detectDialect(MYSQL)).toBe('mysql');
    expect(detectDialect(PG)).toBe('postgres');
    expect(detectDialect('CREATE TABLE t (a int);')).toBe('generic');
  });
  it('maps source types to coarse SQLite types', () => {
    expect(affinity('varchar')).toBe('TEXT');
    expect(affinity('int unsigned')).toBe('INTEGER');
    expect(affinity('decimal')).toBe('REAL');
    expect(affinity('double precision')).toBe('REAL');
    expect(affinity('timestamp without time zone')).toBe('TEXT');
    expect(affinity('datetime')).toBe('TEXT'); // not mistaken for an integer
    expect(affinity('uuid')).toBe('TEXT');
    expect(affinity('tinyint')).toBe('INTEGER');
    expect(affinity('bytea')).toBe('BLOB');
  });
  it('turns a CREATE TABLE into plain columns and drops keys / options', () => {
    const st = [...readDump(MYSQL)].filter((s) => s.kind === 'create');
    expect(st).toHaveLength(2);
    expect(st[0]).toMatchObject({ table: 'customers', sql: 'CREATE TABLE IF NOT EXISTS "customers" ("id" INTEGER, "name" TEXT, "region" TEXT, "joined" TEXT)' });
  });
});

describe('MySQL dump', () => {
  it('loads tables and rows, including quotes, semicolons and newlines inside strings', async () => {
    const s = await openSqlBytes('shop.sql', enc(MYSQL), opts);
    expect(s.kind).toBe('dump');
    expect(s.skipped).toBe(0);
    expect(s.tables.map((t) => [t.name, t.rows])).toEqual([['customers', 3], ['orders', 3]]);
    const r = s.run('SELECT id, name FROM customers ORDER BY id');
    expect(r.rows).toEqual([[1, "Dela Cruz's Store"], [2, 'Santos; Sons'], [3, 'Line\nBreak']]);
  });
  it('a join across the tables gives correct totals', async () => {
    const s = await openSqlBytes('shop.sql', enc(MYSQL), opts);
    const r = s.run('SELECT c.region, ROUND(SUM(o.amount),2) AS total FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.region ORDER BY c.region');
    expect(r.rows).toEqual([['Cebu', 99.99], ['NCR', 1500.5]]);
  });
  it('becomes a typed dataset (dates as dates, amounts as numbers)', async () => {
    const s = await openSqlBytes('shop.sql', enc(MYSQL), opts);
    const ds = queryToDataset('Orders', s.run('SELECT * FROM orders'));
    const types = Object.fromEntries(ds.columns.map((c) => [c.name, c.type]));
    expect(types.amount).toBe('number');
    expect(types.ordered_at).toBe('date');
    expect(ds.rows).toHaveLength(3);
    expect(ds.rows.reduce((n, r) => n + (r.amount as number), 0)).toBeCloseTo(1600.49, 2);
  });
});

describe('PostgreSQL dump', () => {
  it('reads COPY blocks (NULLs, tabs, backslashes) and INSERTs with casts and E-strings', async () => {
    const s = await openSqlBytes('pg.sql', enc(PG), opts);
    expect(s.skipped).toBe(0);
    expect(s.tables.map((t) => [t.name, t.rows])).toEqual([['products', 3], ['sales', 2]]);
    const p = s.run('SELECT id, sku, price, active, created, note FROM products ORDER BY id').rows;
    expect(p[0]).toEqual([1, 'AB-1', 10.5, 't', '2024-03-01 08:00:00', 'first']);
    expect(p[1][2]).toBeNull();
    expect(p[1][5]).toBe('tab\there');
    expect(p[2][4]).toBeNull();
    expect(p[2][5]).toBe('back\\slash');
    const sales = s.run('SELECT day, memo FROM sales ORDER BY product_id').rows;
    expect(sales[0]).toEqual(['2024-03-05', "it's ok\nline2"]);
    expect(sales[1][1]).toBe('plain \\ backslash'); // no escapes in an ordinary string
  });
});

describe('SQLite file', () => {
  it('opens a real .db file and lists its tables and columns', async () => {
    const SQL = await initSqlJs({ wasmBinary: opts.wasmBinary });
    const db = new SQL.Database();
    db.run('CREATE TABLE sales (id INTEGER, region TEXT, amount REAL, day TEXT)');
    db.run("INSERT INTO sales VALUES (1,'NCR',100.5,'2024-01-01'),(2,'Cebu',50,'2024-01-02')");
    db.run('CREATE TABLE blobs (id INTEGER, data BLOB)');
    db.run("INSERT INTO blobs VALUES (1, x'0102')");
    const bytes = db.export();
    const s = await openSqlBytes('shop.db', bytes, opts);
    expect(s.kind).toBe('sqlite');
    expect(s.tables.find((t) => t.name === 'sales')).toMatchObject({ rows: 2, columns: [{ name: 'id' }, { name: 'region' }, { name: 'amount' }, { name: 'day' }] });
    expect(s.run('SELECT data FROM blobs').rows).toEqual([[null]]); // binary becomes empty, never crashes
  });
  it('rejects files that are neither SQLite nor a dump', async () => {
    await expect(openSqlBytes('x.db', enc('hello world, not a database'), opts)).rejects.toThrow(/not a SQLite database/);
  });
  it('rejects a .sql file with no tables', async () => {
    await expect(openSqlBytes('x.sql', enc('SELECT 1; -- nothing here'), opts)).rejects.toThrow(/No CREATE TABLE/);
  });
});

describe('queries', () => {
  it('allows only a single SELECT / WITH', () => {
    expect(checkReadOnly(' -- hi\nSELECT 1;')).toBe('SELECT 1');
    expect(checkReadOnly('WITH a AS (SELECT 1 x) SELECT * FROM a')).toContain('WITH');
    expect(checkReadOnly("SELECT 'a;b' AS x")).toContain("'a;b'");
    expect(() => checkReadOnly('DROP TABLE t')).toThrow(/Only SELECT/);
    expect(() => checkReadOnly('DELETE FROM t')).toThrow(/Only SELECT/);
    expect(() => checkReadOnly('SELECT 1; DROP TABLE t')).toThrow(/one query/);
    expect(() => checkReadOnly('  ')).toThrow(/Type a query/);
  });
  it('caps rows and says so', async () => {
    const s = await openSqlBytes('shop.sql', enc(MYSQL), opts);
    const r = s.run('SELECT * FROM orders', 2);
    expect(r.rows).toHaveLength(2);
    expect(r.truncated).toBe(true);
    expect(s.run('SELECT * FROM orders', 3).truncated).toBe(false);
  });
  it('reports a bad query in words, and an empty result clearly', async () => {
    const s = await openSqlBytes('shop.sql', enc(MYSQL), opts);
    expect(() => s.run('SELECT nope FROM orders')).toThrow(/no such column/i);
    expect(() => queryToDataset('x', s.run('SELECT * FROM orders WHERE amount > 1e9'))).toThrow(/no rows/);
  });
  it('de-duplicates repeated column names from a join', async () => {
    const s = await openSqlBytes('shop.sql', enc(MYSQL), opts);
    const ds = queryToDataset('j', s.run('SELECT c.id, o.id FROM orders o JOIN customers c ON c.id = o.customer_id'));
    expect(new Set(ds.columns.map((c) => c.name)).size).toBe(2);
  });
});

describe('join suggestions', () => {
  it('finds orders.customer_id → customers.id and the suggested query runs', async () => {
    const s = await openSqlBytes('shop.sql', enc(MYSQL), opts);
    const sug = suggestJoins(s.tables);
    expect(sug).toHaveLength(1);
    expect(sug[0].label).toBe('orders + customers');
    const r = s.run(sug[0].query);
    expect(r.rows).toHaveLength(3);
    expect(new Set(r.columns).size).toBe(r.columns.length); // clashing names were aliased
    expect(r.columns).toEqual(['id', 'customer_id', 'amount', 'ordered_at', 'name', 'region', 'joined']);
  });
  it('aliases a column that exists in both tables so nothing is overwritten', async () => {
    const SQL = await initSqlJs({ wasmBinary: opts.wasmBinary });
    const db = new SQL.Database();
    db.run('CREATE TABLE products (id INTEGER, name TEXT)');
    db.run('CREATE TABLE items (id INTEGER, name TEXT, product_id INTEGER)');
    db.run("INSERT INTO products VALUES (1,'Rice')");
    db.run("INSERT INTO items VALUES (10,'Line A',1)");
    const s = await openSqlBytes('x.db', db.export(), opts);
    const sug = suggestJoins(s.tables);
    expect(sug.map((x) => x.label)).toEqual(['items + products']);
    const r = s.run(sug[0].query);
    expect(r.columns).toEqual(['id', 'name', 'product_id', 'product_name']);
    expect(r.rows).toEqual([[10, 'Line A', 1, 'Rice']]);
  });
  it('suggests nothing when no column looks like a key', () => {
    expect(suggestJoins([{ name: 'a', rows: 1, columns: [{ name: 'x', type: '' }] }])).toEqual([]);
  });
});
