import { useRef, useState } from 'react';
import { BarChart3, Copy, Database, Eye, FolderOpen, FileUp, History, Layers, LogOut, MessageCircleQuestion, Pencil, Printer, Redo2, Save, Share2, Sparkles, Table, Undo2, WandSparkles } from 'lucide-react';
import { useStore } from '../store';
import { useAsk } from '../askStore';
import { BIG_FILE_BYTES, BIG_FILE_EXT, TooManyRowsError, importFile } from '../engine/importers';
import { useSummary } from '../summaryStore';
import { SQL_EXT, openSqlFile } from '../engine/sql';
import { useSql } from '../sqlStore';
import { downloadText, parseReportFile, type ReportFile } from '../engine/storage';
import { ShareError, ShareLockedError, decodeShare, isLockedShare, isShareText } from '../engine/share';
import { VISUAL_NAMES } from '../engine/wells';
import { VISUAL_ICONS } from './icons';
import { Logo } from './Logo';
import { AppearanceToggle } from './AppearanceToggle';
import type { VisualType } from '../types';

const INSERT: VisualType[] = ['column', 'bar', 'line', 'area', 'pie', 'donut', 'treemap', 'scatter', 'card', 'table', 'slicer', 'text'];

export function useFileActions() {
  const { newFromDataset, loadFile, notify, loadSample } = useStore.getState();
  const [busy, setBusy] = useState(false);

  const confirmReplace = () => {
    const s = useStore.getState();
    const hasWork = s.report.pages.some((p) => p.visuals.length > 0);
    return !hasWork || confirm('This starts a new report and replaces the current one. Use Save first if you want to keep it.\n\nContinue?');
  };
  const importData = async (file: File) => {
    setBusy(true);
    try {
      if (SQL_EXT.test(file.name)) {
        useSql.getState().open(await openSqlFile(file)); // the dialog takes it from here
        return;
      }
      if (BIG_FILE_EXT.test(file.name) && file.size > BIG_FILE_BYTES) {
        useSummary.getState().open(file, `This file is ${(file.size / 1024 / 1024).toLocaleString('en-US', { maximumFractionDigits: 0 })} MB, too big to hold record by record in the browser, so it will be summarised while it is read.`);
        return;
      }
      const ds = await importFile(file); // validate first, so we never ask to replace the report for a bad file
      if (!confirmReplace()) return;
      newFromDataset(ds);
    } catch (e) {
      if (e instanceof TooManyRowsError && BIG_FILE_EXT.test(file.name)) {
        useSummary.getState().open(file, `${e.message} It can still be used: it will be summarised while it is read.`);
        return;
      }
      notify(e instanceof Error ? e.message : 'Could not read that file.');
    } finally {
      setBusy(false);
    }
  };
  const openText = async (text: string, password?: string) => {
    try {
      useStore.getState().openShared(await decodeShare(text, password));
      return true;
    } catch (e) {
      if (e instanceof ShareLockedError && password) throw e; // the password box shows this one
      notify(e instanceof ShareError ? e.message : 'Could not open that file.');
      return false;
    }
  };
  const openReport = async (file: File) => {
    try {
      const text = await file.text();
      if (isShareText(text)) {
        if (isLockedShare(text)) useStore.getState().setUi({ unlock: text });
        else await openText(text);
        return;
      }
      if (useStore.getState().viewing) return notify('Leave the shared report first (Exit in the top bar), then open this file.');
      const f: ReportFile = parseReportFile(text);
      if (!confirmReplace()) return;
      loadFile(f);
      notify(`Opened "${f.report.name}".`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not open that file.');
    }
  };
  const handle = (file: File) => {
    if (/\.bi(studio|share)\.json$/i.test(file.name)) return openReport(file);
    if (useStore.getState().viewing) return notify('Leave the shared report first (Exit in the top bar), then import data.');
    return importData(file);
  };
  const save = () => {
    const { report, ds } = useStore.getState();
    const file: ReportFile = { app: 'bi-studio', version: 1, report, dataset: ds };
    downloadText(`${report.name.replace(/[^\w-]+/g, '_') || 'report'}.bistudio.json`, JSON.stringify(file));
    notify('Report saved to your downloads folder (data included).');
  };
  const sample = () => confirmReplace() && loadSample();
  return { busy, importData, openReport, handle, save, sample, confirmReplace, openText };
}

export function TopBar({ fileActions }: { fileActions: ReturnType<typeof useFileActions> }) {
  const name = useStore((s) => s.report.name);
  const view = useStore((s) => s.view);
  const readMode = useStore((s) => s.readMode);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const { renameReport, undo, redo, setUi, addVisual } = useStore.getState();
  const importRef = useRef<HTMLInputElement>(null);
  const openRef = useRef<HTMLInputElement>(null);
  const bigRef = useRef<HTMLInputElement>(null);
  const { busy, openReport, save, sample, handle } = fileActions;
  const viewing = useStore((s) => s.viewing);

  const tb = 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium hover:bg-surface/70 hover:shadow-card disabled:opacity-35 disabled:shadow-none disabled:hover:bg-transparent';

  if (viewing) {
    // a shared report: look, filter, print. Nothing else.
    return (
      <header className="glass relative z-20 shrink-0 border-b print:hidden">
        <div className="flex items-center gap-2 px-3 py-1.5">
          <Logo size={28} />
          <span className="text-sm font-semibold">{name}</span>
          <span className="rounded bg-chrome px-2 py-0.5 text-[11px] text-mute">View only</span>
          <div className="flex-1" />
          <button className={tb} onClick={() => window.print()} title="Print or save the current page as PDF">
            <Printer size={14} /> Print
          </button>
          {viewing.allowCopy ? (
            <button className={tb} onClick={() => useStore.getState().makeCopy()} title="Turn this into your own report that you can edit">
              <Copy size={14} /> Make my own copy
            </button>
          ) : null}
          <AppearanceToggle className={`${tb} border border-line`} />
          <button className={`${tb} border border-line`} onClick={() => useStore.getState().exitViewer()} title="Close this shared report and go back to your own">
            <LogOut size={14} /> Exit
          </button>
        </div>
      </header>
    );
  }

  return (
    <header className="glass relative z-20 shrink-0 border-b print:hidden">
      <div className="flex items-center gap-1 overflow-x-auto px-3 py-1.5">
        <button onClick={() => setUi({ welcome: true })} title="Home: start something new" aria-label="Home" className="mr-2 flex items-center gap-2 rounded-xl py-0.5 pl-0.5 pr-2 hover:bg-surface/70">
          <Logo size={28} />
          <span className="text-sm font-semibold tracking-[-0.01em]">BI Studio</span>
        </button>
        <input
          aria-label="Report name"
          value={name}
          onChange={(e) => renameReport(e.target.value)}
          className="w-52 rounded-lg border border-transparent bg-surface/0 px-2 py-1 text-xs font-medium hover:border-hi/80 hover:bg-surface/60 focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent-ring"
        />
        <div className="mx-1.5 h-5 w-px bg-line" />
        <button className={`${tb} !bg-accent !text-white !shadow-[0_2px_8px_rgba(91,91,214,.35)] hover:!bg-accent-hover disabled:!opacity-60`} disabled={busy} onClick={() => importRef.current?.click()} title="Import CSV, Excel (.xlsx), JSON, or a SQL database (.db / .sqlite / .sql dump)">
          <FileUp size={14} /> {busy ? 'Reading…' : 'Import data'}
        </button>
        <button className={tb} disabled={busy} onClick={() => bigRef.current?.click()} title="A CSV with millions of rows? It is read once and summarised, so it stays fast. Free, nothing is uploaded.">
          <Layers size={14} /> Big file
        </button>
        <button className={tb} onClick={sample} title="Load the built-in Philippine retail sample">
          <Sparkles size={14} /> Sample data
        </button>
        <div className="mx-1.5 h-5 w-px bg-line" />
        <button className={`${tb} bg-accent-soft text-accent-fg hover:!bg-accent-ring/60`} disabled={view !== 'report'} onClick={() => setUi({ wizard: true })} title="Let the analyst design a dashboard and write the measures for this data">
          <WandSparkles size={14} /> Auto-dashboard
        </button>
        <button className={`${tb} bg-accent-soft text-accent-fg hover:!bg-accent-ring/60`} onClick={() => useAsk.getState().setOpen(!useAsk.getState().open)} title="Ask questions about your data in plain English — free, works offline">
          <MessageCircleQuestion size={14} /> Ask
        </button>
        <div className="mx-1.5 h-5 w-px bg-line" />
        <button className={tb} onClick={() => openRef.current?.click()} title="Open a saved .bistudio.json report, or a .bishare.json file someone sent you">
          <FolderOpen size={14} /> Open
        </button>
        <button className={tb} onClick={save} title="Download report and data as a file">
          <Save size={14} /> Save
        </button>
        <button className={tb} onClick={() => setUi({ history: true })} title="Save a named version, or go back to an earlier one">
          <History size={14} /> History
        </button>
        <button className={tb} onClick={() => setUi({ share: true })} title="Make a file for someone else: chosen pages, chosen rows or just the results, optionally password-locked">
          <Share2 size={14} /> Share
        </button>
        <button className={tb} disabled={view !== 'report'} onClick={() => window.print()} title="Print or save the current page as PDF">
          <Printer size={14} /> Print
        </button>
        <div className="mx-1 h-5 w-px bg-line" />
        <button className={tb} disabled={!canUndo} onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo">
          <Undo2 size={14} />
        </button>
        <button className={tb} disabled={!canRedo} onClick={redo} title="Redo (Ctrl+Y)" aria-label="Redo">
          <Redo2 size={14} />
        </button>
        <div className="flex-1" />
        <AppearanceToggle className={`${tb} border border-hi/80 bg-surface/50`} />
        {view === 'report' ? (
          <button
            className={`${tb} border ${readMode ? 'border-accent-ring bg-accent-soft text-accent-fg' : 'border-hi/80 bg-surface/50'}`}
            aria-pressed={readMode}
            aria-label={readMode ? 'Back to editing' : 'Reading view'}
            title={readMode ? 'Back to editing' : 'Reading view'}
            onClick={() => setUi({ readMode: !readMode, selectedId: null })}
          >
            {readMode ? <Pencil size={14} /> : <Eye size={14} />} <span className="hidden 2xl:inline">{readMode ? 'Back to editing' : 'Reading view'}</span>
          </button>
        ) : null}
        <input ref={importRef} type="file" hidden accept=".csv,.tsv,.txt,.xlsx,.json,.db,.sqlite,.sqlite3,.db3,.sql" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void handle(f); }} />

        <input ref={openRef} type="file" hidden accept=".json" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void openReport(f); }} />
       <input ref={bigRef} type="file" hidden accept=".csv,.tsv,.txt" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { if (useStore.getState().viewing) return useStore.getState().notify('Leave the shared report first (Exit in the top bar), then import data.'); useSummary.getState().open(f); } }} />
      </div>
      {view === 'report' && !readMode ? (
        <div className="flex items-center gap-0.5 border-t border-hi/50 bg-surface/30 px-3 py-1">
          <span className="mr-2 text-[11px] font-semibold uppercase tracking-wide text-mute">Insert</span>
          {INSERT.map((t) => {
            const Icon = VISUAL_ICONS[t];
            return (
              <button key={t} title={`Add ${VISUAL_NAMES[t].toLowerCase()}`} aria-label={`Add ${VISUAL_NAMES[t]}`} onClick={() => addVisual(t)} className="flex h-8 w-8 items-center justify-center rounded hover:bg-surface hover:shadow-sm">
                <Icon size={17} />
              </button>
            );
          })}
        </div>
      ) : null}
    </header>
  );
}

export function LeftRail() {
  const view = useStore((s) => s.view);
  const setUi = useStore((s) => s.setUi);
  const viewing = useStore((s) => s.viewing);
  const item = (id: 'report' | 'data', label: string, icon: React.ReactNode) => (
    <button
      onClick={() => setUi({ view: id })}
      aria-label={`${label} view`}
      aria-pressed={view === id}
      className={`relative mx-auto flex w-11 flex-col items-center gap-0.5 rounded-xl py-2 text-[10px] ${view === id ? 'bg-surface/80 font-semibold text-ink shadow-card' : 'text-mute hover:bg-surface/60'}`}
    >
      {view === id ? <span className="absolute -left-1.5 inset-y-2.5 w-[3px] rounded-r bg-accent" /> : null}
      {icon}
      {label}
    </button>
  );
  return (
    <nav className="glass flex w-14 shrink-0 flex-col gap-1 rounded-2xl border py-2 shadow-card print:hidden">
      {item('report', 'Report', <BarChart3 size={19} />)}
      {viewing ? null : item('data', 'Data', <Table size={19} />)}
      <div className="mt-auto p-2 text-center text-mute" title="Everything runs in your browser. Nothing is uploaded.">
        <Database size={14} className="mx-auto" />
      </div>
    </nav>
  );
}
