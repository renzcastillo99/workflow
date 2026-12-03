import { useData } from '../lib/data'
import { inputCls } from './ui'

export default function FilterBar() {
  const { projects, people, filter, setFilter } = useData()
  return (
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <label className="min-w-[260px] flex-1 text-xs font-bold text-navy">
        PROJECT
        <select className={`${inputCls} mt-1 bg-amber-50`} value={filter.project} onChange={(e) => setFilter({ project: e.target.value })}>
          <option value="All">All projects</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="min-w-[200px] text-xs font-bold text-navy">
        OWNER / MEMBER
        <select className={`${inputCls} mt-1 bg-amber-50`} value={filter.person} onChange={(e) => setFilter({ person: e.target.value })}>
          <option value="All">Everyone</option>
          {people.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
    </div>
  )
}
