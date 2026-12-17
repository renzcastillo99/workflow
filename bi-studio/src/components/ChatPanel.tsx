import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CornerDownRight, MessageCircleQuestion, Plus, SendHorizontal, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { useStore } from '../store';
import { useAsk, type ChatMessage } from '../askStore';
import { ask, type Answer, type Block } from '../engine/ask/answer';
import { buildModel } from '../engine/ask/model';
import { starterQuestions } from '../engine/ask/suggest';
import { THEMES } from '../engine/themes';
import { uid } from '../engine/util';
import { VisualFrame } from './VisualFrame';
import type { Report } from '../types';

const noop = () => undefined;

/** `**bold**` only — everything else is shown as plain text, so no markup from the data can ever be injected. */
function Rich({ text }: { text: string }): ReactNode {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <strong key={i} className="font-semibold text-pbi-ink">
            {p}
          </strong>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

function BlockView({ b }: { b: Block }) {
  switch (b.type) {
    case 'text':
      return (
        <p className="text-[13px] leading-snug text-pbi-ink/90">
          <Rich text={b.text} />
        </p>
      );
    case 'bullets':
      return (
        <ul className="space-y-1 text-[12.5px] leading-snug text-pbi-ink/90">
          {b.items.map((x, i) => (
            <li key={i} className="flex gap-1.5">
              <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-pbi-mute" />
              <span>
                <Rich text={x} />
              </span>
            </li>
          ))}
        </ul>
      );
    case 'stat':
      return (
        <div className="rounded border border-pbi-line bg-white px-3 py-2">
          <div className="text-[11px] uppercase tracking-wide text-pbi-mute">{b.label}</div>
          <div className="text-2xl font-semibold leading-tight text-pbi-ink">{b.value}</div>
          {b.sub ? (
            <div className={`text-[11px] ${b.tone === 'up' ? 'text-emerald-700' : b.tone === 'down' ? 'text-red-700' : 'text-pbi-mute'}`}>
              {b.tone === 'up' ? '▲ ' : b.tone === 'down' ? '▼ ' : ''}
              {b.sub}
            </div>
          ) : null}
        </div>
      );
    case 'table':
      return (
        <div>
          <div className="overflow-x-auto rounded border border-pbi-line bg-white">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="bg-pbi-chrome text-left text-[11px] text-pbi-mute">
                  {b.columns.map((c, i) => (
                    <th key={i} className={`whitespace-nowrap px-2 py-1 font-medium ${i ? 'text-right' : ''}`}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri} className="border-t border-pbi-line">
                    {r.map((c, ci) => (
                      <td key={ci} className={`whitespace-nowrap px-2 py-1 ${ci ? 'text-right tabular-nums' : 'max-w-[150px] truncate'}`}>
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {b.note ? <div className="mt-0.5 text-[10.5px] text-pbi-mute">{b.note}</div> : null}
        </div>
      );
  }
}

function BotMessage({ m, onSend, onAdd, report, model }: { m: ChatMessage; onSend: (q: string) => void; onAdd: (m: ChatMessage) => void; report: Report; model: ReturnType<typeof buildModel> }) {
  const a = m.answer!;
  const ds = useStore((s) => s.ds);
  const colors = THEMES[report.theme].colors;
  const previewReport = useMemo<Report>(() => ({ ...model.report, theme: report.theme, currency: report.currency, pages: [], filters: [] }), [model.report, report.theme, report.currency]);
  const dateNote = a.ctx.inherited.length ? `Carried over from your last question: ${a.ctx.inherited.join(' · ')}` : '';
  return (
    <div className="max-w-full space-y-2" data-testid="ask-answer" data-intent={a.intent}>
      {a.how ? (
        <div className="text-[11px] text-pbi-mute" data-testid="ask-how">
          <span className="font-semibold uppercase tracking-wide">How I read this · </span>
          {a.how}
        </div>
      ) : null}
      {a.warnings.map((w, i) => (
        <div key={i} className="flex gap-1.5 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-[12px] text-amber-900">
          <TriangleAlert size={13} className="mt-0.5 shrink-0" />
          <span>{w}</span>
        </div>
      ))}
      {a.blocks.map((b, i) => (
        <BlockView key={i} b={b} />
      ))}
      {a.visual ? (
        <div className="overflow-hidden rounded border border-pbi-line bg-white" data-testid="ask-chart">
          <div className="h-[210px]" data-ask-preview>
            <VisualFrame visual={{ ...a.visual.visual, showTitle: true }} ds={ds} report={previewReport} env={model.env} ambient={[]} cross={null} onCross={noop} colors={colors} editing={false} selected={false} />
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-pbi-line bg-pbi-chrome/60 px-2 py-1.5">
            <span className="truncate text-[11px] text-pbi-mute">
              {a.visual.visual.filters?.length ? 'Shows the same period and filters as this answer.' : 'Shows the same data as this answer.'}
            </span>
            <button
              onClick={() => onAdd(m)}
              disabled={m.added}
              className="shrink-0 rounded bg-pbi-ink px-2.5 py-1 text-[11px] font-medium text-white hover:bg-black disabled:bg-emerald-700"
            >
              {m.added ? '✓ Added to page' : 'Add to dashboard'}
            </button>
          </div>
        </div>
      ) : null}
      {a.notes.length ? (
        <ul className="space-y-0.5 text-[11px] text-pbi-mute">
          {a.notes.map((n, i) => (
            <li key={i}>• {n}</li>
          ))}
        </ul>
      ) : null}
      {dateNote ? <div className="text-[11px] text-pbi-mute">{dateNote}</div> : null}
      {a.followups.length ? (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {a.followups.map((f) => (
            <Chip key={f} onClick={() => onSend(f)}>
              {f}
            </Chip>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Chip({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="inline-flex items-center gap-1 rounded-full border border-pbi-line bg-white px-2.5 py-1 text-left text-[11.5px] text-pbi-ink hover:border-pbi-accent hover:text-pbi-accent">
      <CornerDownRight size={11} className="shrink-0 text-pbi-mute" />
      {children}
    </button>
  );
}

export function ChatPanel() {
  const open = useAsk((s) => s.open);
  const messages = useAsk((s) => s.messages);
  const forDs = useAsk((s) => s.forDs);
  const { setOpen, push, reset, markAdded } = useAsk.getState();
  const ds = useStore((s) => s.ds);
  const report = useStore((s) => s.report);
  const [draft, setDraft] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  // new data → new conversation (old answers would describe a dataset that is gone)
  useEffect(() => {
    if (open && forDs !== ds) reset(ds);
  }, [open, ds, forDs, reset]);

  const model = useMemo(() => (open ? buildModel(ds, report, report.currency) : null), [open, ds, report.measures, report.currency]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages.length]);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  if (!open || !model) return null;

  const send = (q: string) => {
    const text = q.trim();
    if (!text) return;
    const prev = [...useAsk.getState().messages].reverse().find((m) => m.answer)?.answer?.ctx;
    const answer = ask(text, model, prev);
    push({ id: uid('m'), role: 'user', text }, { id: uid('m'), role: 'bot', answer });
    setDraft('');
  };
  const add = (m: ChatMessage) => {
    const a = m.answer as Answer;
    if (!a.visual) return;
    useStore.getState().addAnswerVisual(a.visual.visual, a.visual.measures);
    markAdded(m.id);
    useStore.getState().notify('Added to the current page. You can move, resize and format it like any other chart.');
  };

  return (
    <aside role="dialog" aria-label="Ask your data" className="fixed bottom-0 right-0 top-0 z-50 flex w-[420px] max-w-[96vw] flex-col border-l border-pbi-line bg-[#FAFAFA] shadow-2xl print:hidden" data-testid="ask-panel">
      <div className="flex items-center gap-2 border-b border-pbi-line bg-white px-3 py-2.5">
        <span className="flex h-7 w-7 items-center justify-center rounded bg-pbi-yellow">
          <MessageCircleQuestion size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold leading-tight">Ask your data</div>
          <div className="flex items-center gap-1 text-[11px] text-pbi-mute">
            <ShieldCheck size={11} /> Free · runs on this device · nothing is sent anywhere
          </div>
        </div>
        <button onClick={() => reset(ds)} title="Start a new conversation" aria-label="New chat" className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-pbi-mute hover:bg-pbi-chrome hover:text-pbi-ink">
          <Plus size={13} /> New
        </button>
        <button onClick={() => setOpen(false)} aria-label="Close" className="rounded p-1 text-pbi-mute hover:bg-pbi-chrome hover:text-pbi-ink">
          <X size={16} />
        </button>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3" aria-live="polite">
        {messages.length === 0 ? (
          <div className="space-y-3">
            <div className="rounded border border-pbi-line bg-white p-3 text-[12.5px] leading-snug text-pbi-ink/90">
              <p className="font-medium text-pbi-ink">Ask a question about {ds.name} in plain English.</p>
              <p className="mt-1">
                I work out the numbers from your data, show how I read your question, and can put the chart on your dashboard. I am not an AI model — I understand common analyst questions, and I say so when I do not.
              </p>
            </div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-pbi-mute">Try one of these</div>
            <div className="flex flex-wrap gap-1.5">
              {starterQuestions(model).map((q) => (
                <Chip key={q} onClick={() => send(q)}>
                  {q}
                </Chip>
              ))}
            </div>
          </div>
        ) : null}
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[85%] rounded-lg rounded-br-sm bg-pbi-ink px-3 py-1.5 text-[13px] text-white" data-testid="ask-user">
                {m.text}
              </div>
            </div>
          ) : (
            <BotMessage key={m.id} m={m} onSend={send} onAdd={add} report={report} model={model} />
          ),
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
        className="flex items-center gap-2 border-t border-pbi-line bg-white p-2.5"
      >
        <input
          ref={input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="Your question"
          placeholder="e.g. top 5 customers by revenue in 2024"
          maxLength={300}
          className="min-w-0 flex-1 rounded border border-pbi-line px-3 py-2 text-[13px] focus:border-pbi-accent focus:outline-none"
        />
        <button type="submit" disabled={!draft.trim()} aria-label="Send" className="flex h-9 w-9 items-center justify-center rounded bg-pbi-accent text-white disabled:opacity-40">
          <SendHorizontal size={16} />
        </button>
      </form>
    </aside>
  );
}
