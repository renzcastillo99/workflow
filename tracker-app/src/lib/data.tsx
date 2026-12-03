import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import { computeAll, matchesPerson, peopleIn, summarize, todayISO, type DocC } from './logic'
import type { Doc, ImportLog, Project, ProjectLinks, Status } from './types'

interface Filter {
  project: string // project id or 'All'
  person: string // name or 'All'
}
interface DataCtx {
  loading: boolean
  error: string | null
  reload: () => Promise<void>
  projects: Project[]
  statuses: Status[]
  dueSoon: number
  links: Map<string, ProjectLinks>
  lastImport: ImportLog | null
  all: DocC[] // every document this user may see
  docs: DocC[] // after the Project / Person filter
  summary: ReturnType<typeof summarize>
  people: string[]
  filter: Filter
  setFilter: (f: Partial<Filter>) => void
  projectName: (id: string) => string
  today: string
}

const Ctx = createContext<DataCtx | null>(null)
export const useData = () => {
  const c = useContext(Ctx)
  if (!c) throw new Error('useData outside DataProvider')
  return c
}

async function fetchAllDocs(): Promise<Doc[]> {
  const out: Doc[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('documents').select('*').order('sort_order').range(from, from + 999)
    if (error) throw error
    out.push(...((data ?? []) as Doc[]))
    if (!data || data.length < 1000) break
  }
  return out
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [statuses, setStatuses] = useState<Status[]>([])
  const [dueSoon, setDueSoon] = useState(7)
  const [links, setLinks] = useState<Map<string, ProjectLinks>>(new Map())
  const [lastImport, setLastImport] = useState<ImportLog | null>(null)
  const [rawDocs, setRawDocs] = useState<Doc[]>([])
  const [filter, setFilterState] = useState<Filter>({ project: 'All', person: 'All' })

  const reload = useCallback(async () => {
    setError(null)
    try {
      const [p, s, st, l, imp, d] = await Promise.all([
        supabase.from('projects').select('*').order('name'),
        supabase.from('statuses').select('*').order('sort_order'),
        supabase.from('settings').select('due_soon_days').maybeSingle(),
        supabase.from('project_links').select('*'),
        supabase.from('import_log').select('*').order('imported_at', { ascending: false }).limit(1),
        fetchAllDocs(),
      ])
      for (const r of [p, s, st, l, imp]) if (r.error) throw r.error
      setProjects((p.data ?? []) as Project[])
      setStatuses((s.data ?? []) as Status[])
      setDueSoon(st.data?.due_soon_days ?? 7)
      setLinks(new Map(((l.data ?? []) as ProjectLinks[]).map((x) => [x.project_id, x])))
      setLastImport(((imp.data ?? [])[0] as ImportLog | undefined) ?? null)
      setRawDocs(d)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const today = todayISO()
  const all = useMemo(() => computeAll(rawDocs, statuses, dueSoon, today), [rawDocs, statuses, dueSoon, today])
  const docs = useMemo(
    () => all.filter((d) => (filter.project === 'All' || d.project_id === filter.project) && matchesPerson(d, filter.person)),
    [all, filter],
  )
  const summary = useMemo(() => summarize(docs, statuses, today), [docs, statuses, today])
  const people = useMemo(() => peopleIn(all), [all])
  const nameById = useMemo(() => new Map(projects.map((p) => [p.id, p.name] as const)), [projects])
  const setFilter = useCallback((f: Partial<Filter>) => setFilterState((o) => ({ ...o, ...f })), [])

  return (
    <Ctx.Provider
      value={{
        loading, error, reload, projects, statuses, dueSoon, links, lastImport, all, docs, summary, people,
        filter, setFilter, projectName: (id) => nameById.get(id) ?? '', today,
      }}
    >
      {children}
    </Ctx.Provider>
  )
}
