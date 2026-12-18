import { dateKeyLabel } from '../dates';
import type { Model } from './model';

/** Question chips tailored to this dataset — every one of them is something the assistant can answer. */
export function starterQuestions(model: Model): string[] {
  const m = model.primary.name;
  const out: string[] = [`What is ${m}?`];
  const d0 = model.dims[0]?.name;
  const d1 = model.dims.find((c) => c.name !== d0)?.name;
  if (d0) out.push(`${m} by ${d0}`);
  if (d1 ?? d0) out.push(`Top 5 ${d1 ?? d0} by ${m}`);
  const dt = model.date;
  if (dt) {
    out.push(`${m} trend by month`);
    const ys = dt.years;
    if (ys.length >= 2) out.push(`Compare ${ys[ys.length - 1]} vs ${ys[ys.length - 2]}`);
    else out.push('How did it change last month?');
    out.push(`Why did ${m} change in ${dateKeyLabel(dt.latestMonth, 'month')}?`);
    out.push('Anything unusual?');
  }
  const other = model.measures.find((x) => x.id !== model.primary.id && x.id !== model.count.id && !/share/i.test(x.name));
  if (other) out.push(`${other.name} by ${d0 ?? 'month'}`);
  return [...new Set(out)].slice(0, 8);
}
