import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { useStore } from './store';
import { TopBar, LeftRail, useFileActions } from './components/TopBar';
import { Canvas } from './components/Canvas';
import { PageTabs } from './components/PageTabs';
import { FieldsPane } from './components/FieldsPane';
import { RightPane } from './components/VizPane';
import { DataView } from './components/DataView';
import { FormulaDialog } from './components/FormulaDialog';
import { AutoDashboard } from './components/AutoDashboard';
import { ChatPanel } from './components/ChatPanel';
import { HistoryDialog } from './components/HistoryDialog';
import { SqlDialog } from './components/SqlDialog';
import { Welcome } from './components/Welcome';
import { SummaryImportDialog } from './components/SummaryImportDialog';
import { useSummary } from './summaryStore';
import { ShareDialog } from './components/ShareDialog';
import { UnlockDialog } from './components/UnlockDialog';
import { ViewerBanner } from './components/ViewerBanner';
import { useSql } from './sqlStore';

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'range', 'file', 'submit']);
/** True when keystrokes belong to a text control (so Delete / Ctrl+Z must not act on the report). */
function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLInputElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT') return !NON_TEXT_INPUTS.has(el.type);
  return el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

export function App() {
  const ready = useStore((s) => s.ready);
  const view = useStore((s) => s.view);
  const readMode = useStore((s) => s.readMode);
  const toast = useStore((s) => s.toast);
  const dialog = useStore((s) => s.dialog);
  const wizard = useStore((s) => s.wizard);
  const history = useStore((s) => s.history);
  const share = useStore((s) => s.share);
  const unlock = useStore((s) => s.unlock);
  const viewing = useStore((s) => s.viewing);
  const welcome = useStore((s) => s.welcome);
  const sqlOpen = useSql((s) => s.session !== null);
  const summaryOpen = useSummary((s) => s.file !== null);
  const fileActions = useFileActions();
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !isTyping(e.target) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? s.redo() : s.undo();
      } else if (mod && !isTyping(e.target) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !isTyping(e.target) && s.view === 'report' && !s.readMode && s.selectedId && !s.dialog) {
        e.preventDefault();
        s.removeVisual(s.selectedId);
      } else if (e.key === 'Escape' && !isTyping(e.target)) {
        s.setUi({ selectedId: null });
        s.setCross(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    // Lay the page out at paper width (and shrink to one sheet) whenever the browser prints: button or Ctrl+P.
    const before = () => {
      flushSync(() => useStore.setState({ printing: true }));
      const el = document.getElementById('print-page');
      if (!el) return;
      el.style.removeProperty('zoom');
      const maxH = 690;
      if (el.scrollHeight > maxH) el.style.zoom = String(maxH / el.scrollHeight);
    };
    const after = () => {
      document.getElementById('print-page')?.style.removeProperty('zoom');
      useStore.setState({ printing: false });
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  if (!ready) return <div className="flex h-full items-center justify-center text-sm text-mute">Loading…</div>;

  return (
    <div
      className="flex h-full flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => {
        setDragging(false);
        const f = e.dataTransfer.files?.[0];
        if (f) {
          e.preventDefault();
          void fileActions.handle(f);
        }
      }}
    >
      <TopBar fileActions={fileActions} />
      {viewing ? <ViewerBanner /> : null}
      <div className="flex min-h-0 flex-1 gap-3 p-3 max-sm:gap-0 max-sm:p-1.5">
        <div className={readMode ? 'contents max-sm:hidden' : 'contents'}>
          <LeftRail />
        </div>
        {view === 'report' ? (
          <>
            <main className="flex min-w-0 flex-1 flex-col">
              <Canvas />
              <PageTabs />
            </main>
            {!readMode ? <RightPane /> : null}
            {!readMode ? <FieldsPane /> : null}
          </>
        ) : (
          <DataView />
        )}
      </div>
      {dialog ? <FormulaDialog key={JSON.stringify(dialog)} /> : null}
      {wizard ? <AutoDashboard /> : null}
      {history ? <HistoryDialog /> : null}
      {share ? <ShareDialog /> : null}
      {unlock !== null ? <UnlockDialog text={unlock} /> : null}
      {sqlOpen ? <SqlDialog confirmReplace={fileActions.confirmReplace} /> : null}
      {welcome && !viewing ? <Welcome fileActions={fileActions} /> : null}
      {summaryOpen ? <SummaryImportDialog confirmReplace={fileActions.confirmReplace} /> : null}
      {viewing ? null : <ChatPanel />}
      {toast ? (
        <div role="status" className="fixed bottom-12 left-1/2 z-[60] max-w-lg -translate-x-1/2 rounded bg-ink px-4 py-2.5 text-xs text-paper shadow-lg">
          {toast}
        </div>
      ) : null}
      {dragging ? (
        <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center border-4 border-dashed border-accent bg-surface/80 text-lg font-semibold text-accent-fg">
          Drop a CSV, Excel, SQL or report file to open it
        </div>
      ) : null}
    </div>
  );
}
