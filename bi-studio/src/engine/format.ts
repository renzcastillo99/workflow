import type { AggFn, Cell, DimField, FormatKind, Report, ValueField } from '../types';

const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const dec2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compactFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Format a value. `compact` shortens big numbers (1.2M) for axes, labels and cards. */
export function formatValue(v: Cell | undefined, fmt: FormatKind, currency: string, compact = false): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'string') return v;
  if (!Number.isFinite(v)) return '';
  const abs = Math.abs(v);
  const big = compact && abs >= 10_000;
  switch (fmt) {
    case 'percent':
      return `${(v * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
    case 'currency': {
      const body = big ? compactFmt.format(abs) : abs >= 1000 ? whole.format(abs) : grouped.format(abs);
      return `${v < 0 ? '-' : ''}${currency}${body}`;
    }
    case 'integer':
      return big ? compactFmt.format(v) : whole.format(v);
    case 'decimal2':
      return big ? compactFmt.format(v) : dec2.format(v);
    default:
      return big ? compactFmt.format(v) : grouped.format(v);
  }
}

export const AGG_LABEL: Record<AggFn, string> = {
  sum: 'Sum',
  avg: 'Average',
  count: 'Count',
  distinct: 'Count (distinct)',
  min: 'Minimum',
  max: 'Maximum',
  median: 'Median',
};

export function valueLabel(v: ValueField, report: Report): string {
  if (v.measure) return report.measures.find((m) => m.id === v.measure)?.name ?? '(deleted measure)';
  return `${AGG_LABEL[v.fn ?? 'sum']} of ${v.field}`;
}

export function valueFormat(v: ValueField, report: Report): FormatKind {
  if (v.format && v.format !== 'auto') return v.format;
  if (v.measure) return report.measures.find((m) => m.id === v.measure)?.format ?? 'auto';
  return 'auto';
}

export function dimLabel(d: DimField): string {
  return d.grain ? `${d.field} (${d.grain})` : d.field;
}
