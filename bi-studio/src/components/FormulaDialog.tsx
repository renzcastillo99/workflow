import { useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import type { FormatKind, Measure } from '../types';
import { check } from '../engine/expr';
import { formatValue } from '../engine/format';
import { uid } from '../engine/util';
import { Modal, Field, btn, btnPrimary, inputCls } from './ui';

const FUNCS: [string, string][] = [
  ['SUM(', 'Add up a column'],
  ['AVERAGE(', 'Average of a column'],
  ['COUNT(', 'Count non-blank values'],
  ['DISTINCTCOUNT(', 'Count unique values'],
  ['COUNTROWS()', 'Number of rows'],
  ['MIN(', 'Smallest value'],
  ['MAX(', 'Largest value'],
  ['DIVIDE(', 'Safe division: DIVIDE(a, b, alt)'],
  ['IF(', 'IF(test, then, else)'],
  ['CALCULATE(', 'CALCULATE(expr, [Col] = "x", ALL())'],
  ['ROUND(', 'ROUND(value, digits)'],
  ['COALESCE(', 'First non-blank value'],
  ['YEAR(', 'Year of a date'],
  ['MONTH(', 'Month number of a date'],
  ['UPPER(', 'Upper-case text'],
];

export function FormulaDialog() {
  const dialog = useStore((s) => s.dialog);
  const ds = useStore((s) => s.ds);
  const report = useStore((s) => s.report);
  const { setUi, saveMeasure, saveColumn, notify } = useStore.getState();
  const close = () => setUi({ dialog: null });
  const isColumn = dialog?.kind === 'column';
  const existingM = dialog?.kind === 'measure' && dialog.id ? report.measures.find((m) => m.id === dialog.id) : undefined;
  const existingC = dialog?.kind === 'column' && dialog.name ? ds.columns.find((c) => c.name === dialog.name) : undefined;

  const [name, setName] = useState(existingM?.name ?? existingC?.name ?? '');
  const [expr, setExpr] = useState(existingM?.expr ?? existingC?.calc ?? '');
  const [format, setFormat] = useState<FormatKind>(existingM?.format ?? 'auto');
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);

  const draftId = existingM?.id ?? 'draft';
  const nameErr = useMemo(() => {
    const n = name.trim();
    if (!n) return 'Give it a name.';
    if (/[[\]]/.test(n)) return 'Names cannot contain [ or ].';
    if (!isColumn) {
      if (report.measures.some((m) => m.id !== draftId && m.name === n)) return 'A measure with this name already exists.';
      if (ds.columns.some((c) => c.name === n)) return 'A column has this name already.';
    }
    return null;
  }, [name, report.measures, ds.columns, draftId, isColumn]);

  const result = useMemo(() => {
    if (!expr.trim()) return null;
    const others = report.measures.filter((m) => m.id !== draftId);
    if (isColumn) {
      // preview against a dataset that includes the column being edited (as blanks) so references resolve
      const base = existingC ? ds : { ...ds, columns: [...ds.columns, { name: name.trim() || '_new', type: 'text' as const }] };
      return check(expr, base, others, 'column');
    }
    const draft: Measure = { id: draftId, name: name.trim() || '_draft', expr, format };
    return check(expr, ds, [...others, draft], 'measure');
  }, [expr, name, format, isColumn, ds, report.measures, draftId, existingC]);

  if (!dialog) return null;

  const insert = (text: string) => {
    const el = ta.current;
    const s = el?.selectionStart ?? expr.length;
    const e = el?.selectionEnd ?? expr.length;
    setExpr(expr.slice(0, s) + text + expr.slice(e));
    requestAnimationFrame(() => {
      el?.focus();
      const pos = s + text.length - (text.endsWith(')') && text.length > 1 ? 1 : 0);
      el?.setSelectionRange(pos, pos);
    });
  };

  const save = () => {
    if (nameErr || !result?.ok) return;
    if (isColumn) {
      const err = saveColumn({ name: name.trim(), type: 'text', calc: expr }, existingC?.name);
      if (err) return setSaveErr(err);
      notify(`Column "${name.trim()}" ${existingC ? 'updated' : 'added'}.`);
    } else {
      saveMeasure({ id: existingM?.id ?? uid('m'), name: name.trim(), expr, format });
      notify(`Measure "${name.trim()}" ${existingM ? 'updated' : 'created'}.`);
    }
    close();
  };

  const preview =
    result?.ok && result.value !== undefined
      ? isColumn
        ? `First row → ${result.value === null ? '(blank)' : String(result.value)}`
        : `Total → ${result.value === null ? '(blank)' : typeof result.value === 'number' ? formatValue(result.value, format, report.currency) : String(result.value)}`
      : null;

  return (
    <Modal title={isColumn ? (existingC ? 'Edit calculated column' : 'New calculated column') : existingM ? 'Edit measure' : 'New measure'} onClose={close} width={640}>
      <div className="space-y-3">
        <div className="grid grid-cols-3 gap-3">
          <div className={isColumn ? 'col-span-3' : 'col-span-2'}>
            <Field label="Name">
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder={isColumn ? 'e.g. Profit per order' : 'e.g. Profit'} />
            </Field>
          </div>
          {!isColumn ? (
            <Field label="Format">
              <select value={format} onChange={(e) => setFormat(e.target.value as FormatKind)} className={inputCls}>
                <option value="auto">Automatic</option>
                <option value="number">Number</option>
                <option value="integer">Whole number</option>
                <option value="decimal2">2 decimals</option>
                <option value="currency">Currency ({report.currency})</option>
                <option value="percent">Percent</option>
              </select>
            </Field>
          ) : null}
        </div>
        <Field label={isColumn ? 'Formula (evaluated for every row)' : 'Formula'}>
          <textarea
            ref={ta}
            value={expr}
            onChange={(e) => {
              setExpr(e.target.value);
              setSaveErr(null);
            }}
            rows={4}
            spellCheck={false}
            aria-label="Formula"
            className={`${inputCls} font-mono`}
            placeholder={isColumn ? '[Revenue] - [Cost]' : 'DIVIDE(SUM([Revenue]) - SUM([Cost]), SUM([Revenue]))'}
          />
        </Field>
        <div aria-live="polite" className={`min-h-[18px] text-xs ${result && !result.ok ? 'text-red-700' : 'text-green-700'}`}>
          {nameErr && name ? <span className="text-red-700">{nameErr}</span> : result && !result.ok ? `✗ ${result.error}` : preview ? `✓ ${preview}` : ''}
          {saveErr ? <span className="block text-red-700">{saveErr}</span> : null}
        </div>

        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">Insert</div>
          <div className="flex flex-wrap gap-1">
            {FUNCS.filter(([f]) => !isColumn || !['COUNTROWS()', 'CALCULATE(', 'DIVIDE(SUM('].includes(f)).map(([f, tip]) => (
              <button key={f} title={tip} onClick={() => insert(f.endsWith('(') ? f + ')' : f)} className="rounded bg-pbi-chrome px-1.5 py-0.5 font-mono text-[11px] hover:bg-pbi-line">
                {f.replace(/\($/, '()')}
              </button>
            ))}
          </div>
          <div className="mt-2 flex max-h-20 flex-wrap gap-1 overflow-auto">
            {ds.columns.filter((c) => !c.hidden).map((c) => (
              <button key={c.name} onClick={() => insert(`[${c.name}]`)} className="rounded border border-pbi-line px-1.5 py-0.5 text-[11px] hover:bg-pbi-chrome">
                [{c.name}]
              </button>
            ))}
            {!isColumn
              ? report.measures
                  .filter((m) => m.id !== draftId)
                  .map((m) => (
                    <button key={m.id} onClick={() => insert(`[${m.name}]`)} className="rounded border border-pbi-yellow bg-pbi-yellow/10 px-1.5 py-0.5 text-[11px] hover:bg-pbi-yellow/30">
                      [{m.name}]
                    </button>
                  ))
              : null}
          </div>
          <p className="mt-2 text-[11px] leading-snug text-pbi-mute">
            {isColumn
              ? 'Use [Column] names with + − × ÷, IF, YEAR, UPPER and friends. Result is stored in a new column.'
              : 'Aggregates take any row formula, e.g. SUM([Units] * [Unit Price]). ALL() inside CALCULATE ignores the visual’s grouping but keeps slicers and filters, so DIVIDE(SUM([Revenue]), CALCULATE(SUM([Revenue]), ALL())) is the share of total.'}
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-pbi-line pt-3">
          <button className={btn} onClick={close}>
            Cancel
          </button>
          <button className={btnPrimary} onClick={save} disabled={!!nameErr || !result?.ok}>
            Save
          </button>
        </div>
      </div>
    </Modal>
  );
}
