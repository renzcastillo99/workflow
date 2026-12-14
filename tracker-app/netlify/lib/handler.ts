// The whole backend: one function, many actions.   POST { action: '...', ... }
// Excel stays the source of truth. The server only stores the latest uploaded snapshot, the users
// and who may see which project. Everything lives in two JSON documents ("users" and "data").
import { hashPassword, newId, newToken, readSession, safeEqual, sha256, signSession, verifyPassword } from './crypto'
import { emptyData, runImport, type Data } from './importer'
import type { Store } from './store'
import type { Project, ProjectLinks } from '../../src/lib/types'

export const MAX_ADMINS = 5
const SESSION_DAYS = 7
const INVITE_DAYS = 7
const COOKIE = 'tracker_session'
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export interface Env { SESSION_SECRET?: string; SETUP_KEY?: string; RECOVERY_KEY?: string; SITE_URL?: string }

interface User {
  id: string; email: string; full_name: string | null; company: string | null
  role: 'admin' | 'user'; active: boolean; is_external: boolean; created_at: string
  pw?: string; sv: number; invite?: { hash: string; exp: number }
  fails: number; locked_until?: number
  projects: string[]
}
const publicUser = (u: User) => ({
  id: u.id, email: u.email, full_name: u.full_name, company: u.company, role: u.role,
  active: u.active, is_external: u.is_external, pending: !u.pw,
})

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
const bad = (m: string) => new HttpError(400, m)
type Body = Record<string, unknown>
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export async function handle(req: Request, store: Store, env: Env, now: Date = new Date()): Promise<Response> {
  const url = new URL(req.url)
  const secure = url.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https'
  const cookies: string[] = []
  const reply = (status: number, body: unknown) => {
    const h = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' })
    for (const c of cookies) h.append('set-cookie', c)
    return new Response(JSON.stringify(body), { status, headers: h })
  }
  const setCookie = (token: string, maxAge: number) =>
    cookies.push(`${COOKIE}=${token}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure ? '; Secure' : ''}`)

  try {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed')
    const origin = req.headers.get('origin')
    if (origin && new URL(origin).host !== url.host) throw new HttpError(403, 'Blocked: request came from another site.')
    let body: Body
    try { body = (await req.json()) as Body } catch { throw bad('Invalid request.') }
    const action = str(body.action, 40)

    const secret = env.SESSION_SECRET
    const configured = Boolean(secret && secret.length >= 16)
    let users = (await store.get<User[]>('users')) ?? []
    let dirtyUsers = false
    const saveUsers = () => { dirtyUsers = true }
    const flush = async () => { if (dirtyUsers) await store.set('users', users) }

    if (action === 'status') {
      return reply(200, { configured, needs_setup: users.length === 0, setup_enabled: Boolean(env.SETUP_KEY), recovery_enabled: Boolean(env.RECOVERY_KEY || env.SETUP_KEY) })
    }
    if (!configured) throw new HttpError(500, 'The server is not configured yet: set SESSION_SECRET (at least 16 characters) in Netlify.')
    const sessionSecret = secret as string

    const startSession = (u: User) => setCookie(signSession({ uid: u.id, sv: u.sv, exp: now.getTime() + SESSION_DAYS * 86_400_000 }, sessionSecret), SESSION_DAYS * 86400)
    const siteOrigin = (env.SITE_URL || url.origin).replace(/\/$/, '')
    const activeAdmins = (excludeId?: string) => users.filter((u) => u.role === 'admin' && u.active && u.id !== excludeId).length

    // ------------------------------------------------------------ public actions
    if (action === 'setup') {
      if (users.length > 0) throw new HttpError(409, 'Setup is already done.')
      if (!env.SETUP_KEY) throw new HttpError(403, 'Set SETUP_KEY in Netlify first, then try again.')
      if (!safeEqual(str(body.setup_key, 200), env.SETUP_KEY)) throw new HttpError(403, 'The setup key is not correct.')
      const email = str(body.email).toLowerCase(), password = str(body.password, 200)
      if (!EMAIL_RE.test(email)) throw bad('Enter a valid email address.')
      if (password.length < 8) throw bad('Use a password of at least 8 characters.')
      const u: User = { id: newId('u'), email, full_name: str(body.full_name, 120) || 'Admin', company: null, role: 'admin', active: true, is_external: false,
        created_at: now.toISOString(), pw: hashPassword(password), sv: 1, fails: 0, projects: [] }
      users.push(u); saveUsers(); await flush()
      startSession(u)
      return reply(200, { profile: publicUser(u) })
    }

    if (action === 'login') {
      const email = str(body.email).toLowerCase(), password = str(body.password, 200)
      const u = users.find((x) => x.email === email)
      if (u?.locked_until && u.locked_until > now.getTime()) throw new HttpError(429, 'Too many wrong attempts. Try again in 15 minutes.')
      const ok = verifyPassword(password, u?.pw)
      if (!u || !ok) {
        if (u) { u.fails++; if (u.fails >= 5) { u.locked_until = now.getTime() + 15 * 60_000; u.fails = 0 } saveUsers(); await flush() }
        throw new HttpError(401, 'Wrong email or password.')
      }
      if (!u.active) throw new HttpError(403, 'Your access is disabled. Please contact one of the admins.')
      u.fails = 0; delete u.locked_until; saveUsers(); await flush()
      startSession(u)
      return reply(200, { profile: publicUser(u) })
    }

    // Forgot password: whoever holds the recovery key (RECOVERY_KEY, or SETUP_KEY if that is not set) in the Netlify
    // settings can choose a new password for any account. Wrong keys are rate limited for the whole site.
    if (action === 'reset_password') {
      const key = env.RECOVERY_KEY || env.SETUP_KEY
      if (!key) throw new HttpError(403, 'Password recovery is not switched on. In Netlify add the variable RECOVERY_KEY (any secret word), redeploy, and try again.')
      const rec = (await store.get<{ fails: number; locked_until?: number }>('recovery')) ?? { fails: 0 }
      if (rec.locked_until && rec.locked_until > now.getTime()) throw new HttpError(429, 'Too many wrong keys. Try again in 15 minutes.')
      if (!safeEqual(str(body.recovery_key, 200), key)) {
        rec.fails++
        if (rec.fails >= 5) { rec.locked_until = now.getTime() + 15 * 60_000; rec.fails = 0 }
        await store.set('recovery', rec)
        throw new HttpError(403, 'The recovery key is not correct.')
      }
      const email = str(body.email).toLowerCase(), password = str(body.password, 200)
      const u = users.find((x) => x.email === email)
      if (!u) throw new HttpError(404, 'No account with that email.')
      if (password.length < 8) throw bad('Use a password of at least 8 characters.')
      if (!u.active) throw new HttpError(403, 'This account is disabled. Another admin must enable it first.')
      u.pw = hashPassword(password); u.sv++; delete u.invite; u.fails = 0; delete u.locked_until
      saveUsers(); await flush()
      if (rec.fails || rec.locked_until) await store.set('recovery', { fails: 0 })
      startSession(u)
      return reply(200, { profile: publicUser(u) })
    }

    if (action === 'logout') { setCookie('', 0); return reply(200, { ok: true }) }

    if (action === 'invite_info') {
      const u = findByToken(users, str(body.token, 100), now)
      if (!u) throw new HttpError(404, 'This link is invalid or has expired. Ask an admin for a new one.')
      return reply(200, { email: u.email, full_name: u.full_name })
    }
    if (action === 'accept') {
      const u = findByToken(users, str(body.token, 100), now)
      if (!u) throw new HttpError(404, 'This link is invalid or has expired. Ask an admin for a new one.')
      const password = str(body.password, 200)
      if (password.length < 8) throw bad('Use a password of at least 8 characters.')
      if (!u.active) throw new HttpError(403, 'Your access is disabled. Please contact one of the admins.')
      u.pw = hashPassword(password); u.sv++; delete u.invite; u.fails = 0; delete u.locked_until
      if (!u.full_name && str(body.full_name, 120)) u.full_name = str(body.full_name, 120)
      saveUsers(); await flush()
      startSession(u)
      return reply(200, { profile: publicUser(u) })
    }

    // ------------------------------------------------------------ signed-in actions
    const cookie = /(?:^|;\s*)tracker_session=([^;]+)/.exec(req.headers.get('cookie') || '')?.[1]
    const sess = readSession(cookie, sessionSecret, now.getTime())
    const me = sess ? users.find((u) => u.id === sess.uid && u.sv === sess.sv) : undefined
    if (!me || !me.active) throw new HttpError(401, 'Please sign in.')
    const isAdmin = me.role === 'admin'
    const needAdmin = () => { if (!isAdmin) throw new HttpError(403, 'Admins only.') }
    const loadData = async () => (await store.get<Data>('data')) ?? emptyData()
    const canSee = (projectId: string) => isAdmin || me.projects.includes(projectId)

    if (action === 'me') return reply(200, { profile: publicUser(me) })

    if (action === 'load') {
      const d = await loadData()
      const projects = d.projects.filter((p) => canSee(p.id)).sort((a, b) => a.name.localeCompare(b.name))
      const ids = new Set(projects.map((p) => p.id))
      const links: ProjectLinks[] = []
      for (const p of projects) {
        const l = d.links[p.id]
        if (l && (isAdmin || l.external_visible || !me.is_external)) links.push(l)
      }
      return reply(200, {
        projects, links, statuses: d.statuses, due_soon_days: d.due_soon_days,
        documents: d.documents.filter((x) => ids.has(x.project_id)).sort((a, b) => a.sort_order - b.sort_order).map(({ row_key: _k, ...doc }) => doc),
        last_import: d.imports[0] ?? null,
        counts: Object.entries(d.counts ?? {}).filter(([pid]) => ids.has(pid)).flatMap(([project_id, list]) => list.map((c) => ({ project_id, ...c }))),
      })
    }

    if (action === 'history') {
      const d = await loadData()
      const doc = d.documents.find((x) => x.id === str(body.doc_id, 60))
      if (!doc || !canSee(doc.project_id)) throw new HttpError(404, 'Document not found.')
      const rows = d.history.filter((h) => h.doc_id === doc.id).sort((a, b) => b.changed_at.localeCompare(a.changed_at))
      return reply(200, { history: rows.map((h, i) => ({ id: i, changed_at: h.changed_at, changed_by_name: h.changed_by_name, old_status: h.old_status, new_status: h.new_status })) })
    }

    // ------------------------------------------------------------ admin actions
    needAdmin()

    if (action === 'import') {
      const d = await loadData()
      const dry = body.dry_run === true
      const out = runImport(d, (body.payload ?? {}) as Body, { name: me.full_name || me.email }, now)
      if (!out.ok) return reply(200, { ok: false, errors: out.errors, error_count: out.error_count })
      if (!dry) {
        const sm = out.summary
        out.data.imports.unshift({ id: (d.imports[0]?.id ?? 0) + 1, imported_at: now.toISOString(), imported_by_name: me.full_name || me.email,
          file_name: str((body.payload as Body)?.file_name, 200) || null, total_rows: sm.total, added: sm.added, updated: sm.updated, removed: sm.removed, status_changes: sm.status_changes })
        out.data.imports = out.data.imports.slice(0, 50)
        // drop access / links for nothing: projects are never deleted by an import
        await store.set('data', out.data)
      }
      return reply(200, { ok: true, dry_run: dry, ...out.summary })
    }

    if (action === 'imports') return reply(200, { imports: (await loadData()).imports.slice(0, 10) })

    if (action === 'users') {
      return reply(200, { users: users.map((u) => ({ ...publicUser(u), projects: u.projects, created_at: u.created_at })), max_admins: MAX_ADMINS })
    }

    if (action === 'invite') {
      const email = str(body.email).toLowerCase()
      if (!EMAIL_RE.test(email)) throw bad('Enter a valid email address.')
      if (users.some((u) => u.email === email)) throw new HttpError(409, 'That email already has an account. Edit that user instead, or create a new sign-in link for them.')
      const role = body.role === 'admin' ? 'admin' : 'user'
      if (role === 'admin' && activeAdmins() >= MAX_ADMINS) throw new HttpError(409, `Admin limit reached (${MAX_ADMINS} active admins).`)
      const d = await loadData()
      const valid = new Set(d.projects.map((p) => p.id))
      const token = newToken()
      const u: User = { id: newId('u'), email, full_name: str(body.full_name, 120) || null, company: str(body.company, 120) || null, role, active: true,
        is_external: body.is_external !== false, created_at: now.toISOString(), sv: 1, fails: 0,
        invite: { hash: sha256(token), exp: now.getTime() + INVITE_DAYS * 86_400_000 }, projects: strs(body.project_ids).filter((p) => valid.has(p)) }
      users.push(u); saveUsers(); await flush()
      return reply(200, { ok: true, user_id: u.id, link: `${siteOrigin}/?invite=${token}`, expires_days: INVITE_DAYS })
    }

    if (action === 'reset_link') {
      const u = users.find((x) => x.id === str(body.user_id, 60))
      if (!u) throw new HttpError(404, 'User not found.')
      const token = newToken()
      u.invite = { hash: sha256(token), exp: now.getTime() + INVITE_DAYS * 86_400_000 }
      saveUsers(); await flush()
      return reply(200, { ok: true, link: `${siteOrigin}/?invite=${token}`, expires_days: INVITE_DAYS })
    }

    if (action === 'update_user') {
      const u = users.find((x) => x.id === str(body.user_id, 60))
      if (!u) throw new HttpError(404, 'User not found.')
      const role = body.role === 'admin' ? 'admin' : 'user'
      if (role === 'admin' && !(u.role === 'admin' && u.active) && u.active && activeAdmins(u.id) >= MAX_ADMINS) throw new HttpError(409, `Admin limit reached (${MAX_ADMINS} active admins).`)
      if (u.role === 'admin' && u.active && role !== 'admin' && activeAdmins(u.id) === 0) throw new HttpError(409, 'Cannot remove the last active admin.')
      const d = await loadData()
      const valid = new Set(d.projects.map((p) => p.id))
      u.full_name = str(body.full_name, 120) || null; u.company = str(body.company, 120) || null
      u.role = role; u.is_external = body.is_external !== false
      u.projects = strs(body.project_ids).filter((p) => valid.has(p))
      saveUsers(); await flush()
      return reply(200, { ok: true })
    }

    if (action === 'set_active') {
      const u = users.find((x) => x.id === str(body.user_id, 60))
      if (!u) throw new HttpError(404, 'User not found.')
      const active = body.active === true
      if (u.id === me.id && !active) throw bad('You cannot deactivate your own account.')
      if (active && u.role === 'admin' && !u.active && activeAdmins(u.id) >= MAX_ADMINS) throw new HttpError(409, `Admin limit reached (${MAX_ADMINS} active admins).`)
      u.active = active; u.sv++   // sv++ ends any open sessions at once
      saveUsers(); await flush()
      return reply(200, { ok: true })
    }

    if (action === 'save_project') {
      const d = await loadData()
      const id = str(body.id, 60)
      const excel = str(body.excel_url, 1000) || null, folder = str(body.folder_url, 1000) || null
      for (const l of [excel, folder]) if (l && !/^https?:\/\//i.test(l)) throw bad('Links must start with https://')
      const category = (['ACTIVE', 'INACTIVE', 'SPARES'].includes(str(body.category)) ? str(body.category) : 'ACTIVE') as Project['category']
      let p = d.projects.find((x) => x.id === id)
      if (id && !p) throw new HttpError(404, 'Project not found.')
      if (!p) {
        const name = str(body.name)
        if (!name) throw bad('Project name is required.')
        if (d.projects.some((x) => x.name === name)) throw new HttpError(409, 'A project with that name already exists.')
        p = { id: newId('p'), code: null, name, client: null, category }
        d.projects.push(p)
      }
      p.code = str(body.code) || null; p.client = str(body.client) || null; p.category = category
      if (excel || folder || body.external_visible === true) d.links[p.id] = { project_id: p.id, excel_url: excel, folder_url: folder, external_visible: body.external_visible === true }
      else delete d.links[p.id]
      await store.set('data', d)
      return reply(200, { ok: true, id: p.id })
    }

    // Wipes the whole tracker (projects, documents, history, counts, links, upload history). Users stay.
    if (action === 'delete_all_data') {
      needAdmin()
      if (str(body.confirm, 20) !== 'DELETE') throw bad('Type DELETE to confirm.')
      const d = await loadData()
      const result = { projects: d.projects.length, documents: d.documents.length }
      await store.set('data', emptyData())
      for (const u of users) u.projects = []
      saveUsers(); await flush()
      return reply(200, { ok: true, ...result })
    }

    if (action === 'delete_project') {
      const d = await loadData()
      const id = str(body.id, 60)
      const mine = d.documents.filter((x) => x.project_id === id)
      if (mine.length > 0) {
        if (body.with_documents !== true) throw new HttpError(409, 'This project still has documents. Use “Delete with documents” to remove them too.')
        const ids = new Set(mine.map((x) => x.id))
        d.documents = d.documents.filter((x) => x.project_id !== id)
        d.history = d.history.filter((h) => !ids.has(h.doc_id))
      }
      d.projects = d.projects.filter((p) => p.id !== id)
      delete d.links[id]
      if (d.counts) delete d.counts[id]
      for (const u of users) u.projects = u.projects.filter((p) => p !== id)
      saveUsers(); await flush()
      await store.set('data', d)
      return reply(200, { ok: true })
    }

    throw bad('Unknown action.')
  } catch (e) {
    if (e instanceof HttpError) return reply(e.status, { error: e.message })
    console.error(e)
    return reply(500, { error: 'Something went wrong on the server.' })
  }
}

function findByToken(users: User[], token: string, now: Date): User | undefined {
  if (!token) return undefined
  const h = sha256(token)
  return users.find((u) => u.invite && safeEqual(u.invite.hash, h) && u.invite.exp > now.getTime())
}
