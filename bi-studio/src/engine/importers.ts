import Papa from 'papaparse';
import type { Dataset } from '../types';
import { buildDataset } from './infer';

/** Tested up to this size in Chromium (about 600 MB of memory, ~3 s per page). */
export const MAX_ROWS = 1_000_000;

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '') || 'Data';
}

function fromMatrix(name: string, matrix: unknown[][]): Dataset {
  const rows = matrix.filter((r) => r.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));
  if (rows.length < 2) throw new Error('The file needs a header row and at least one row of data.');
  if (rows.length - 1 > MAX_ROWS) {
    throw new Error(`This file has ${(rows.length - 1).toLocaleString()} rows; the limit is ${MAX_ROWS.toLocaleString()}.`);
  }
  const [header, ...body] = rows;
  return buildDataset(name, header, body);
}

export async function importFile(file: File): Promise<Dataset> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  const name = stripExt(file.name);
  if (ext === 'xlsx') {
    const { default: readXlsx } = await import('read-excel-file/browser');
    const sheets = await readXlsx(file);
    const sheet = sheets.find((s) => s.data.length > 1) ?? sheets[0];
    if (!sheet) throw new Error('No worksheet found in this workbook.');
    return fromMatrix(name, sheet.data as unknown[][]);
  }
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
    const text = await file.text();
    const res = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), {
      skipEmptyLines: 'greedy',
      delimiter: ext === 'tsv' ? '\t' : undefined,
    });
    if (!res.data.length) throw new Error('The file is empty.');
    return fromMatrix(name, res.data);
  }
  if (ext === 'json') {
    const j = JSON.parse(await file.text());
    const arr: Record<string, unknown>[] = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : [];
    if (!arr.length || typeof arr[0] !== 'object') throw new Error('Expected a JSON array of objects.');
    const headers = Object.keys(arr[0]);
    return fromMatrix(name, [headers, ...arr.map((o) => headers.map((h) => o[h] ?? null))]);
  }
  if (ext === 'xls') throw new Error('Old .xls files are not supported. Save the workbook as .xlsx or .csv and try again.');
  throw new Error('Unsupported file type. Use .csv, .tsv, .xlsx or .json.');
}
