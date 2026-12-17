import type { Dataset, Report } from '../types';

const REPORT_KEY = 'bi-studio:report:v1';
const DB = 'bi-studio';

export function saveReportLocal(r: Report): void {
  try {
    localStorage.setItem(REPORT_KEY, JSON.stringify(r));
  } catch {
    /* quota or private mode: ignore */
  }
}
export function loadReportLocal(): Report | null {
  try {
    const s = localStorage.getItem(REPORT_KEY);
    return s ? (JSON.parse(s) as Report) : null;
  } catch {
    return null;
  }
}

export function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      // version history: one record per saved version, datasets stored once and shared between versions
      if (!db.objectStoreNames.contains('versions')) db.createObjectStore('versions', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('datasets')) db.createObjectStore('datasets');
    };
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
export async function saveDatasetLocal(ds: Dataset): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(ds, 'dataset');
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  } catch {
    /* ignore */
  }
}
export async function loadDatasetLocal(): Promise<Dataset | null> {
  try {
    const db = await openDb();
    const out = await new Promise<Dataset | null>((res, rej) => {
      const req = db.transaction('kv').objectStore('kv').get('dataset');
      req.onsuccess = () => res((req.result as Dataset) ?? null);
      req.onerror = () => rej(req.error);
    });
    db.close();
    return out;
  } catch {
    return null;
  }
}

export interface ReportFile {
  app: 'bi-studio';
  version: 1;
  report: Report;
  dataset: Dataset;
}

export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseReportFile(text: string): ReportFile {
  const j = JSON.parse(text) as Partial<ReportFile>;
  if (j.app !== 'bi-studio' || !j.report || !j.dataset || !Array.isArray(j.report.pages) || !Array.isArray(j.dataset.rows)) {
    throw new Error('This is not a BI Studio report file.');
  }
  return j as ReportFile;
}
