import { useEffect, type ReactNode } from 'react'
import type { Flag } from '../lib/types'

export const FLAG_STYLE: Record<Flag, string> = {
  OVERDUE: 'bg-red-600 text-white',
  'Due soon': 'bg-amber-400 text-slate-900',
  'On track': 'bg-emerald-100 text-emerald-800',
  Closed: 'bg-slate-200 text-slate-600',
  Actioned: 'bg-sky-100 text-sky-800',
  'Update status': 'bg-orange-100 text-orange-800',
  'No due date': 'bg-orange-100 text-orange-800',
  'No status': 'bg-orange-100 text-orange-800',
}

export function FlagBadge({ flag }: { flag: Flag }) {
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${FLAG_STYLE[flag]}`}>{flag}</span>
}

export function Kpi({ label, value, caption, tone }: { label: string; value: number; caption: string; tone: 'navy' | 'mid' | 'red' | 'amber' | 'green' }) {
  const head = { navy: 'bg-navy-dark', mid: 'bg-navy-mid', red: 'bg-red-600', amber: 'bg-amber-500', green: 'bg-emerald-600' }[tone]
  const body = tone === 'navy' ? 'bg-navy text-white' : 'bg-white'
  const num = { navy: 'text-white', mid: 'text-navy-mid', red: 'text-red-600', amber: 'text-amber-500', green: 'text-emerald-600' }[tone]
  return (
    <div className={`overflow-hidden rounded-lg border border-slate-200 shadow-sm print:shadow-none ${body}`}>
      <div className={`${head} px-3 py-1 text-center text-[11px] font-bold tracking-wide text-white`}>{label}</div>
      <div className={`px-3 pt-2 text-center text-4xl font-bold ${num}`}>{value}</div>
      <div className={`px-3 pb-2 text-center text-[11px] ${tone === 'navy' ? 'text-slate-300' : 'text-slate-500'}`}>{caption}</div>
    </div>
  )
}

export function Card({ title, children, className = '' }: { title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-slate-200 bg-white p-4 shadow-sm print:break-inside-avoid print:shadow-none ${className}`}>
      {title && <h2 className="mb-2 text-sm font-bold text-navy">{title}</h2>}
      {children}
    </section>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 print:hidden" onMouseDown={onClose}>
      <div className={`mt-8 w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} rounded-lg bg-white shadow-xl`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b px-5 py-3">
          <h3 className="font-bold text-navy">{title}</h3>
          <button onClick={onClose} className="text-2xl leading-none text-slate-400 hover:text-slate-700" aria-label="Close">×</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  )
}

export const inputCls = 'w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm focus:border-navy-mid focus:outline-none focus:ring-1 focus:ring-navy-mid'
export const btnCls = 'rounded bg-navy px-3 py-1.5 text-sm font-semibold text-white hover:bg-navy-mid disabled:opacity-50'
export const btn2Cls = 'rounded border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50'

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="mb-3 block text-sm">
      <span className="mb-1 block font-semibold text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-xs text-slate-500">{hint}</span>}
    </label>
  )
}

export function Notice({ kind, children }: { kind: 'error' | 'ok' | 'info'; children: ReactNode }) {
  const cls = { error: 'border-red-300 bg-red-50 text-red-800', ok: 'border-emerald-300 bg-emerald-50 text-emerald-800', info: 'border-sky-300 bg-sky-50 text-sky-800' }[kind]
  return <div className={`mb-3 rounded border px-3 py-2 text-sm ${cls}`}>{children}</div>
}
