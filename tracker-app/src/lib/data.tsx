import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from './api'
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
  counts: { project_id: string; label: string; count: number }[]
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

export function DataProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [statuses, setStatuses] = useState<Status[]>([])
  const [dueSoon, setDueSoon] = useState(7)
  const [links, setLinks] = useState<Map<string, ProjectLinks>>(new Map())
  const [lastImport, setLastImport] = useState<ImportLog | null>(null)
  const [counts, setCounts] = useState<{ project_id: string; label: string; count: number }[]>([])
  const [rawDocs, setRawDocs] = useState<Doc[]>([])
  const [filter, setFilterState] = useState<Filter>({ project: 'All', person: 'All' })

  const reload = useCallback(async () => {
    setError(null)
    try {
      const r = await api<{ projects: Project[]; statuses: Status[]; due_soon_days: number; links: ProjectLinks[]; last_import: ImportLog | null; documents: Doc[]; counts?: { project_id: string; label: string; count: number }[] }>('load')
      setProjects(r.projects)
      setStatuses(r.statuses)
      setDueSoon(r.due_soon_days ?? 7)
      setLinks(new Map(r.links.map((x) => [x.project_id, x])))
      setLastImport(r.last_import)
      setRawDocs(r.documents)
      setCounts(r.counts ?? [])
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
        loading, error, reload, projects, statuses, dueSoon, links, lastImport, counts, all, docs, summary, people,
        filter, setFilter, projectName: (id) => nameById.get(id) ?? '', today,
      }}
    >
      {children}
    </Ctx.Provider>
  )
}
