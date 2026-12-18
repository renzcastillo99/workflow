import { create } from 'zustand';
import type {
  Column,
  ColType,
  CrossFilter,
  Dataset,
  Filter,
  Measure,
  Page,
  Report,
  ThemeId,
  Visual,
  VisualType,
} from './types';
import { buildSampleDataset, buildSampleReport, emptyReport, newVisual } from './engine/sample';
import { uid } from './engine/util';
import { coerce } from './engine/infer';
import { autoPlace, changeType, dropOnWell, removeRef, type FieldRef } from './engine/wells';
import { check, computeColumn } from './engine/expr';
import type { Design } from './engine/autodash';
import { hasContent, saveVersion } from './engine/versions';
import { applyLayout, resetLayout, sameLayout, type Device, type Placed } from './engine/responsive';
import type { SharePayload } from './engine/share';
import type { VisualResult } from './engine/visualQuery';
import {
  loadDatasetLocal,
  loadReportLocal,
  saveDatasetLocal,
  saveReportLocal,
  type ReportFile,
} from './engine/storage';

export type Dialog = null | { kind: 'measure'; id?: string } | { kind: 'column'; name?: string };
export type RightTab = 'build' | 'format' | 'filters';

/** Set while someone else's share file is open: everything is read-only and nothing is saved over the person's own work. */
export interface Viewing {
  label: string;
  mode: SharePayload['mode'];
  notes: string[];
  truncated: string[];
  allowCopy: boolean;
  /** `summary` files: the finished result of each chart. */
  snapshot?: Record<string, VisualResult>;
  /** What the person had open before, put back when they leave. */
  stash: Pick<State, 'ds' | 'report' | 'past' | 'future' | 'pageId' | 'view' | 'readMode'>;
}

interface State {
  ds: Dataset;
  report: Report;
  past: Report[];
  future: Report[];
  pageId: string;
  selectedId: string | null;
  cross: CrossFilter | null;
  view: 'report' | 'data';
  readMode: boolean;
  rightTab: RightTab;
  dialog: Dialog;
  toast: string | null;
  ready: boolean;
  /** True while the browser is laying the page out for paper. */
  printing: boolean;
  /** The Auto-dashboard ("AI analyst") dialog. */
  wizard: boolean;
  /** The version-history dialog. */
  history: boolean;
  /** The Share dialog. */
  share: boolean;
  /** Text of a password-protected share file waiting for its password. */
  unlock: string | null;
  /** The welcome screen (shown on a first visit, and from the logo). */
  welcome: boolean;
  /** Width (px) of the phone / tablet preview above the canvas; null = use the real width. Never saved with the report. */
  previewWidth: number | null;
  viewing: Viewing | null;

  // plumbing
  init: () => Promise<void>;
  notify: (msg: string) => void;
  setUi: (p: Partial<Pick<State, 'view' | 'readMode' | 'rightTab' | 'dialog' | 'selectedId' | 'wizard' | 'history' | 'share' | 'unlock' | 'welcome' | 'previewWidth'>>) => void;
  /** Open a share file read-only. The person's own report is kept aside and returns on exit. */
  openShared: (p: SharePayload) => void;
  exitViewer: () => void;
  /** Turn the shared report into the person's own, editable report (only when the sender allowed it). */
  makeCopy: () => void;
  /** Replace everything. The report being replaced is saved to version history first (`why` names that version; false skips it). */
  loadAll: (ds: Dataset, report: Report, why?: string | false) => void;
  /** Swap in a report built on the data already loaded. Undoable. */
  restoreReport: (report: Report) => void;
  newFromDataset: (ds: Dataset) => void;
  loadSample: () => void;
  loadFile: (f: ReportFile) => void;
  /** Place a chart proposed by the Ask assistant on the current page (adding the measures it needs). Returns the new visual's id. */
  addAnswerVisual: (visual: Visual, measures: Measure[]) => string;
  /** Put an Auto-analyst design into the report (replace everything, or add its pages). */
  applyDesign: (d: Design, currency: string, mode: 'replace' | 'append') => void;
  undo: () => void;
  redo: () => void;
  commit: (fn: (r: Report) => Report) => void;

  // report-level
  renameReport: (name: string) => void;
  setTheme: (t: ThemeId) => void;
  setCurrency: (c: string) => void;

  // pages
  setPage: (id: string) => void;
  addPage: () => void;
  renamePage: (id: string, name: string) => void;
  deletePage: (id: string) => void;
  duplicatePage: (id: string) => void;

  // visuals
  addVisual: (type: VisualType, over?: Partial<Visual>) => string;
  updateVisual: (id: string, fn: (v: Visual) => Visual, opts?: { noHistory?: boolean }) => void;
  removeVisual: (id: string) => void;
  duplicateVisual: (id: string) => void;
  /** Save what was dragged or resized, for the desktop layout or (from a phone / tablet preview) that device's own layout. */
  setLayout: (items: readonly { i: string; x: number; y: number; w: number; h: number }[], device?: Device) => void;
  /** Throw away a hand-made phone / tablet layout of the current page and go back to the automatic one. */
  resetDeviceLayout: (device: Device) => void;
  toggleField: (ref: FieldRef) => void;
  dropField: (visualId: string, well: string, ref: FieldRef) => void;
  setVisualType: (id: string, type: VisualType) => void;
  setCross: (c: CrossFilter | null) => void;

  // filters
  addFilter: (scope: 'report' | 'page', f: Filter) => void;
  updateFilter: (scope: 'report' | 'page', id: string, patch: Partial<Filter>) => void;
  removeFilter: (scope: 'report' | 'page', id: string) => void;

  // model
  saveMeasure: (m: Measure) => void;
  deleteMeasure: (id: string) => void;
  saveColumn: (col: Column, oldName?: string) => string | null;
  deleteColumn: (name: string) => void;
  setColumnType: (name: string, type: ColType) => void;
}

/** From this many rows, tell the person that big data is slower. */
const BIG_ROWS = 100_000;

const nextY = (p: Page) => p.visuals.reduce((m, v) => Math.max(m, v.y + v.h), 0);

function mapPage(r: Report, pageId: string, fn: (p: Page) => Page): Report {
  return { ...r, pages: r.pages.map((p) => (p.id === pageId ? fn(p) : p)) };
}

function renameRefs(r: Report, from: string, to: string): Report {
  const fixDims = (l: { field: string }[]) => l.map((d) => (d.field === from ? { ...d, field: to } : d));
  const fixVisual = (v: Visual): Visual => ({
    ...v,
    dims: Object.fromEntries(Object.entries(v.dims).map(([k, l]) => [k, fixDims(l) as typeof l])),
    vals: Object.fromEntries(
      Object.entries(v.vals).map(([k, l]) => [k, l.map((d) => (d.field === from ? { ...d, field: to } : d))]),
    ),
  });
  const fixFilters = (fs: Filter[]) => fs.map((f) => (f.field === from ? { ...f, field: to } : f));
  const fixExpr = (e: string) => e.split(`[${from}]`).join(`[${to}]`);
  return {
    ...r,
    filters: fixFilters(r.filters),
    measures: r.measures.map((m) => ({ ...m, expr: fixExpr(m.expr) })),
    pages: r.pages.map((p) => ({ ...p, filters: fixFilters(p.filters), visuals: p.visuals.map(fixVisual) })),
  };
}

/** Set once the welcome screen has been seen, so it greets a first visit and then stays out of the way. */
export const WELCOME_KEY = 'bi-studio:welcome:v1';

export const useStore = create<State>((set, get) => {
  const page = () => {
    const s = get();
    return s.report.pages.find((p) => p.id === s.pageId) ?? s.report.pages[0];
  };
  const cols = () => new Map(get().ds.columns.map((c) => [c.name, c]));
  const commit = (fn: (r: Report) => Report) =>
    set((s) => {
      if (s.viewing) return {}; // a shared report is read-only
      const report = fn(s.report);
      if (report === s.report) return {};
      return { report, past: [...s.past.slice(-59), s.report], future: [] };
    });
  const editVisual = (id: string, fn: (v: Visual) => Visual) =>
    commit((r) => mapPage(r, get().pageId, (p) => ({ ...p, visuals: p.visuals.map((v) => (v.id === id ? fn(v) : v)) })));

  return {
    ds: buildSampleDataset(),
    report: buildSampleReport(),
    past: [],
    future: [],
    pageId: '',
    selectedId: null,
    cross: null,
    view: 'report',
    readMode: false,
    previewWidth: null,
    rightTab: 'build',
    dialog: null,
    toast: null,
    ready: false,
    printing: false,
    wizard: false,
    history: false,
    share: false,
    unlock: null,
    welcome: false,
    viewing: null,

    init: async () => {
      const [ds, rep] = [await loadDatasetLocal(), loadReportLocal()];
      if (ds && rep?.pages?.length) get().loadAll(ds, rep);
      else get().loadSample();
      let seen = true;
      try {
        seen = localStorage.getItem(WELCOME_KEY) !== null;
      } catch {
        /* private mode: just show it once per visit */
      }
      set({ ready: true, welcome: !seen });
    },
    notify: (toast) => {
      set({ toast });
      setTimeout(() => get().toast === toast && set({ toast: null }), 3500);
    },
    setUi: (p) => {
      // a shared file is for looking at: no editing mode, no data tab
      if (get().viewing && (p.readMode === false || p.view === 'data')) return;
      set(p);
    },
    openShared: (p) => {
      flushPersistence(); // the person's own work reaches the disk before we show anything else
      const cur = get();
      const stash = cur.viewing ? cur.viewing.stash : { ds: cur.ds, report: cur.report, past: cur.past, future: cur.future, pageId: cur.pageId, view: cur.view, readMode: cur.readMode };
      if (!cur.viewing && hasContent(cur.report)) void saveVersion({ report: cur.report, ds: cur.ds, name: `Before opening “${p.label}”`, kind: 'auto' });
      set({
        ds: p.dataset,
        report: p.report,
        past: [],
        future: [],
        pageId: p.report.pages[0].id,
        selectedId: null,
        cross: null,
        view: 'report',
        readMode: true,
        previewWidth: null,
        dialog: null,
        wizard: false,
        history: false,
        share: false,
        unlock: null,
        viewing: { label: p.label, mode: p.mode, notes: p.notes, truncated: p.truncated ?? [], allowCopy: p.allowCopy, snapshot: p.snapshot, stash },
      });
    },
    exitViewer: () => {
      const v = get().viewing;
      if (!v) return;
      set({ ...v.stash, viewing: null, selectedId: null, cross: null, previewWidth: null });
    },
    makeCopy: () => {
      const v = get().viewing;
      if (!v?.allowCopy) return;
      set((s) => ({ viewing: null, readMode: false, report: { ...s.report, id: uid('r'), name: `${s.report.name} (copy)` } }));
      get().notify('This is now your own copy: you can edit it, and it is saved in this browser. What you had before is in History.');
    },
    loadAll: (ds, report, why) => {
      const cur = get();
      // never lose work to an import / open / restore: keep the report being replaced in version history
      if (cur.ready && why !== false && hasContent(cur.report)) {
        void saveVersion({ report: cur.report, ds: cur.ds, name: why ?? 'Before replacing the report', kind: 'auto' });
      }
      set({ ds, report, past: [], future: [], pageId: report.pages[0].id, selectedId: null, cross: null });
    },
    restoreReport: (report) => {
      commit(() => report);
      set((s) => ({ pageId: report.pages.some((p) => p.id === s.pageId) ? s.pageId : report.pages[0].id, selectedId: null, cross: null }));
    },
    newFromDataset: (ds) => {
      const r = emptyReport();
      r.name = ds.name;
      get().loadAll(ds, r, `Before importing “${ds.name}”`);
      set({ view: 'report', wizard: true });
      if (!ds.rollup && ds.rows.length >= BIG_ROWS) {
        get().notify(`${ds.rows.length.toLocaleString()} rows loaded. Pages may take a few seconds to draw and charts a moment to refresh. To keep it fast, summarise the data first (From SQL: GROUP BY).`);
      }
    },
    loadSample: () => {
      const r = buildSampleReport();
      get().loadAll(buildSampleDataset(), r, 'Before loading the sample data');
    },
    loadFile: (f) => get().loadAll(f.dataset, f.report, `Before opening “${f.report.name}”`),
    applyDesign: (d, currency, mode) => {
      const cur = get().report;
      const replace = mode === 'replace';
      if (replace && hasContent(cur)) void saveVersion({ report: cur, ds: get().ds, name: 'Before applying an auto-dashboard', kind: 'auto' });
      const kept = replace ? [] : cur.measures;
      // reuse a measure the report already has (same id, or same name) instead of duplicating it
      const remap = new Map<string, string>();
      const added: Measure[] = [];
      for (const m of d.measures) {
        const have = kept.find((x) => x.id === m.id) ?? kept.find((x) => x.name === m.name);
        if (have) remap.set(m.id, have.id);
        else added.push(m);
      }
      const fixVisual = (v: Visual): Visual => ({
        ...v,
        id: uid('v'),
        dims: Object.fromEntries(Object.entries(v.dims).map(([k, l]) => [k, l.map((f) => ({ ...f, id: uid('f') }))])),
        vals: Object.fromEntries(
          Object.entries(v.vals).map(([k, l]) => [k, l.map((f) => ({ ...f, id: uid('f'), measure: f.measure ? remap.get(f.measure) ?? f.measure : undefined }))]),
        ),
      });
      const pages: Page[] = d.pages.map((p) => ({ ...p, id: uid('p'), filters: [...p.filters], visuals: p.visuals.map(fixVisual) }));
      commit((r) => ({
        ...r,
        theme: d.theme,
        currency,
        measures: [...kept, ...added],
        // appending: keep the pages that have content, drop blank placeholders
        pages: replace ? pages : [...r.pages.filter((p) => p.visuals.length > 0), ...pages],
      }));
      set({ pageId: pages[0].id, selectedId: null, cross: null, wizard: false });
    },
    undo: () =>
      set((s) => {
        const prev = s.past[s.past.length - 1];
        if (!prev) return {};
        const pageId = prev.pages.some((p) => p.id === s.pageId) ? s.pageId : prev.pages[0].id;
        return { report: prev, past: s.past.slice(0, -1), future: [s.report, ...s.future], pageId, cross: null };
      }),
    redo: () =>
      set((s) => {
        const nxt = s.future[0];
        if (!nxt) return {};
        const pageId = nxt.pages.some((p) => p.id === s.pageId) ? s.pageId : nxt.pages[0].id;
        return { report: nxt, past: [...s.past, s.report], future: s.future.slice(1), pageId, cross: null };
      }),
    commit,

    renameReport: (name) => commit((r) => ({ ...r, name })),
    setTheme: (theme) => commit((r) => ({ ...r, theme })),
    setCurrency: (currency) => commit((r) => ({ ...r, currency })),

    setPage: (pageId) => set({ pageId, selectedId: null, cross: null }),
    addPage: () => {
      const p: Page = { id: uid('p'), name: `Page ${get().report.pages.length + 1}`, visuals: [], filters: [] };
      commit((r) => ({ ...r, pages: [...r.pages, p] }));
      set({ pageId: p.id, selectedId: null, cross: null });
    },
    renamePage: (id, name) => commit((r) => mapPage(r, id, (p) => ({ ...p, name: name.trim() || p.name }))),
    deletePage: (id) => {
      const s = get();
      if (s.report.pages.length < 2) return;
      const idx = s.report.pages.findIndex((p) => p.id === id);
      commit((r) => ({ ...r, pages: r.pages.filter((p) => p.id !== id) }));
      if (s.pageId === id) {
        const rest = get().report.pages;
        set({ pageId: rest[Math.max(0, idx - 1)].id, selectedId: null, cross: null });
      }
    },
    duplicatePage: (id) => {
      const src = get().report.pages.find((p) => p.id === id);
      if (!src) return;
      const copy: Page = {
        ...src,
        id: uid('p'),
        name: `${src.name} (copy)`,
        filters: src.filters.map((f) => ({ ...f, id: uid('flt') })),
        visuals: src.visuals.map((v) => ({ ...v, id: uid('v') })),
      };
      commit((r) => ({ ...r, pages: [...r.pages, copy] }));
      set({ pageId: copy.id, selectedId: null, cross: null });
    },

    addVisual: (type, over = {}) => {
      const p = page();
      const v = newVisual(type, { y: nextY(p), ...over });
      commit((r) => mapPage(r, p.id, (pg) => ({ ...pg, visuals: [...pg.visuals, v] })));
      set({ selectedId: v.id, rightTab: 'build' });
      return v.id;
    },
    addAnswerVisual: (visual, measures) => {
      const p = page();
      const v: Visual = {
        ...visual,
        id: uid('v'),
        x: 0,
        y: nextY(p),
        filters: visual.filters?.map((f) => ({ ...f, id: uid('flt') })),
      };
      commit((r) => {
        const have = new Set(r.measures.map((m) => m.id));
        const add = measures.filter((m) => !have.has(m.id));
        return mapPage({ ...r, measures: add.length ? [...r.measures, ...add] : r.measures }, p.id, (pg) => ({ ...pg, visuals: [...pg.visuals, v] }));
      });
      set({ selectedId: v.id, rightTab: 'build', view: 'report' });
      return v.id;
    },
    updateVisual: (id, fn, opts) => {
      if (opts?.noHistory) {
        set((s) => ({
          report: mapPage(s.report, s.pageId, (p) => ({ ...p, visuals: p.visuals.map((v) => (v.id === id ? fn(v) : v)) })),
        }));
      } else editVisual(id, fn);
    },
    removeVisual: (id) => {
      commit((r) => mapPage(r, get().pageId, (p) => ({ ...p, visuals: p.visuals.filter((v) => v.id !== id) })));
      set((s) => ({ selectedId: s.selectedId === id ? null : s.selectedId, cross: s.cross?.visualId === id ? null : s.cross }));
    },
    duplicateVisual: (id) => {
      const p = page();
      const src = p.visuals.find((v) => v.id === id);
      if (!src) return;
      const copy: Visual = { ...src, id: uid('v'), x: Math.min(src.x + 1, 24 - src.w), y: src.y + 1, title: src.title, alt: undefined };
      commit((r) => mapPage(r, p.id, (pg) => ({ ...pg, visuals: [...pg.visuals, copy] })));
      set({ selectedId: copy.id });
    },
    setLayout: (items, device = 'desktop') => {
      const p = page();
      const placed: Placed[] = items.map((i) => ({ id: i.i, x: i.x, y: i.y, w: i.w, h: i.h }));
      if (sameLayout(p, device, placed)) return;
      commit((r) => mapPage(r, p.id, (pg) => applyLayout(pg, device, placed)));
    },
    resetDeviceLayout: (device) => {
      const p = page();
      commit((r) => mapPage(r, p.id, (pg) => resetLayout(pg, device)));
    },
    toggleField: (ref) => {
      const s = get();
      const p = page();
      const sel = p.visuals.find((v) => v.id === s.selectedId);
      const cmap = cols();
      if (!sel) {
        // no visual selected: start a table (like Power BI) so the click does something visible
        const id = get().addVisual('table');
        const v = get().report.pages.find((pg) => pg.id === p.id)!.visuals.find((x) => x.id === id)!;
        const placed = autoPlace(v, ref, cmap);
        if (placed) get().updateVisual(id, () => placed, { noHistory: true });
        return;
      }
      const used =
        ref.kind === 'col'
          ? Object.values(sel.dims).some((l) => l.some((d) => d.field === ref.name)) ||
            Object.values(sel.vals).some((l) => l.some((d) => d.field === ref.name))
          : Object.values(sel.vals).some((l) => l.some((d) => d.measure === ref.id));
      if (used) return editVisual(sel.id, (v) => removeRef(v, ref));
      const placed = autoPlace(sel, ref, cmap);
      if (!placed) return get().notify("This visual has no free slot for that field. Drop it onto a well instead.");
      editVisual(sel.id, () => placed);
    },
    dropField: (visualId, well, ref) => {
      const v = page().visuals.find((x) => x.id === visualId);
      if (!v) return;
      const placed = dropOnWell(v, well, ref, cols());
      if (!placed) return get().notify(ref.kind === 'measure' ? 'Measures can only go in value wells.' : 'That field cannot go there.');
      editVisual(visualId, () => placed);
    },
    setVisualType: (id, type) => editVisual(id, (v) => changeType(v, type)),
    setCross: (cross) => set({ cross }),

    addFilter: (scope, f) =>
      commit((r) =>
        scope === 'report' ? { ...r, filters: [...r.filters, f] } : mapPage(r, get().pageId, (p) => ({ ...p, filters: [...p.filters, f] })),
      ),
    updateFilter: (scope, id, patch) => {
      const fx = (fs: Filter[]) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f));
      commit((r) =>
        scope === 'report' ? { ...r, filters: fx(r.filters) } : mapPage(r, get().pageId, (p) => ({ ...p, filters: fx(p.filters) })),
      );
    },
    removeFilter: (scope, id) => {
      const fx = (fs: Filter[]) => fs.filter((f) => f.id !== id);
      commit((r) =>
        scope === 'report' ? { ...r, filters: fx(r.filters) } : mapPage(r, get().pageId, (p) => ({ ...p, filters: fx(p.filters) })),
      );
    },

    saveMeasure: (m) =>
      commit((r) => {
        const exists = r.measures.some((x) => x.id === m.id);
        return { ...r, measures: exists ? r.measures.map((x) => (x.id === m.id ? m : x)) : [...r.measures, m] };
      }),
    deleteMeasure: (id) =>
      commit((r) => ({
        ...r,
        pages: r.pages.map((p) => ({ ...p, visuals: p.visuals.map((v) => removeRef(v, { kind: 'measure', id })) })),
        measures: r.measures.filter((m) => m.id !== id),
      })),

    saveColumn: (col, oldName) => {
      const s = get();
      const others = s.ds.columns.filter((c) => c.name !== (oldName ?? col.name));
      if (!col.name.trim()) return 'Give the column a name.';
      if (/[[\]]/.test(col.name)) return 'Column names cannot contain [ or ].';
      if (others.some((c) => c.name === col.name)) return `A column named "${col.name}" already exists.`;
      if (s.report.measures.some((m) => m.name === col.name)) return `A measure is already named "${col.name}".`;
      if (s.ds.rollup) {
        if (col.calc !== undefined) return 'Calculated columns are not available on summarised data, because the individual records are no longer there. Write a measure instead.';
        const old = oldName ? s.ds.columns.find((c) => c.name === oldName) : undefined;
        if (old && (old.hidden || old.rollMeasure)) return 'Totals kept by a summary import cannot be renamed. Rename the measure or the visual title instead.';
      }
      let ds: Dataset = s.ds;
      if (oldName && oldName !== col.name) {
        // plain rename
        ds = {
          ...ds,
          columns: ds.columns.map((c) => (c.name === oldName ? { ...c, name: col.name } : c)),
          rows: ds.rows.map((r) => {
            const { [oldName]: v, ...rest } = r;
            return { ...rest, [col.name]: v ?? null };
          }),
        };
        commit((r) => renameRefs(r, oldName, col.name));
      }
      if (col.calc !== undefined) {
        const base: Dataset = oldName
          ? ds
          : { ...ds, columns: [...ds.columns, { ...col, type: col.type }], rows: ds.rows.map((r) => ({ ...r, [col.name]: null })) };
        const probe = check(col.calc, base, s.report.measures, 'column');
        if (!probe.ok) return probe.error ?? 'Invalid formula';
        const rows = computeColumn(base, s.report.measures, col);
        const t: ColType = inferCalcType(rows.map((r) => r[col.name]));
        const newCol: Column = { name: col.name, type: t, calc: col.calc };
        ds = {
          ...base,
          columns: oldName ? base.columns.map((c) => (c.name === col.name ? newCol : c)) : base.columns.map((c) => (c.name === col.name ? newCol : c)),
          rows,
        };
      }
      set({ ds });
      return null;
    },
    deleteColumn: (name) => {
      const c0 = get().ds.columns.find((c) => c.name === name);
      if (get().ds.rollup && (c0?.hidden || c0?.rollMeasure)) return get().notify('Totals kept by a summary import cannot be deleted. Import the file again with different choices instead.');
      set((s) => ({
        ds: { ...s.ds, columns: s.ds.columns.filter((c) => c.name !== name), rows: s.ds.rows.map(({ [name]: _x, ...r }) => r) },
      }));
      const ref: FieldRef = { kind: 'col', name };
      commit((r) => ({
        ...r,
        filters: r.filters.filter((f) => f.field !== name),
        pages: r.pages.map((p) => ({
          ...p,
          filters: p.filters.filter((f) => f.field !== name),
          visuals: p.visuals.map((v) => removeRef(v, ref)),
        })),
      }));
    },
    setColumnType: (name, type) => {
      const c0 = get().ds.columns.find((c) => c.name === name);
      if (get().ds.rollup && (c0?.hidden || c0?.rollMeasure)) return get().notify('The type of a total kept by a summary import cannot be changed.');
      set((s) => ({
        ds: {
          ...s.ds,
          columns: s.ds.columns.map((c) => (c.name === name ? { ...c, type } : c)),
          rows: s.ds.rows.map((r) => ({ ...r, [name]: coerce(r[name], type) })),
        },
      }));
    },
  };
});

function inferCalcType(vals: unknown[]): ColType {
  const nn = vals.filter((v) => v !== null && v !== undefined);
  if (nn.length && nn.every((v) => typeof v === 'number')) return 'number';
  if (nn.length && nn.every((v) => typeof v === 'boolean')) return 'boolean';
  return 'text';
}

/** Persist report + dataset to the browser (debounced; flushed at once when the tab is hidden or closed). */
let flushNow: () => void = () => undefined;
/** Write the report to the browser right now (used before a shared file takes over the screen). */
export function flushPersistence(): void {
  flushNow();
}

export function startPersistence(): void {
  let t: ReturnType<typeof setTimeout> | undefined;
  let lastDs = useStore.getState().ds;
  const flush = () => {
    clearTimeout(t);
    t = undefined;
    const s = useStore.getState();
    if (!s.ready || s.viewing) return; // someone else's report is never saved over yours
    saveReportLocal(s.report);
    if (s.ds !== lastDs) {
      lastDs = s.ds;
      void saveDatasetLocal(s.ds);
    }
  };
  flushNow = flush;
  useStore.subscribe((s) => {
    if (!s.ready) return;
    clearTimeout(t);
    t = setTimeout(flush, 400);
  });
  // an edit made less than 400 ms before the tab closes must not be lost
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
  void saveDatasetLocal(lastDs);
}
