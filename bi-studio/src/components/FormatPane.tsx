import { Copy, Trash2 } from 'lucide-react';
import { useStore } from '../store';
import type { ThemeId, Visual } from '../types';
import { THEMES, SWATCHES } from '../engine/themes';
import { slicerMode } from '../engine/context';
import { Field, Section, Toggle, btn, inputCls } from './ui';

export function FormatPane() {
  const pageId = useStore((s) => s.pageId);
  const selectedId = useStore((s) => s.selectedId);
  const visual = useStore((s) => s.report.pages.find((p) => p.id === pageId)?.visuals.find((v) => v.id === selectedId));
  return visual ? <VisualFormat visual={visual} /> : <ReportFormat />;
}

function ReportFormat() {
  const report = useStore((s) => s.report);
  const pageId = useStore((s) => s.pageId);
  const { setTheme, setCurrency, renamePage } = useStore.getState();
  const page = report.pages.find((p) => p.id === pageId) ?? report.pages[0];
  return (
    <div>
      <Section title="Page">
        <Field label="Page name">
          <input key={page.id} defaultValue={page.name} onBlur={(e) => renamePage(page.id, e.target.value)} className={inputCls} />
        </Field>
      </Section>
      <Section title="Report theme">
        <div className="space-y-1.5">
          {(Object.keys(THEMES) as ThemeId[]).map((id) => (
            <button
              key={id}
              onClick={() => setTheme(id)}
              aria-pressed={report.theme === id}
              className={`flex w-full items-center gap-2 rounded border px-2 py-1.5 text-left text-xs ${report.theme === id ? 'border-pbi-ink bg-pbi-yellow/20' : 'border-pbi-line hover:bg-pbi-chrome'}`}
            >
              <span className="w-14 font-medium">{THEMES[id].name}</span>
              <span className="flex">
                {THEMES[id].colors.slice(0, 7).map((c) => (
                  <span key={c} className="h-4 w-4" style={{ background: c }} />
                ))}
              </span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Currency symbol">
        <input value={report.currency} maxLength={4} onChange={(e) => setCurrency(e.target.value)} className={`${inputCls} w-24`} aria-label="Currency symbol" />
        <p className="text-[11px] text-pbi-mute">Used by every value formatted as currency.</p>
      </Section>
      <p className="px-3 py-3 text-xs text-pbi-mute">Select a visual to format it.</p>
    </div>
  );
}

function VisualFormat({ visual }: { visual: Visual }) {
  const { updateVisual, duplicateVisual, removeVisual } = useStore.getState();
  const ds = useStore((s) => s.ds);
  const set = (fn: (v: Visual) => Visual) => updateVisual(visual.id, fn);
  const opt = <K extends keyof Visual['options']>(k: K, val: Visual['options'][K]) => set((v) => ({ ...v, options: { ...v.options, [k]: val } }));
  const t = visual.type;
  const cartesian = ['column', 'bar', 'line', 'area'].includes(t);
  const multi = (visual.vals.values?.length ?? 0) > 1 || !!visual.dims.legend?.length;
  const sorted = ['column', 'bar', 'line', 'area', 'pie', 'donut', 'treemap'].includes(t);
  const labelled = ['column', 'bar', 'line', 'pie', 'donut', 'scatter'].includes(t);
  const colorable = ['column', 'bar', 'line', 'area', 'scatter', 'card', 'text'].includes(t);
  const slicerCol = ds.columns.find((c) => c.name === visual.dims.axis?.[0]?.field);

  return (
    <div>
      <Section title="General">
        <Field label="Title">
          <input
            value={visual.title}
            onChange={(e) => updateVisual(visual.id, (v) => ({ ...v, title: e.target.value }), { noHistory: true })}
            onBlur={() => set((v) => v)}
            placeholder="Automatic"
            className={inputCls}
          />
        </Field>
        <Toggle label="Show title" checked={visual.showTitle} onChange={(c) => set((v) => ({ ...v, showTitle: c }))} />
      </Section>

      {t === 'text' ? (
        <Section title="Text">
          <textarea
            aria-label="Text content"
            value={visual.options.text ?? ''}
            onChange={(e) => updateVisual(visual.id, (v) => ({ ...v, options: { ...v.options, text: e.target.value } }), { noHistory: true })}
            rows={4}
            className={inputCls}
          />
          <Field label="Font size">
            <input type="number" min={8} max={96} value={visual.options.fontSize ?? 16} onChange={(e) => opt('fontSize', Number(e.target.value) || 16)} className={`${inputCls} w-24`} />
          </Field>
          <Toggle label="Bold" checked={!!visual.options.bold} onChange={(c) => opt('bold', c)} />
        </Section>
      ) : null}

      {sorted ? (
        <Section title="Sort & limit">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Sort by">
              <select value={visual.options.sortBy ?? ''} onChange={(e) => opt('sortBy', (e.target.value || undefined) as 'axis' | 'value' | undefined)} className={inputCls}>
                <option value="">Automatic</option>
                <option value="axis">Category</option>
                <option value="value">Value</option>
              </select>
            </Field>
            <Field label="Order">
              <select value={visual.options.sortDir ?? ''} onChange={(e) => opt('sortDir', (e.target.value || undefined) as 'asc' | 'desc' | undefined)} className={inputCls}>
                <option value="">Automatic</option>
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </select>
            </Field>
          </div>
          <Field label="Show only top N categories">
            <input
              type="number"
              min={1}
              placeholder="All"
              value={visual.options.topN ?? ''}
              onChange={(e) => opt('topN', e.target.value ? Math.max(1, Number(e.target.value)) : undefined)}
              className={`${inputCls} w-24`}
            />
          </Field>
        </Section>
      ) : null}

      {t === 'card' ? (
        <Section title="Options">
          <Toggle label="Abbreviate millions (₱36M)" checked={!!visual.options.compact} onChange={(c) => opt('compact', c)} />
        </Section>
      ) : null}

      {cartesian || labelled || t === 'table' ? (
        <Section title="Options">
          {(cartesian && t !== 'line') && multi ? <Toggle label="Stacked" checked={!!visual.options.stacked} onChange={(c) => opt('stacked', c)} /> : null}
          {labelled ? <Toggle label={t === 'pie' || t === 'donut' ? 'Show percentages' : 'Data labels'} checked={!!visual.options.labels} onChange={(c) => opt('labels', c)} /> : null}
          {t === 'table' ? <Toggle label="Totals row" checked={visual.options.totals !== false} onChange={(c) => opt('totals', c)} /> : null}
        </Section>
      ) : null}

      {t === 'slicer' && slicerCol && slicerMode(visual, slicerCol) === 'list' ? (
        <Section title="Slicer style">
          <div className="grid grid-cols-2 gap-1.5">
            <button className={`${btn} justify-center ${!visual.options.tiles ? 'border-pbi-ink' : ''}`} onClick={() => opt('tiles', false)}>
              List
            </button>
            <button className={`${btn} justify-center ${visual.options.tiles ? 'border-pbi-ink' : ''}`} onClick={() => opt('tiles', true)}>
              Tiles
            </button>
          </div>
        </Section>
      ) : null}

      {colorable ? (
        <Section title={t === 'card' || t === 'text' ? 'Text color' : 'Color'}>
          <div className="flex flex-wrap gap-1.5">
            <button
              title="Theme default"
              aria-label="Theme default colour"
              onClick={() => opt('color', undefined)}
              className={`h-6 rounded border px-2 text-[11px] ${!visual.options.color ? 'border-pbi-ink' : 'border-pbi-line'}`}
            >
              Auto
            </button>
            {SWATCHES.map((c) => (
              <button
                key={c}
                aria-label={`Colour ${c}`}
                onClick={() => opt('color', c)}
                className={`h-6 w-6 rounded border-2 ${visual.options.color === c ? 'border-pbi-ink' : 'border-white ring-1 ring-pbi-line'}`}
                style={{ background: c }}
              />
            ))}
          </div>
          {multi && cartesian ? <p className="text-[11px] text-pbi-mute">With several series, colours come from the report theme.</p> : null}
        </Section>
      ) : null}

      <Section title="Visual">
        <div className="flex gap-2">
          <button onClick={() => duplicateVisual(visual.id)} className={btn}>
            <Copy size={13} /> Duplicate
          </button>
          <button onClick={() => removeVisual(visual.id)} className={`${btn} text-red-700`}>
            <Trash2 size={13} /> Delete
          </button>
        </div>
      </Section>
    </div>
  );
}
