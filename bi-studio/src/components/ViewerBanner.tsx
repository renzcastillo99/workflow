import { useState } from 'react';
import { Info } from 'lucide-react';
import { useStore } from '../store';

/** What the person is looking at, and what was left out before it reached them. */
export function ViewerBanner() {
  const v = useStore((s) => s.viewing);
  const [open, setOpen] = useState(false);
  if (!v) return null;
  const how =
    v.mode === 'summary' ? 'A summary: the charts as the sender saw them. There is no underlying data in this file.' : v.mode === 'rows' ? 'Interactive, with the rows the sender chose.' : 'Interactive, with the sender’s data.';
  return (
    <div className="shrink-0 border-b border-pbi-line bg-pbi-yellow/25 px-3 py-1.5 text-xs print:hidden" role="note" aria-label="About this shared report">
      <div className="flex items-center gap-2">
        <Info size={13} className="shrink-0" />
        <span>
          Shared with <strong>{v.label}</strong>. {how}
        </span>
        {v.notes.length || v.truncated.length ? (
          <button className="ml-auto underline" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Hide details' : 'What was left out?'}
          </button>
        ) : null}
      </div>
      {open ? (
        <ul className="mt-1 list-inside list-disc text-pbi-mute">
          {v.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
          {v.truncated.map((t) => (
            <li key={t}>“{t}” shows only its first 1,000 rows.</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
