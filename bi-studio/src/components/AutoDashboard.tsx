import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Check, LayoutDashboard, Lightbulb, Sigma, WandSparkles } from 'lucide-react';
import { useStore } from '../store';
import { analyze, type AutoConfig, type Design } from '../engine/autodash';
import { ambientFilters } from '../engine/context';
import { makeEnv } from '../engine/expr';
import { THEMES } from '../engine/themes';
import type { Dataset, Report } from '../types';
import { VisualFrame } from './VisualFrame';
import { Modal, btn, btnPrimary, inputCls } from './ui';

/** Logical width the thumbnail is laid out at before being scaled down. */
const PREVIEW_W = 1000;
const ROW_H = 28;
const GAP = 8;
const noop = () => undefined;

/** A real, non-interactive render of a design's first page, scaled to fit its card. */
const DesignPreview = memo(function DesignPreview({ design, ds, base, currency }: { design: Design; ds: Dataset; base: Report; currency: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.34);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => el.clientWidth > 0 && setScale(el.clientWidth / PREVIEW_W);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const page = design.pages[0];
  const report = useMemo<Report>(
    () => ({ ...base, theme: design.theme, currency, measures: design.measures, pages: [page], filters: [] }),
    [base, design, page, currency],
  );
  const env = useMemo(() => makeEnv(ds, design.measures), [ds, design.measures]);
  const ambient = useMemo(() => ambientFilters(report, page, env.cols, null), [report, page, env.cols]);
  const colors = THEMES[design.theme].colors;

  const colW = (PREVIEW_W - GAP) / 24;
  const height = page.visuals.reduce((m, v) => Math.max(m, v.y + v.h), 0) * (ROW_H + GAP) + GAP;

  return (
    <div ref={box} className="relative w-full overflow-hidden bg-[#FAFAFA]" style={{ height: height * scale }} aria-hidden="true">
      <div className="pointer-events-none absolute left-0 top-0 origin-top-left" style={{ width: PREVIEW_W, height, transform: `scale(${scale})` }}>
        {page.visuals.map((v) => (
          <div
            key={v.id}
            className="absolute"
            style={{ left: GAP / 2 + v.x * colW, top: GAP / 2 + v.y * (ROW_H + GAP), width: v.w * colW - GAP, height: v.h * (ROW_H + GAP) - GAP }}
          >
            <VisualFrame visual={v} ds={ds} report={report} env={env} ambient={ambient} cross={null} onCross={noop} colors={colors} editing={false} selected={false} />
          </div>
        ))}
      </div>
    </div>
  );
});

const PREVIEW_ROWS = 20_000;
/** Thumbnails of a big file are drawn from an evenly spaced sample, so three whole dashboards do not have to be computed before the dialog appears. */
function previewData(ds: Dataset): Dataset {
  if (ds.rows.length <= PREVIEW_ROWS * 2) return ds;
  const step = ds.rows.length / PREVIEW_ROWS;
  const rows = Array.from({ length: PREVIEW_ROWS }, (_, i) => ds.rows[Math.floor(i * step)]);
  return { ...ds, rows };
}

export function AutoDashboard() {
  const ds = useStore((s) => s.ds);
  const report = useStore((s) => s.report);
  const { setUi, applyDesign, notify } = useStore.getState();
  const hasContent = report.pages.some((p) => p.visuals.length > 0);

  const [cfg, setCfg] = useState<AutoConfig>({ currency: report.currency });
  const [mode, setMode] = useState<'replace' | 'append'>(hasContent ? 'append' : 'replace');
  const deferred = useDeferredValue(cfg);
  const a = useMemo(() => analyze(ds, deferred), [ds, deferred]);
  const stale = deferred !== cfg;
  const previewDs = useMemo(() => previewData(ds), [ds]);
  const sampled = previewDs !== ds;

  const close = () => setUi({ wizard: false });
  const p = a.profile;
  const measureCols = p.cols.filter((c) => c.role === 'measure');
  const dateCols = p.cols.filter((c) => c.type === 'date');
  // Controls show the user's choice at once; only the (heavier) analysis behind them is deferred.
  const dimNames = p.dims; // best breakdown first, so an override never reshuffles the analyst's ranking
  const chosenDims = new Set(cfg.dims ?? a.dims);
  const primaryValue = cfg.primary ?? a.primary ?? '';
  const dateValue = cfg.date === undefined ? a.date ?? '' : cfg.date ?? '';

  const toggleDim = (name: string) => {
    const next = new Set(chosenDims);
    next.has(name) ? next.delete(name) : next.add(name);
    setCfg({ ...cfg, dims: dimNames.filter((n) => next.has(n)) });
  };

  const use = (d: Design) => {
    applyDesign(d, cfg.currency, hasContent ? mode : 'replace');
    const visuals = d.pages.reduce((n, pg) => n + pg.visuals.length, 0);
    notify(`Applied the ${d.name} design: ${visuals} visuals and ${d.measures.length} measures. Ctrl+Z undoes it.`);
  };

  return (
    <Modal title="Auto-dashboard" onClose={close} width={1280}>
      <div className="mb-3 flex items-start gap-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-pbi-yellow">
          <WandSparkles size={17} />
        </span>
        <div>
          <div className="text-sm font-semibold">I read your data and drafted three dashboards.</div>
          <div className="text-xs text-pbi-mute">
            A rule-based analyst, not a chatbot: it works out what each column means, writes the measures and picks the charts. It runs in your browser, so your data never leaves this
            computer. Pick the design you like. Everything stays editable.
          </div>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-[1.25fr_1fr]">
        <section className="rounded border border-pbi-line p-3" aria-label="What I found">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-pbi-mute">What I found</h3>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
            <label className="block">
              <span className="mb-0.5 block text-pbi-mute">Main number to track</span>
              <select
                aria-label="Main number to track"
                className={inputCls}
                value={primaryValue}
                disabled={!measureCols.length}
                onChange={(e) => setCfg({ ...cfg, primary: e.target.value || undefined })}
              >
                {!measureCols.length ? <option value="">Row count (no numeric column)</option> : null}
                {measureCols.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-0.5 block text-pbi-mute">Date for trends</span>
              <select
                aria-label="Date for trends"
                className={inputCls}
                value={dateValue}
                onChange={(e) => setCfg({ ...cfg, date: e.target.value === '' ? null : e.target.value })}
              >
                <option value="">None (no trend charts)</option>
                {dateCols.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-0.5 block text-pbi-mute">Currency symbol</span>
              <input aria-label="Currency symbol" className={inputCls} maxLength={4} value={cfg.currency} onChange={(e) => setCfg({ ...cfg, currency: e.target.value })} />
            </label>
            <div>
              <span className="mb-0.5 block text-pbi-mute">Data</span>
              <div className="py-1.5">
                {p.rows.toLocaleString()} rows, {ds.columns.length} columns{a.date ? `, ${p.months || p.days} ${p.months ? 'months' : 'days'} of history` : ''}
              </div>
            </div>
          </div>
          {dimNames.length ? (
            <fieldset className="mt-2 text-xs">
              <legend className="mb-1 text-pbi-mute">Break it down by</legend>
              <div className="flex flex-wrap gap-1.5">
                {dimNames.slice(0, 10).map((n) => (
                  <label key={n} className={`flex cursor-pointer items-center gap-1 rounded border px-2 py-1 ${chosenDims.has(n) ? 'border-pbi-accent bg-blue-50' : 'border-pbi-line'}`}>
                    <input type="checkbox" className="accent-pbi-accent" checked={chosenDims.has(n)} onChange={() => toggleDim(n)} />
                    {n}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {p.notes.length ? (
            <ul className="mt-2 space-y-0.5 rounded bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
              {p.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="rounded border border-pbi-line p-3" aria-label="Key findings">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-pbi-mute">
            <Lightbulb size={13} /> Key findings
          </h3>
          <ul className="space-y-1.5 text-xs">
            {a.insights.map((t) => (
              <li key={t} className="flex gap-1.5">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-pbi-accent" />
                {t}
              </li>
            ))}
          </ul>
          <details className="mt-2 text-xs">
            <summary className="flex cursor-pointer items-center gap-1.5 text-pbi-mute">
              <Sigma size={13} /> {a.measures.length} DAX measures written for you
            </summary>
            <ul className="mt-1 max-h-32 space-y-0.5 overflow-auto font-mono text-[11px]">
              {a.measures.map((m) => (
                <li key={m.id}>
                  <b>{m.name}</b> = {m.expr}
                </li>
              ))}
            </ul>
          </details>
        </section>
      </div>

      {hasContent ? (
        <div className="mt-3 flex items-center gap-4 rounded bg-pbi-chrome px-3 py-2 text-xs" role="radiogroup" aria-label="Where to put the design">
          <span className="font-semibold">This report already has visuals:</span>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="radio" name="mode" checked={mode === 'append'} onChange={() => setMode('append')} /> Add the design as new pages
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="radio" name="mode" checked={mode === 'replace'} onChange={() => setMode('replace')} /> Replace the whole report
          </label>
        </div>
      ) : null}

      {sampled ? (
        <p className="mt-3 text-xs text-pbi-mute" role="note">
          Your data has {ds.rows.length.toLocaleString()} rows. These previews use an evenly spaced sample of {previewDs.rows.length.toLocaleString()} so they appear quickly, so totals in the thumbnails
          are smaller than your real ones. The design you pick is built on every row.
        </p>
      ) : null}
      <div className={`mt-3 grid gap-3 lg:grid-cols-3 ${stale ? 'opacity-60' : ''}`}>
        {a.designs.map((d, i) => (
          <article key={d.id} className="flex flex-col overflow-hidden rounded border border-pbi-line bg-white shadow-sm" aria-label={`${d.name} design`}>
            <div className="border-b border-pbi-line">
              <DesignPreview design={d} ds={previewDs} base={report} currency={deferred.currency} />
            </div>
            <div className="flex flex-1 flex-col gap-1 p-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold">{d.name}</h3>
                {i === 0 ? <span className="rounded bg-pbi-yellow px-1.5 py-0.5 text-[10px] font-semibold">Recommended</span> : null}
                <span className="ml-auto flex items-center gap-1 text-[11px] text-pbi-mute">
                  <LayoutDashboard size={12} /> {d.pages.length} {d.pages.length === 1 ? 'page' : 'pages'}
                </span>
              </div>
              <p className="flex-1 text-xs text-pbi-mute">{d.tagline}</p>
              {d.pages.length > 1 ? <p className="text-[11px] text-pbi-mute">{d.pages.map((pg) => pg.name).join(' · ')}</p> : null}
              <button className={`${btnPrimary} mt-1 justify-center`} onClick={() => use(d)}>
                <Check size={14} /> Use this design
              </button>
            </div>
          </article>
        ))}
      </div>

      <div className="mt-3 flex justify-end gap-2">
        <button className={btn} onClick={close}>
          {hasContent ? 'Cancel' : 'Skip, start blank'}
        </button>
      </div>
    </Modal>
  );
}
