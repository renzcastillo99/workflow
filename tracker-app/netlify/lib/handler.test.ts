import { beforeEach, describe, expect, it } from 'vitest'
import { handle, type Env } from './handler'
import { memoryStore } from './store'

const env: Env = { SESSION_SECRET: 'test-secret-test-secret-123', SETUP_KEY: 'setup-123' }
let store = memoryStore()
let clock = new Date('2026-12-03T08:00:00Z')

class Client {
  cookie = ''
  constructor(private e: Env = env) {}
  async call(body: Record<string, unknown>, headers: Record<string, string> = {}) {
    const res = await handle(new Request('https://tracker.test/.netlify/functions/api', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: this.cookie, ...headers }, body: JSON.stringify(body),
    }), store, this.e, clock)
    const sc = res.headers.get('set-cookie')
    if (sc) this.cookie = sc.startsWith('tracker_session=;') ? '' : sc.split(';')[0]
    return { status: res.status, body: (await res.json()) as any }
  }
}

const row = (o: Record<string, unknown>) => ({ ord: 1, project: 'MMSP', doc_ref: 'DOC-1', title: 'Title', revision: 'A', status: 'Submitted', submission_date: '2026-11-01', ...o })
const payload = (rows: unknown[], extra: Record<string, unknown> = {}) => ({
  file_name: 'tracker.xlsx', due_soon_days: 7,
  projects: [{ code: 'M', name: 'MMSP', client: 'NLEX', category: 'ACTIVE' }, { code: 'T', name: 'TCS', client: 'NLEX', category: 'ACTIVE' }],
  statuses: [], rows, ...extra,
})

async function adminClient() {
  const c = new Client()
  const r = await c.call({ action: 'setup', setup_key: 'setup-123', email: 'admin@x.com', full_name: 'Ana', password: 'password-1' })
  expect(r.status).toBe(200)
  return c
}
async function invite(admin: Client, o: Record<string, unknown>) {
  const r = await admin.call({ action: 'invite', ...o })
  expect(r.status).toBe(200)
  const token = new URL(r.body.link).searchParams.get('invite')!
  const c = new Client()
  const a = await c.call({ action: 'accept', token, password: 'password-2' })
  expect(a.status).toBe(200)
  return { client: c, id: r.body.user_id as string, token }
}
async function projectIds(admin: Client) {
  const l = await admin.call({ action: 'load' })
  return Object.fromEntries((l.body.projects as any[]).map((p) => [p.name, p.id as string]))
}

beforeEach(() => { store = memoryStore(); clock = new Date('2026-12-03T08:00:00Z') })

describe('setup and login', () => {
  it('reports setup state and requires config', async () => {
    expect((await new Client().call({ action: 'status' })).body).toMatchObject({ configured: true, needs_setup: true })
    const bare = await new Client({}).call({ action: 'login', email: 'a@b.co', password: 'x' })
    expect(bare.status).toBe(500)
    expect((await new Client({}).call({ action: 'status' })).body.configured).toBe(false)
  })
  it('setup needs the right key and works only once', async () => {
    const c = new Client()
    expect((await c.call({ action: 'setup', setup_key: 'nope', email: 'a@b.co', password: 'password-1' })).status).toBe(403)
    expect((await new Client({ SESSION_SECRET: env.SESSION_SECRET }).call({ action: 'setup', setup_key: '', email: 'a@b.co', password: 'password-1' })).status).toBe(403)
    expect((await c.call({ action: 'setup', setup_key: 'setup-123', email: 'a@b.co', password: 'short' })).status).toBe(400)
    await adminClient()
    expect((await new Client().call({ action: 'setup', setup_key: 'setup-123', email: 'z@b.co', password: 'password-1' })).status).toBe(409)
    expect((await new Client().call({ action: 'status' })).body.needs_setup).toBe(false)
  })
  it('login, wrong password, lockout, logout', async () => {
    await adminClient()
    const c = new Client()
    expect((await c.call({ action: 'login', email: 'admin@x.com', password: 'wrong' })).status).toBe(401)
    expect((await c.call({ action: 'login', email: 'nobody@x.com', password: 'wrong' })).status).toBe(401)
    expect((await c.call({ action: 'me' })).status).toBe(401)
    expect((await c.call({ action: 'login', email: 'ADMIN@x.com', password: 'password-1' })).status).toBe(200)
    expect((await c.call({ action: 'me' })).body.profile.role).toBe('admin')
    await c.call({ action: 'logout' })
    expect((await c.call({ action: 'me' })).status).toBe(401)
    const d = new Client()
    for (let i = 0; i < 5; i++) await d.call({ action: 'login', email: 'admin@x.com', password: 'bad' })
    expect((await d.call({ action: 'login', email: 'admin@x.com', password: 'password-1' })).status).toBe(429)
    clock = new Date(clock.getTime() + 16 * 60_000)
    expect((await d.call({ action: 'login', email: 'admin@x.com', password: 'password-1' })).status).toBe(200)
  })
  it('forgot password: recovery key needed, new password works, old one and old sessions stop', async () => {
    const admin = await adminClient()
    const c = new Client()
    const call = (o: Record<string, unknown>) => c.call({ action: 'reset_password', email: 'admin@x.com', recovery_key: 'setup-123', password: 'brand-new-pw', ...o })
    expect((await call({ recovery_key: 'wrong' })).status).toBe(403)
    expect((await call({ password: 'short' })).status).toBe(400)
    expect((await call({ email: 'nobody@x.com' })).status).toBe(404)
    expect((await call({})).status).toBe(200)
    expect((await c.call({ action: 'me' })).body.profile.email).toBe('admin@x.com') // signed in right away
    expect((await admin.call({ action: 'me' })).status).toBe(401) // the old session is gone
    expect((await new Client().call({ action: 'login', email: 'admin@x.com', password: 'password-1' })).status).toBe(401)
    expect((await new Client().call({ action: 'login', email: 'admin@x.com', password: 'brand-new-pw' })).status).toBe(200)
  })
  it('forgot password: RECOVERY_KEY wins over SETUP_KEY, is off without a key, and wrong keys are rate limited', async () => {
    await adminClient()
    const withRecovery = new Client({ ...env, RECOVERY_KEY: 'recover-456' })
    const go = (key: string) => withRecovery.call({ action: 'reset_password', email: 'admin@x.com', recovery_key: key, password: 'brand-new-pw' })
    expect((await go('setup-123')).status).toBe(403) // the setup key no longer works once RECOVERY_KEY is set
    expect((await new Client({ SESSION_SECRET: env.SESSION_SECRET }).call({ action: 'reset_password', email: 'admin@x.com', recovery_key: '', password: 'brand-new-pw' })).status).toBe(403)
    expect((await withRecovery.call({ action: 'status' })).body.recovery_enabled).toBe(true)
    for (let i = 0; i < 4; i++) await go('bad')
    expect((await go('recover-456')).status).toBe(429) // locked even for the right key
    clock = new Date(clock.getTime() + 16 * 60_000)
    expect((await go('recover-456')).status).toBe(200)
  })
  it('rejects forged / expired sessions and cross-site posts', async () => {
    const admin = await adminClient()
    const forged = new Client(); forged.cookie = admin.cookie.slice(0, -3) + 'abc'
    expect((await forged.call({ action: 'me' })).status).toBe(401)
    clock = new Date(clock.getTime() + 8 * 86_400_000)
    expect((await admin.call({ action: 'me' })).status).toBe(401)
    clock = new Date('2026-12-03T08:00:00Z')
    expect((await admin.call({ action: 'me' }, { origin: 'https://evil.test' })).status).toBe(403)
    expect((await admin.call({ action: 'me' }, { origin: 'https://tracker.test' })).status).toBe(200)
  })
  it('GET is refused and passwords are never returned', async () => {
    const res = await handle(new Request('https://tracker.test/x', { method: 'GET' }), store, env, clock)
    expect(res.status).toBe(405)
    const admin = await adminClient()
    expect(JSON.stringify((await admin.call({ action: 'users' })).body)).not.toMatch(/pw|scrypt|hash|invite/i)
  })
})

describe('import', () => {
  it('first load is a baseline, then changes write status history', async () => {
    const admin = await adminClient()
    const dry = await admin.call({ action: 'import', dry_run: true, payload: payload([row({}), row({ ord: 2, doc_ref: 'DOC-2' })]) })
    expect(dry.body).toMatchObject({ ok: true, dry_run: true, first_load: true, total: 2, added: 2 })
    expect((await admin.call({ action: 'load' })).body.documents).toHaveLength(0)   // dry run wrote nothing

    const first = await admin.call({ action: 'import', payload: payload([row({}), row({ ord: 2, doc_ref: 'DOC-2' })]) })
    expect(first.body).toMatchObject({ ok: true, first_load: true, added: 2, status_changes: 0 })
    let load = (await admin.call({ action: 'load' })).body
    expect(load.documents).toHaveLength(2)
    expect(load.documents[0].row_key).toBeUndefined()
    const d1 = load.documents.find((d: any) => d.doc_ref === 'DOC-1')
    expect((await admin.call({ action: 'history', doc_id: d1.id })).body.history).toHaveLength(0)

    clock = new Date('2026-12-04T09:00:00Z')
    const second = await admin.call({ action: 'import', payload: payload([row({ status: 'Approved', title: 'New title' }), row({ ord: 3, doc_ref: 'DOC-3' })]) })
    expect(second.body).toMatchObject({ ok: true, first_load: false, added: 1, updated: 1, removed: 1, status_changes: 1 })
    load = (await admin.call({ action: 'load' })).body
    expect(load.documents.map((d: any) => d.doc_ref).sort()).toEqual(['DOC-1', 'DOC-3'])
    const h = (await admin.call({ action: 'history', doc_id: d1.id })).body.history
    expect(h).toHaveLength(1)
    expect(h[0]).toMatchObject({ old_status: 'Submitted', new_status: 'Approved', changed_by_name: 'Ana' })
    expect(load.last_import.file_name).toBe('tracker.xlsx')
    expect((await admin.call({ action: 'imports' })).body.imports).toHaveLength(2)
  })
  it('keeps exact duplicate rows apart and keeps them stable', async () => {
    const admin = await adminClient()
    const dup = [row({}), row({ ord: 2 })]
    await admin.call({ action: 'import', payload: payload(dup) })
    expect((await admin.call({ action: 'load' })).body.documents).toHaveLength(2)
    const again = await admin.call({ action: 'import', payload: payload(dup) })
    expect(again.body).toMatchObject({ added: 0, updated: 0, removed: 0 })
  })
  it('accepts documents that have no status yet', async () => {
    const admin = await adminClient()
    const r = await admin.call({ action: 'import', payload: payload([row({ status: '' }), row({ ord: 2, doc_ref: 'DOC-2', status: 'Submitted' })]) })
    expect(r.body).toMatchObject({ ok: true, added: 2 })
    const l = (await admin.call({ action: 'load' })).body
    expect(l.documents.find((d: any) => d.doc_ref === 'DOC-1').status).toBe('')
    const r2 = await admin.call({ action: 'import', payload: payload([row({ status: 'Approved' }), row({ ord: 2, doc_ref: 'DOC-2', status: 'Submitted' })]) })
    expect(r2.body).toMatchObject({ ok: true, updated: 1, status_changes: 1 })
    const d1 = (await admin.call({ action: 'load' })).body.documents.find((d: any) => d.doc_ref === 'DOC-1')
    expect((await admin.call({ action: 'history', doc_id: d1.id })).body.history[0]).toMatchObject({ old_status: '', new_status: 'Approved' })
  })
  it('accepts rows with no title', async () => {
    const admin = await adminClient()
    expect((await admin.call({ action: 'import', payload: payload([row({ title: '' })]) })).body).toMatchObject({ ok: true, added: 1 })
  })
  it('one file per project: a file only replaces the projects it contains, each project has its own baseline', async () => {
    const admin = await adminClient()
    await admin.call({ action: 'import', payload: payload([row({}), row({ ord: 2, doc_ref: 'DOC-2' })]) })               // MMSP file
    const t = await admin.call({ action: 'import', payload: payload([row({ project: 'TCS', doc_ref: 'T-1' })]) })        // TCS file
    expect(t.body).toMatchObject({ ok: true, first_load: true, added: 1, removed: 0 })                                    // MMSP untouched
    expect((await admin.call({ action: 'load' })).body.documents).toHaveLength(3)
    const t2 = await admin.call({ action: 'import', payload: payload([row({ project: 'TCS', doc_ref: 'T-1', status: 'Approved' }), row({ project: 'TCS', ord: 2, doc_ref: 'T-2' })]) })
    expect(t2.body).toMatchObject({ ok: true, first_load: false, added: 1, removed: 0, status_changes: 1 })
    const l = (await admin.call({ action: 'load' })).body
    expect(l.documents.filter((d: any) => d.doc_ref.startsWith('DOC'))).toHaveLength(2)
    const m = await admin.call({ action: 'import', payload: payload([row({})]) })                                         // MMSP file again, DOC-2 gone
    expect(m.body).toMatchObject({ added: 0, removed: 1 })
    expect((await admin.call({ action: 'load' })).body.documents.filter((d: any) => d.doc_ref.startsWith('T-'))).toHaveLength(2)
  })
  it('a file without a Lists tab: new statuses are added automatically with a guessed court', async () => {
    const admin = await adminClient()
    const r = await admin.call({ action: 'import', payload: payload([row({ status: 'Not Approved' }), row({ ord: 2, doc_ref: 'D2', status: 'For Review' }), row({ ord: 3, doc_ref: 'D3', status: 'Cancelled' })]) })
    expect(r.body.ok).toBe(true)
    expect(r.body.new_statuses).toEqual([{ name: 'Not Approved', court: 'egis' }, { name: 'For Review', court: 'client' }])
    const l = (await admin.call({ action: 'load' })).body
    expect(l.statuses.find((x: any) => x.name === 'Not Approved').court).toBe('egis')
  })
  it('rejects bad files and writes nothing', async () => {
    const admin = await adminClient()
    const empty = await admin.call({ action: 'import', payload: payload([]) })
    expect(empty.body.ok).toBe(false)
    const bad = await admin.call({ action: 'import', payload: payload([row({ project: 'Nope' }), row({ ord: 2, status: 'Weird' }), row({ ord: 3, doc_ref: '' }), row({ ord: 4, submission_date: '03/12/2026' })], { statuses: [{ name: 'Submitted', court: 'client', sort_order: 1 }] }) })
    expect(bad.body.ok).toBe(false)
    expect(bad.body.errors.join('\n')).toMatch(/project "Nope".*not in the Projects tab/)
    expect(bad.body.errors.join('\n')).toMatch(/status "Weird".*not in the Lists tab/)
    expect(bad.body.errors.join('\n')).toMatch(/Ref\. No\. is empty/)
    expect(bad.body.errors.join('\n')).toMatch(/not a valid date/)
    expect((await admin.call({ action: 'load' })).body.documents).toHaveLength(0)
    const court = await admin.call({ action: 'import', payload: payload([row({})], { statuses: [{ name: 'Submitted', court: 'mars', sort_order: 1 }] }) })
    expect(court.body.errors[0]).toMatch(/Client, EGIS or Closed/)
  })
  it('takes statuses and the due-soon window from the file', async () => {
    const admin = await adminClient()
    const sts = [{ name: 'Submitted', court: 'Client', sort_order: 1 }, { name: 'Done', court: 'closed', sort_order: 2 }]
    await admin.call({ action: 'import', payload: payload([row({ status: 'Done' })], { statuses: sts, due_soon_days: 10 }) })
    const l = (await admin.call({ action: 'load' })).body
    expect(l.statuses.map((s: any) => s.name)).toEqual(['Submitted', 'Done'])
    expect(l.statuses[0].court).toBe('client')
    expect(l.due_soon_days).toBe(10)
  })
  it('only admins can import', async () => {
    const admin = await adminClient()
    const { client } = await invite(admin, { email: 'u@x.com', is_external: true })
    expect((await client.call({ action: 'import', payload: payload([row({})]) })).status).toBe(403)
    expect((await client.call({ action: 'users' })).status).toBe(403)
    expect((await client.call({ action: 'invite', email: 'z@x.com' })).status).toBe(403)
  })
})

describe('access control', () => {
  async function seeded() {
    const admin = await adminClient()
    await admin.call({ action: 'import', payload: payload([row({}), row({ ord: 2, project: 'TCS', doc_ref: 'T-1' })]) })
    return { admin, ids: await projectIds(admin) }
  }
  it('users only see the projects they were given', async () => {
    const { admin, ids } = await seeded()
    const { client, id } = await invite(admin, { email: 'client@x.com', is_external: true, project_ids: [ids.MMSP] })
    const l = (await client.call({ action: 'load' })).body
    expect(l.projects.map((p: any) => p.name)).toEqual(['MMSP'])
    expect(l.documents.map((d: any) => d.doc_ref)).toEqual(['DOC-1'])
    const all = (await admin.call({ action: 'load' })).body
    const tcsDoc = all.documents.find((d: any) => d.doc_ref === 'T-1')
    expect((await client.call({ action: 'history', doc_id: tcsDoc.id })).status).toBe(404)
    await admin.call({ action: 'update_user', user_id: id, role: 'user', is_external: true, project_ids: [ids.MMSP, ids.TCS] })
    expect((await client.call({ action: 'load' })).body.documents).toHaveLength(2)
    await admin.call({ action: 'update_user', user_id: id, role: 'user', is_external: true, project_ids: [] })
    expect((await client.call({ action: 'load' })).body.documents).toHaveLength(0)
  })
  it('links are hidden from externals unless marked visible; internal users always see them', async () => {
    const { admin, ids } = await seeded()
    await admin.call({ action: 'save_project', id: ids.MMSP, category: 'ACTIVE', excel_url: 'https://sp.test/a.xlsx', folder_url: 'https://sp.test/f', external_visible: false })
    const ext = (await invite(admin, { email: 'e@x.com', is_external: true, project_ids: [ids.MMSP] })).client
    const int = (await invite(admin, { email: 'i@x.com', is_external: false, project_ids: [ids.MMSP] })).client
    expect((await ext.call({ action: 'load' })).body.links).toHaveLength(0)
    expect((await int.call({ action: 'load' })).body.links[0].excel_url).toBe('https://sp.test/a.xlsx')
    await admin.call({ action: 'save_project', id: ids.MMSP, category: 'ACTIVE', excel_url: 'https://sp.test/a.xlsx', folder_url: '', external_visible: true })
    expect((await ext.call({ action: 'load' })).body.links[0].folder_url).toBeNull()
    expect((await ext.call({ action: 'load' })).body.links).toHaveLength(1)
    expect((await admin.call({ action: 'save_project', id: ids.MMSP, excel_url: 'javascript:alert(1)' })).status).toBe(400)
  })
  it('disabling a user ends their session immediately; enabling restores it', async () => {
    const { admin, ids } = await seeded()
    const { client, id } = await invite(admin, { email: 'u@x.com', project_ids: [ids.MMSP] })
    expect((await client.call({ action: 'me' })).status).toBe(200)
    await admin.call({ action: 'set_active', user_id: id, active: false })
    expect((await client.call({ action: 'me' })).status).toBe(401)
    expect((await new Client().call({ action: 'login', email: 'u@x.com', password: 'password-2' })).status).toBe(403)
    await admin.call({ action: 'set_active', user_id: id, active: true })
    expect((await new Client().call({ action: 'login', email: 'u@x.com', password: 'password-2' })).status).toBe(200)
  })
  it('a non-admin cannot change their own access', async () => {
    const { admin, ids } = await seeded()
    const { client, id } = await invite(admin, { email: 'u@x.com', project_ids: [ids.MMSP] })
    expect((await client.call({ action: 'update_user', user_id: id, role: 'admin', project_ids: [ids.TCS] })).status).toBe(403)
    expect((await client.call({ action: 'load' })).body.projects).toHaveLength(1)
  })
  it('project: add, cannot delete while it has documents', async () => {
    const { admin, ids } = await seeded()
    const add = await admin.call({ action: 'save_project', name: 'New Project', category: 'SPARES', client: 'X' })
    expect(add.status).toBe(200)
    expect((await admin.call({ action: 'save_project', name: 'New Project' })).status).toBe(409)
    expect((await admin.call({ action: 'delete_project', id: ids.MMSP })).status).toBe(409)
    expect((await admin.call({ action: 'delete_project', id: add.body.id })).status).toBe(200)
    expect(Object.keys(await projectIds(admin))).not.toContain('New Project')
  })
  it('delete all data: admins only, needs DELETE, keeps users, clears access', async () => {
    const { admin, ids } = await seeded()
    const u = await invite(admin, { email: 'viewer@x.com', is_external: false, project_ids: [ids.MMSP] })
    expect((await u.client.call({ action: 'delete_all_data', confirm: 'DELETE' })).status).toBe(403)
    expect((await admin.call({ action: 'delete_all_data', confirm: 'delete' })).status).toBe(400)
    expect((await admin.call({ action: 'load' })).body.documents.length).toBeGreaterThan(0)
    const r = await admin.call({ action: 'delete_all_data', confirm: 'DELETE' })
    expect(r.status).toBe(200)
    expect(r.body.documents).toBeGreaterThan(0)
    const after = (await admin.call({ action: 'load' })).body
    expect(after.projects).toEqual([])
    expect(after.documents).toEqual([])
    expect((await admin.call({ action: 'imports' })).body.imports).toEqual([])
    expect((await u.client.call({ action: 'me' })).status).toBe(200) // the user can still sign in
    expect((await u.client.call({ action: 'load' })).body.projects).toEqual([])
  })
  it('project: "delete with documents" removes the documents too', async () => {
    const { admin, ids } = await seeded()
    expect((await admin.call({ action: 'delete_project', id: ids.MMSP, with_documents: true })).status).toBe(200)
    const after = await admin.call({ action: 'load' })
    expect(after.body.projects.map((p: { id: string }) => p.id)).not.toContain(ids.MMSP)
    expect(after.body.documents.some((d: { project_id: string }) => d.project_id === ids.MMSP)).toBe(false)
    expect(after.body.documents.length).toBeGreaterThan(0) // other projects untouched
  })
})

describe('users and admins', () => {
  it('invite link sets the password once, expires, and can be re-issued', async () => {
    const admin = await adminClient()
    const r = await admin.call({ action: 'invite', email: 'New@X.com', full_name: 'New Person' })
    const token = new URL(r.body.link).searchParams.get('invite')!
    expect((await admin.call({ action: 'invite', email: 'new@x.com' })).status).toBe(409)
    expect((await new Client().call({ action: 'login', email: 'new@x.com', password: 'whatever1' })).status).toBe(401)   // not accepted yet
    expect((await new Client().call({ action: 'invite_info', token })).body).toMatchObject({ email: 'new@x.com', full_name: 'New Person' })
    const c = new Client()
    expect((await c.call({ action: 'accept', token, password: 'short' })).status).toBe(400)
    expect((await c.call({ action: 'accept', token, password: 'long-enough-1' })).status).toBe(200)
    expect((await new Client().call({ action: 'accept', token, password: 'long-enough-2' })).status).toBe(404)   // single use
    const re = await admin.call({ action: 'reset_link', user_id: r.body.user_id })
    const token2 = new URL(re.body.link).searchParams.get('invite')!
    expect((await c.call({ action: 'me' })).status).toBe(200)
    await new Client().call({ action: 'accept', token: token2, password: 'brand-new-pw' })
    expect((await c.call({ action: 'me' })).status).toBe(401)            // old sessions end when the password changes
    expect((await new Client().call({ action: 'login', email: 'new@x.com', password: 'brand-new-pw' })).status).toBe(200)
    const r3 = await admin.call({ action: 'reset_link', user_id: r.body.user_id })
    clock = new Date(clock.getTime() + 8 * 86_400_000)
    expect((await new Client().call({ action: 'accept', token: new URL(r3.body.link).searchParams.get('invite')!, password: 'too-late-pw' })).status).toBe(404)
  })
  it('maximum 5 active admins, never zero, cannot disable yourself', async () => {
    const admin = await adminClient()
    const ids: string[] = []
    for (let i = 2; i <= 5; i++) {
      const r = await admin.call({ action: 'invite', email: `a${i}@x.com`, role: 'admin', is_external: false })
      expect(r.status).toBe(200); ids.push(r.body.user_id)
    }
    const sixth = await admin.call({ action: 'invite', email: 'a6@x.com', role: 'admin' })
    expect(sixth.status).toBe(409)
    const user = await admin.call({ action: 'invite', email: 'plain@x.com', role: 'user' })
    expect((await admin.call({ action: 'update_user', user_id: user.body.user_id, role: 'admin', is_external: false })).status).toBe(409)
    await admin.call({ action: 'set_active', user_id: ids[0], active: false })
    expect((await admin.call({ action: 'update_user', user_id: user.body.user_id, role: 'admin', is_external: false })).status).toBe(200)
    expect((await admin.call({ action: 'set_active', user_id: ids[0], active: true })).status).toBe(409)   // 5 active again
    const list = (await admin.call({ action: 'users' })).body
    expect(list.users.filter((u: any) => u.role === 'admin' && u.active)).toHaveLength(5)
    const me = list.users.find((u: any) => u.email === 'admin@x.com')
    expect((await admin.call({ action: 'set_active', user_id: me.id, active: false })).status).toBe(400)
    expect((await admin.call({ action: 'update_user', user_id: me.id, role: 'user' })).status).toBe(200)    // others remain admins
  })
  it('the last admin cannot be demoted', async () => {
    const admin = await adminClient()
    const me = (await admin.call({ action: 'users' })).body.users[0]
    expect((await admin.call({ action: 'update_user', user_id: me.id, role: 'user' })).status).toBe(409)
  })
})
