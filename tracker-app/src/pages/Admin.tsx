import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import UsersTab from '../admin/UsersTab'
import ProjectsTab from '../admin/ProjectsTab'
import ImportTab from '../admin/ImportTab'

export default function Admin() {
  const tab = ({ isActive }: { isActive: boolean }) =>
    `border-b-2 px-4 py-2 text-sm font-semibold ${isActive ? 'border-navy text-navy' : 'border-transparent text-slate-500 hover:text-navy'}`
  return (
    <div>
      <div className="mb-4 flex gap-1 border-b">
        <NavLink to="/admin/import" className={tab}>Create tracker</NavLink>
        <NavLink to="/admin/users" className={tab}>Users &amp; access</NavLink>
        <NavLink to="/admin/projects" className={tab}>Projects &amp; links</NavLink>
      </div>
      <Routes>
        <Route index element={<Navigate to="import" replace />} />
        <Route path="import" element={<ImportTab />} />
        <Route path="users" element={<UsersTab />} />
        <Route path="projects" element={<ProjectsTab />} />
      </Routes>
    </div>
  )
}
