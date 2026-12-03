import type { ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useData } from '../lib/data'
import { fmtDateTime } from '../lib/format'

export default function Layout({ children }: { children: ReactNode }) {
  const { profile, signOut } = useAuth()
  const { lastImport, loading, error, reload } = useData()
  const link = ({ isActive }: { isActive: boolean }) =>
    `rounded px-3 py-1.5 text-sm font-semibold ${isActive ? 'bg-white text-navy' : 'text-white/90 hover:bg-white/10'}`
  return (
    <div className="min-h-screen">
      <header className="bg-navy print:hidden">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-2 px-4 py-2">
          <div className="mr-4 text-lg font-bold text-white">Document Tracker</div>
          <nav className="flex flex-wrap gap-1">
            <NavLink to="/" end className={link}>Dashboard</NavLink>
            <NavLink to="/documents" className={link}>Documents</NavLink>
            <NavLink to="/report" className={link}>Report</NavLink>
            {(profile?.role === 'admin' || !profile?.is_external) && <NavLink to="/folder-check" className={link}>Folder check</NavLink>}
            {profile?.role === 'admin' && <NavLink to="/admin" className={link}>Admin</NavLink>}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-xs text-white/80">
            <span title="When an admin last uploaded the Excel file">
              Data as of {lastImport ? fmtDateTime(lastImport.imported_at) : '— (no upload yet)'}
            </span>
            <button onClick={() => void reload()} className="rounded border border-white/40 px-2 py-1 hover:bg-white/10">↻ Refresh</button>
            <span>{profile?.full_name || profile?.email}</span>
            <button onClick={() => void signOut()} className="rounded border border-white/40 px-2 py-1 hover:bg-white/10">Sign out</button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1500px] p-4 print:max-w-none print:p-0">
        {error && <div className="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">Could not load data: {error}</div>}
        {loading ? <div className="p-10 text-center text-slate-500">Loading data…</div> : children}
      </main>
    </div>
  )
}
