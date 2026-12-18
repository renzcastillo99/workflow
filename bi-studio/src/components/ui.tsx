import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

export function Modal({ title, onClose, children, width = 560 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="fade-in fixed inset-0 z-50 flex items-center justify-center bg-[#2b2a33]/40 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="pop-in max-h-[90vh] w-full overflow-auto glass-strong rounded-2xl shadow-pop"
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-hi/60 bg-surface/60 px-5 py-3.5 backdrop-blur-xl">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-mute hover:bg-chrome hover:text-ink">
            <X size={16} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export const btn =
  'inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium shadow-[0_1px_0_rgba(60,50,90,.04)] hover:border-accent-ring hover:bg-accent-soft disabled:opacity-40 disabled:hover:border-line disabled:hover:bg-surface';
export const btnPrimary =
  'inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_2px_6px_rgba(91,91,214,.3)] hover:bg-accent-hover disabled:opacity-40 disabled:shadow-none';
export const inputCls = 'w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs outline-none placeholder:text-mute/70 focus:border-accent focus:ring-2 focus:ring-accent-ring';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold tracking-wide text-mute">{label}</span>
      {children}
    </label>
  );
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="border-b border-line px-3 py-3">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-mute">{title}</h3>
        {action}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between text-xs">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-accent" />
    </label>
  );
}
