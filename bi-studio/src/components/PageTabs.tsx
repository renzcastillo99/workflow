import { useState } from 'react';
import { Copy, Plus, X } from 'lucide-react';
import { useStore } from '../store';

export function PageTabs() {
  const pages = useStore((s) => s.report.pages);
  const pageId = useStore((s) => s.pageId);
  const readMode = useStore((s) => s.readMode);
  const { setPage, addPage, renamePage, deletePage, duplicatePage } = useStore.getState();
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <div role="tablist" aria-label="Pages" className="flex shrink-0 items-center gap-0.5 glass mx-1 mb-1 mt-2 overflow-x-auto rounded-2xl border px-2 py-1 shadow-card print:hidden">
      {pages.map((p) => {
        const on = p.id === pageId;
        return (
          <div
            key={p.id}
            role="tab"
            aria-selected={on}
            className={`group flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs ${on ? 'border-hi/80 bg-surface/80 font-semibold shadow-card' : 'border-transparent text-mute hover:bg-surface/60'}`}
            onClick={() => setPage(p.id)}
            onDoubleClick={() => !readMode && setEditing(p.id)}
          >
            {editing === p.id ? (
              <input
                autoFocus
                defaultValue={p.name}
                aria-label="Page name"
                onBlur={(e) => {
                  renamePage(p.id, e.target.value);
                  setEditing(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') setEditing(null);
                }}
                className="w-28 rounded border border-accent px-1 text-xs outline-none"
              />
            ) : (
              <span className="max-w-[160px] truncate">{p.name}</span>
            )}
            {on && !readMode && editing !== p.id ? (
              <span className="flex items-center gap-0.5 text-mute">
                <button title="Duplicate page" aria-label="Duplicate page" onClick={(e) => { e.stopPropagation(); duplicatePage(p.id); }} className="rounded p-0.5 hover:bg-chrome hover:text-ink">
                  <Copy size={11} />
                </button>
                {pages.length > 1 ? (
                  <button
                    title="Delete page"
                    aria-label="Delete page"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (p.visuals.length === 0 || confirm(`Delete page "${p.name}" and its ${p.visuals.length} visuals?`)) deletePage(p.id);
                    }}
                    className="rounded p-0.5 hover:bg-chrome hover:text-ink"
                  >
                    <X size={12} />
                  </button>
                ) : null}
              </span>
            ) : null}
          </div>
        );
      })}
      {!readMode ? (
        <button onClick={addPage} aria-label="Add page" title="Add page" className="ml-1 rounded p-1.5 text-mute hover:bg-surface hover:text-ink">
          <Plus size={14} />
        </button>
      ) : null}
    </div>
  );
}
