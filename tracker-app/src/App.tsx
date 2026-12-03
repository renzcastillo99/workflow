import { Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/auth'
import { DataProvider } from './lib/data'
import { isConfigured } from './lib/supabase'
import Layout from './components/Layout'
import Login, { NoAccess, SetPassword, SetupNeeded } from './pages/Login'
import Dashboard from './pages/Dashboard'
import Documents from './pages/Documents'
import Report from './pages/Report'
import Admin from './pages/Admin'

function Gate() {
  const { session, profile, loading, linkMode } = useAuth()
  if (!isConfigured) return <SetupNeeded />
  if (loading) return <div className="p-10 text-center text-slate-500">Loading…</div>
  if (!session) return <Login />
  if (linkMode) return <SetPassword />
  if (!profile || !profile.active) return <NoAccess missingProfile={!profile} />
  return (
    <DataProvider>
      <Layout>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/documents" element={<Documents />} />
          <Route path="/report" element={<Report />} />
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
