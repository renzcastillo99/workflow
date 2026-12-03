// Netlify Function: admin-only user management that needs the Supabase SERVICE ROLE key
// (sending invite emails, activating / blocking logins). The key lives only in Netlify's
// environment variables and never reaches the browser.
//
// POST /.netlify/functions/admin-users
//   Authorization: Bearer <the admin's Supabase access token>
//   { action: 'invite',     email, full_name?, company?, role: 'user'|'admin', is_external: boolean, project_ids: string[] }
//   { action: 'set_active', user_id, active: boolean }
import { createClient } from '@supabase/supabase-js'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_ADMINS = 5

export default async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    return json(500, { error: 'Server is not configured: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Netlify.' })
  }
  const svc = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  // ---- who is calling? must be an active admin
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!token) return json(401, { error: 'Not signed in.' })
  const { data: caller, error: callerErr } = await svc.auth.getUser(token)
  if (callerErr || !caller.user) return json(401, { error: 'Session expired. Please sign in again.' })
  const { data: me } = await svc.from('profiles').select('id, role, active').eq('id', caller.user.id).maybeSingle()
  if (!me || !me.active || me.role !== 'admin') return json(403, { error: 'Admins only.' })

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json(400, { error: 'Invalid request.' })
  }

  // ---------------------------------------------------------------- invite
  if (body.action === 'invite') {
    const email = String(body.email || '').trim().toLowerCase()
    const role = body.role === 'admin' ? 'admin' : 'user'
    const isExternal = body.is_external !== false
    const fullName = String(body.full_name || '').trim().slice(0, 120)
    const company = String(body.company || '').trim().slice(0, 120)
    const projectIds = Array.isArray(body.project_ids)
      ? (body.project_ids as unknown[]).map(String).filter((id) => UUID_RE.test(id))
      : []
    if (!EMAIL_RE.test(email)) return json(400, { error: 'Enter a valid email address.' })

    if (role === 'admin') {
      const { count } = await svc.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'admin').eq('active', true)
      if ((count ?? 0) >= MAX_ADMINS) return json(409, { error: `Admin limit reached (${MAX_ADMINS} active admins).` })
    }

    const redirectTo = process.env.SITE_URL || process.env.URL || new URL(req.url).origin
    const { data: invited, error: inviteErr } = await svc.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName, company },
      redirectTo,
    })
    if (inviteErr || !invited.user) {
      const msg = inviteErr?.message || 'Could not send the invite.'
      return json(/already|registered|exists/i.test(msg) ? 409 : 400, {
        error: /already|registered|exists/i.test(msg)
          ? 'That email already has an account. Edit that user instead (or send a password reset).'
          : msg,
      })
    }

    const newId = invited.user.id
    const { error: profErr } = await svc
      .from('profiles')
      .update({ role, active: true, is_external: isExternal, full_name: fullName || null, company: company || null })
      .eq('id', newId)
    if (profErr) {
      await svc.auth.admin.deleteUser(newId) // roll back so no half-created account is left behind
      return json(409, { error: profErr.message })
    }
    if (projectIds.length) {
      const { error: accErr } = await svc.from('project_access').insert(projectIds.map((project_id) => ({ project_id, user_id: newId })))
      if (accErr) return json(500, { error: `User invited, but project access failed: ${accErr.message}` })
    }
    return json(200, { ok: true, user_id: newId })
  }

  // ------------------------------------------------------------ set_active
  if (body.action === 'set_active') {
    const userId = String(body.user_id || '')
    const active = body.active === true
    if (!UUID_RE.test(userId)) return json(400, { error: 'Invalid user.' })
    if (userId === me.id && !active) return json(400, { error: 'You cannot deactivate your own account.' })

    const { error: profErr } = await svc.from('profiles').update({ active }).eq('id', userId)
    if (profErr) return json(409, { error: profErr.message })
    // also block / unblock the login itself
    const { error: banErr } = await svc.auth.admin.updateUserById(userId, { ban_duration: active ? 'none' : '876000h' })
    if (banErr) return json(500, { error: `Profile updated, but the login block failed: ${banErr.message}` })
    return json(200, { ok: true })
  }

  return json(400, { error: 'Unknown action.' })
}
