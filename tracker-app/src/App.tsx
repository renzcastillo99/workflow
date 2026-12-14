import { Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/auth'
import { DataProvider } from './lib/data'
import Layout from './components/Layout'
import Login, { FirstSetup, NoAccess, SetPassword, SetupNeeded } from './pages/Login'
import Dashboard from './pages/Dashboard'
import Documents from './pages/Documents'
import Report from './pages/Report'
import Admin from './pages/Admin'
import FolderCheck from './pages/FolderCheck'

function Gate() {
  const { profile, loading, server, inviteToken } = useAuth()
  if (loading) return <div className="p-10 text-center text-slate-500">Loading…</div>
  if (!server?.configured) return <SetupNeeded />
  if (inviteToken) return <SetPassword />
  if (server.needs_setup) return <FirstSetup />
  if (!profile) return <Login />
  if (!profile.active) return <NoAccess />
  return (
    <DataProvider>
      <Layout>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/documents" element={<Documents />} />
          <Route path="/report" element={<Report />} />
          <Route path="/folder-check" element={profile.role === 'admin' || !profile.is_external ? <FolderCheck /> : <Navigate to="/" replace />} />
          <Route path="/admin/*" element={profile.role === 'admin' ? <Admin /> : <Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    </DataProvider>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  )
}
