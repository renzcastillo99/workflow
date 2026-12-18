import { useEffect } from 'react';
import { FolderOpen, FileUp, Heart, Layers, ShieldCheck, Sparkles, WandSparkles, ArrowRight, MessageCircleQuestion } from 'lucide-react';
import { WELCOME_KEY, useStore } from '../store';
import { useSummary } from '../summaryStore';
import { Logo } from './Logo';
import type { useFileActions } from './TopBar';

type Actions = ReturnType<typeof useFileActions>;

/** Ask the browser for a file without keeping an <input> on the page. */
function pick(accept: string, then: (f: File) => void) {
  const i = document.createElement('input');
  i.type = 'file';
  i.accept = accept;
  i.onchange = () => {
    const f = i.files?.[0];
    if (f) then(f);
  };
  i.click();
}

export function Welcome({ fileActions }: { fileActions: Actions }) {
  const hasWork = useStore((s) => s.report.pages.some((p) => p.visuals.length > 0));
  const name = useStore((s) => s.report.name);

  const close = () => {
    try {
      localStorage.setItem(WELCOME_KEY, new Date().toISOString());
    } catch {
      /* private mode */
    }
    useStore.getState().setUi({ welcome: false });
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const importData = () =>
    pick('.csv,.tsv,.txt,.xlsx,.json,.db,.sqlite,.sqlite3,.db3,.sql', (f) => {
      close();
      void fileActions.handle(f);
    });
  const bigFile = () =>
    pick('.csv,.tsv,.txt', (f) => {
      close();
      useSummary.getState().open(f);
    });
  const openSaved = () =>
    pick('.json', (f) => {
      close();
      void fileActions.openReport(f);
    });
  const sample = () => {
    // the sample is already on screen on a first visit; only start it over when someone has real work to lose
    close();
    if (!hasWork) return;
    if (fileActions.confirmReplace()) useStore.getState().loadSample();
  };

  const Card = ({ icon, title, text, onClick, primary }: { icon: React.ReactNode; title: string; text: string; onClick: () => void; primary?: boolean }) => (
    <button
      onClick={onClick}
      className={`group flex items-start gap-3 rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 hover:shadow-lift ${primary ? 'border-accent-ring bg-accent-soft/70' : 'border-hi bg-surface/70 shadow-card hover:bg-surface'}`}
    >
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${primary ? 'bg-accent text-white shadow-[0_4px_10px_rgba(91,91,214,.35)]' : 'bg-surface text-accent-fg shadow-card'}`}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-[14px] font-semibold text-ink">
          {title}
          <ArrowRight size={14} className="-translate-x-1 text-accent-fg opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100" />
        </span>
        <span className="mt-0.5 block text-xs leading-snug text-mute">{text}</span>
      </span>
    </button>
  );

  const Pill = ({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) => (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface/70 px-3 py-1 text-[11.5px] text-ink/80 shadow-card">
      <span className="text-accent-fg">{icon}</span>
      {children}
    </span>
  );

  return (
    <div className="fade-in fixed inset-0 z-[55] flex items-center justify-center overflow-auto bg-surface/25 p-4 backdrop-blur-md" role="presentation" onMouseDown={close}>
      <div role="dialog" aria-label="Welcome to BI Studio" onMouseDown={(e) => e.stopPropagation()} className="pop-in glass-strong my-auto w-full max-w-[860px] rounded-[28px] p-8 shadow-pop sm:p-10">
        <div className="flex items-center gap-3">
          <Logo size={44} />
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent-fg">BI Studio</div>
            <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-ink">Welcome. Let’s turn your data into something you can see.</h1>
          </div>
        </div>
        <p className="mt-3 max-w-[620px] text-[14px] leading-relaxed text-mute">
          Drop in a spreadsheet and BI Studio drafts a dashboard for you: it reads your columns, writes the measures and picks the charts. Then change anything you like, or just ask it a question in plain English.
        </p>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <Card primary icon={<FileUp size={20} />} title="Import your data" text="A CSV, Excel, JSON or SQL file. The analyst builds your first dashboard in seconds." onClick={importData} />
          <Card icon={<Sparkles size={20} />} title="Explore with sample data" text="A pretend Philippine retail shop, to click around in with nothing to lose." onClick={sample} />
          <Card icon={<Layers size={20} />} title="A really big file?" text="Millions of rows? It is read once and summarised, so it stays fast." onClick={bigFile} />
          <Card icon={<FolderOpen size={20} />} title="Open a saved report" text="Pick up a report you saved, or open a file someone shared with you." onClick={openSaved} />
        </div>

        {hasWork ? (
          <button onClick={close} className="mt-4 inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-[13px] font-medium text-accent-fg hover:underline">
            Continue with “{name}” <ArrowRight size={14} />
          </button>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Pill icon={<ShieldCheck size={13} />}>Private: data stays in this browser</Pill>
          <Pill icon={<Heart size={13} />}>Free: no account or API keys</Pill>
          <Pill icon={<WandSparkles size={13} />}>Works offline</Pill>
          <Pill icon={<MessageCircleQuestion size={13} />}>Plain-English questions</Pill>
        </div>
        <div className="mt-5 text-[11.5px] text-mute">Tip: you can also drop a file anywhere on this window. Click the logo any time to come back here.</div>
      </div>
    </div>
  );
}
