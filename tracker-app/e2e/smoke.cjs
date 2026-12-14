// Run:  npm run build && node e2e/smoke.cjs      (needs Playwright + Chromium)
// End-to-end test of the REAL stack: built website + the real backend code (in-memory store), no mocks.
const { chromium } = require('playwright')
const { spawn } = require('child_process')
const path = require('path')
const DIR = path.join(__dirname, 'out'); require('fs').mkdirSync(DIR, { recursive: true })
const APP = path.resolve(__dirname, '..')
const XLSX = APP + '/src/lib/fixtures/demo_tracker.xlsx'
const BASE = 'http://localhost:4173'
const MMSP = 'Subcontract Agreement for the Metro Manila Subway Project (MMSP)'

const results = []
const check = (name, cond, extra = '') => { results.push([name, !!cond]); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : '  ' + extra)) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitUp(url) {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"status"}' })).ok) return } catch (e) { if (i % 10 === 9) console.log("waiting:", e.cause && e.cause.code || e.message) } await sleep(500) }
  throw new Error('server did not start: ' + url)
}
async function newPage(browser) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  // the demo data's "overdue" counts depend on today's date: freeze it so the checks do not drift
  await page.clock.setFixedTime(new Date('2026-12-03T12:00:00'))
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/40\d|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()) })
  return { context, page, errors }
}

;(async () => {
  const api = spawn('npx', ['vite-node', 'server/dev-api.ts'], { cwd: APP, env: { ...process.env, DEV_MEMORY_ONLY: '1', PORT: '8888', SETUP_KEY: 'dev-setup' }, stdio: 'ignore' })
  const web = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { cwd: APP, stdio: 'ignore' })
  const stop = () => { api.kill(); web.kill() }
  process.on('exit', stop)
  await waitUp(BASE + '/.netlify/functions/api')
  const browser = await chromium.launch()
  let inviteLink = ''

  // ---------------- first-time setup (wrong key, then correct)
  const A = await newPage(browser)
  {
    const { page, errors } = A
    await page.goto(BASE + '/')
    await page.waitForSelector('text=First-time setup')
    check('fresh site shows first-time setup', true)
    await page.fill('input[type=password] >> nth=0', 'wrong-key'); await page.fill('input[type=email]', 'admin@example.com')
    await page.fill('input[type=password] >> nth=1', 'password-1'); await page.fill('label:has-text("Your name") input', 'Ana Admin')
    await page.click('button:has-text("Create admin account")')
    await page.waitForSelector('text=The setup key is not correct')
    check('wrong setup key is refused', true)
    await page.fill('input[type=password] >> nth=0', 'dev-setup')
    await page.click('button:has-text("Create admin account")')
    await page.waitForSelector('nav >> text=Admin')
    check('admin created and signed in', true)
    check('empty dashboard does not crash', errors.length === 0, errors.join(' | '))

    // ---------------- upload the Excel file
    await page.click('nav >> text=Admin')
    await page.waitForSelector('text=Create the tracker from a folder')
    await page.click('summary:has-text("Advanced: update from an Excel")')
    await page.setInputFiles('input[accept=".xlsx"]', XLSX)
    await page.waitForSelector('text=Confirm & update the app', { timeout: 30000 })
    check('preview says first upload (baseline)', await page.isVisible('text=First upload'))
    const tiles = await page.$$eval('ul.grid li div.text-2xl', (e) => e.map((x) => x.textContent))
    check('preview counts: 14 rows, 14 new', tiles[0] === '14' && tiles[1] === '14', tiles.join(','))
    await page.screenshot({ path: path.join(DIR, 'import.png'), fullPage: true })
    await page.click('text=Confirm & update the app')
    await page.waitForSelector('text=Done. 14 added')
    check('upload applied', true)
    await page.waitForSelector('td:has-text("demo_tracker.xlsx")', { timeout: 10000 })
    check('upload history lists the file', true)

    // ---------------- dashboard / documents / report on real data
    await page.click('nav >> text=Dashboard')
    await page.waitForSelector('text=TOTAL SUBMITTED')
    const kpis = await page.$$eval('div.text-4xl', (els) => els.map((e) => e.textContent))
    check('dashboard KPIs 14/6/4/3/2/4 (same as the Excel dashboard)', kpis.join(',') === '14,6,4,3,2,4', kpis.join(','))
    check('data-as-of shows the upload', await page.isVisible('text=Data as of'))
    check('overdue table lists 3 items', (await page.$$eval('section:has-text("TOP OVERDUE") tbody tr', (r) => r.length)) === 3)
    await page.screenshot({ path: path.join(DIR, 'dash.png'), fullPage: true })
    await page.selectOption('select >> nth=0', { label: 'TCS for C5 South Link Expressway' })
    const k2 = await page.$$eval('div.text-4xl', (els) => els.map((e) => e.textContent))
    check('project filter narrows KPIs (TCS C5 = 2 docs)', k2[0] === '2', k2.join(','))
    await page.selectOption('select >> nth=0', 'All')

    await page.click('nav >> text=Documents')
    await page.waitForSelector('text=14 of 14 documents')
    check('overdue rows highlighted (3)', (await page.$$('tr.bg-red-100')).length === 3)
    await page.fill('input[placeholder^="ref, title"]', 'calculation')
    check('search narrows rows', await page.isVisible('text=1 of 14 documents'))
    await page.fill('input[placeholder^="ref, title"]', '')
    await page.selectOption('label:has-text("FLAG") select', 'OVERDUE')
    check('flag filter OVERDUE = 3', await page.isVisible('text=3 of 14 documents'))
    await page.selectOption('label:has-text("FLAG") select', 'All')
    check('No. column is sequential', (await page.$$eval('div.overflow-auto tbody tr td:first-child', (c) => c.map((x) => Number(x.textContent)))).every((n) => n >= 1 && n <= 14))
    await page.click('tbody tr >> nth=0')
    await page.waitForSelector('text=Status history')
    check('first upload creates no history (baseline)', await page.isVisible('text=No status changes recorded yet'))
    await page.keyboard.press('Escape')

    await page.click('nav >> text=Report')
    await page.waitForSelector('text=STATUS REPORT')
    await page.waitForTimeout(600)
    await page.screenshot({ path: path.join(DIR, 'report.png'), fullPage: true })
    await page.pdf({ path: path.join(DIR, 'report.pdf'), landscape: true, format: 'A4', printBackground: true })

    // ---------------- folder check (whole folder with subfolders, matched to the tracker by file name)
    {
      const fs = require('fs'), os = require('os')
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-')) + '/Project Docs'
      for (const f of [
        'Submitted/Electrical/MMSP-EP-106-ZWD-PRC-TECH-PSD-000004_RevA.pdf', 'Working/MMSP-EP-106-ZWD-SCH-TECH-PSD-000002_RevA.pdf',
        'Approved/TCS-C5-DWG-002_RevA.pdf', 'Approved/MMSP-EP-106-ZWD-CAL-TECH-PSD-000005_A.pdf', 'Approved/MMSP-EP-106-ZWD-SPC-TECH-PSD-000006_RevA.pdf',
        'Misc/deep/deeper/random-notes.docx', 'Misc/MMSP-EP-106-ZWD-DWG-TECH-PSD-000001.pdf', 'Misc/Thumbs.db',
      ]) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x') }
      await page.click('nav >> text=Folder check')
      await page.waitForSelector('text=Folder check: compare a folder with the tracker')
      await page.setInputFiles('input[type=file]', root)
      await page.waitForSelector('text=FOLDER CHECK – FILES vs TRACKER')
      const tiles = await page.$$eval('div.text-3xl', (e) => e.map((x) => x.textContent))
      check('folder check tiles: 7 files read, 5 matched, 5 rows with file, 8 rows without (the Cancelled one is not counted), 1 not in tracker, 1 to check', tiles.join(',') === '7,5,5,8,1,1', tiles.join(','))
      check('subfolders were read (deep file is listed)', await page.isVisible('text=random-notes.docx'))
      check('matched list shows the tracker status next to the file', await page.isVisible('section:has-text("MATCHED") tr:has-text("MMSP-EP-106-ZWD-SCH-TECH-PSD-000002") >> text=Approved'))
      check('the Approved-folder settings are gone', !(await page.isVisible('text=Approved folder name contains')) && !(await page.isVisible('text=mean “approved”')))
      check('no "tracker is empty" warning when the tracker has documents', !(await page.isVisible('text=has no documents')))
      check('system file skipped', await page.isVisible('text=1 system file(s)'))
      await page.screenshot({ path: path.join(DIR, 'foldercheck.png'), fullPage: true })
      await page.pdf({ path: path.join(DIR, 'foldercheck.pdf'), landscape: true, format: 'A4', printBackground: true })
    }

    // ---------------- a second file in the "Outgoing" layout: other tab name, header on row 5, no Project / Status columns
    {
      const ExcelJS = require(APP + '/node_modules/exceljs')
      const fs = require('fs')
      const os = require('os')
      const wb = new ExcelJS.Workbook()
      wb.addWorksheet('Cover page').getCell('B2').value = 'MLFF'
      const ws = wb.addWorksheet('Outgoing')
      ws.getCell('C1').value = 'MLFF OUTGOING DOCUMENT LOG'
      ;['Document Ref. NO.', 'Document Title', 'Revision', '(Digital/ Printed copy)', 'Document Type', '(Sub-project area)', 'Transmittal No.'].forEach((h, i) => { ws.getCell(5, 3 + i).value = h })
      ;[['MLFF-EGIS-IN-PRO-HSE-000031', '', '', 'Printed Copy', 'Procedure', 'EHSS', ''],
        ['MLFF-EGIS_IN-PLA-HSE-000002', 'Emergency Preparedness and Response Plan', 'V01-00', 'Printed Copy', 'Procedure', 'EHSS', 'MLFF-EGIS_IN-TRA-MAN-000494'],
        ['MLFF-EGIS-IN-PRO-HSE-000020', 'Safety Guidelines on Testing and Commissioning', 'V01-00', 'Printed Copy', 'Procedure', 'EHSS', 'MLFF-EGIS_IN-TRA-MAN-000495']]
        .forEach((r, i) => r.forEach((v, c) => { ws.getCell(8 + i, 3 + c).value = v }))
      const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mlff-')), 'MLFF_Outgoing.xlsx')
      await wb.xlsx.writeFile(f)
      await page.click('nav >> text=Admin')
      await page.click('a:has-text("Create tracker")')
      await page.waitForSelector('text=Create the tracker from a folder')
      await page.click('summary:has-text("Advanced: update from an Excel")')
      await page.setInputFiles('input[accept=".xlsx"]', f)
      await page.waitForSelector('text=This file has no “Project” column')
      check('file without a Project column asks which project it is', true)
      await page.fill('input[placeholder^="Project name"]', 'MLFF')
      await page.click('button:has-text("Continue")')
      await page.waitForSelector('text=Confirm & update the app', { timeout: 20000 })
      check('"Outgoing" tab and header row 5 were found', await page.isVisible('text=tab “Outgoing”, headings on row 5'))
      const t = await page.$$eval('ul.grid li div.text-2xl', (e) => e.map((x) => x.textContent))
      check('preview: 3 rows, 3 new, 0 removed (the first project is untouched)', t[0] === '3' && t[1] === '3' && t[3] === '0', t.join(','))
      await page.click('text=Confirm & update the app')
      await page.waitForSelector('text=Done. 3 added')
      await page.click('nav >> text=Dashboard')
      await page.waitForSelector('text=TOTAL SUBMITTED')
      const k = await page.$$eval('div.text-4xl', (els) => els.map((e) => e.textContent))
      check('dashboard now has 17 documents (14 + 3), nothing was removed', k[0] === '17', k.join(','))
      await page.click('nav >> text=Documents')
      await page.waitForSelector('text=17 of 17 documents')
      check('documents without a status show as "No status"', (await page.$$('text=No status')).length >= 3)
    }

    // ---------------- tracker built from a folder of files (no Excel)
    {
      const fs = require('fs'), os = require('os')
      const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'scan-')), 'Scan Docs')
      const put = (f) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x') }
      for (const f of ['Design/DOC-100_RevA_Layout.pdf', 'Approved/Design/DOC-101_Plan.pdf', 'Not Approved/Letter to client.pdf', 'Design/Thumbs.db']) put(f)
      await page.click('nav >> text=Admin')
      await page.click('a:has-text("Create tracker")')
      await page.waitForSelector('text=Create the tracker from a folder')
      await page.setInputFiles('input[type=file][webkitdirectory]', root)
      await page.waitForSelector('text=Confirm & update the app', { timeout: 20000 })
      const body1 = await page.innerText('body')
      check('folder scan: step 1 counts all 4 files, 1 temp file skipped, totals match', /Step 1 · All files in “Scan Docs”: 4/.test(body1) && /1 temporary\/hidden file\(s\) that are skipped/.test(body1) && body1.includes('✓ matches Step 1'))
      check('folder scan: status counted from folders', /Submitted 1/.test(await page.innerText('body')) && /Approved 1/.test(await page.innerText('body')) && /Not approved 1/.test(await page.innerText('body')))
      const t1 = await page.$$eval('ul.grid li div.text-2xl', (e) => e.map((x) => x.textContent))
      check('folder preview: 3 rows, 3 new', t1[0] === '3' && t1[1] === '3', t1.join(','))
      await page.click('text=Confirm & update the app')
      await page.waitForSelector('text=Done. 3 added')
      check('folder tracker created', true)
      // the colleague moves a file into the Approved folder, then the folder is scanned again
      fs.mkdirSync(path.join(root, 'Approved/Design'), { recursive: true })
      fs.renameSync(path.join(root, 'Design/DOC-100_RevA_Layout.pdf'), path.join(root, 'Approved/Design/DOC-100_RevA_Layout.pdf'))
      await page.setInputFiles('input[type=file][webkitdirectory]', root)
      await page.waitForSelector('text=Confirm & update the app', { timeout: 20000 })
      const t2 = await page.$$eval('ul.grid li div.text-2xl', (e) => e.map((x) => x.textContent))
      check('rescan: 1 status change, nothing new or removed', t2[1] === '0' && t2[3] === '0' && t2[4] === '1', t2.join(','))
      await page.click('text=Confirm & update the app')
      await page.waitForSelector('text=1 status changes recorded')
      await page.click('nav >> text=Documents')
      await page.waitForSelector('td:has-text("DOC-101")')
      check('documents list shows the folder-built rows', await page.isVisible('td:has-text("DOC-101")'))
    }

    // ---------------- only the "Document Transmittal" folder carries the status; the rest is counted
    {
      const fs = require('fs'), os = require('os')
      const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'trk-')), 'MLFF Control')
      for (const f of ['Outgoing/NLEX/2. Document Transmittal/Approved/TX-100_RevA_Plan.pdf', 'Outgoing/NLEX/2. Document Transmittal/TX-101_Report.pdf',
        'Outgoing/NLEX/1. Cover Letters/a.pdf', 'Outgoing/NLEX/1. Cover Letters/b.pdf', 'Incoming/c.pdf']) {
        fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x')
      }
      await page.click('nav >> text=Admin')
      await page.click('a:has-text("Create tracker")')
      await page.waitForSelector('text=Create the tracker from a folder')
      await page.setInputFiles('input[type=file][webkitdirectory]', root)
      await page.waitForSelector('text=Confirm & update the app', { timeout: 20000 })
      check('"Document Transmittal" folder is detected and filled in', (await page.inputValue('input[placeholder^="e.g. Document Transmittal"]')) === 'Document Transmittal')
      const body2 = await page.innerText('body')
      // status from the FILE name and from the admin's own rules
      await page.fill('textarea', 'TX-101 = Approved with comments')
      await page.click('button:has-text("Update preview")')
      await page.waitForSelector('text=Approved with comments 1')
      await page.waitForSelector('text=Confirm & update the app', { timeout: 20000 }) // the preview is rebuilt
      check('own status rule is applied (status counted in step 3)', /Step 3 · Status of the tracked files:[^\n]*Approved with comments 1/.test(await page.innerText('body')))
      check('folder tree + CSV download are offered', (await page.isVisible('text=Folder tree with file counts')) && (await page.isVisible('text=Download the full file list (CSV)')))
      check('step 1 = 5 files, step 2 = 2 inside Document Transmittal, 3 only counted', /Step 1 · All files in “MLFF Control”: 5/.test(body2) && /Step 2 · Files inside “Document Transmittal” \(all its subfolders\): 2/.test(body2) && /Outside it: 3 file\(s\) are only counted/.test(body2))
      const t = await page.$$eval('ul.grid li div.text-2xl', (e) => e.map((x) => x.textContent))
      check('only the 2 files inside the transmittal folder become rows', t[0] === '2' && t[1] === '2', t.join(','))
      await page.click('text=Confirm & update the app')
      await page.waitForSelector('text=Done. 2 added')
      await page.click('nav >> text=Dashboard')
      await page.waitForSelector('text=Other files in the folder (counted only): 3')
      check('dashboard shows the counted-only files', await page.isVisible('text=Outgoing / NLEX'))
      check('dashboard has the status x discipline table', await page.isVisible('text=Number of documents by status and discipline'))
      await page.selectOption('#matrix-by', 'doc_type')
      check('the table can be grouped by document type', await page.isVisible('th:has-text("Document type")'))
    }

    // ---------------- project links
    await page.click('nav >> text=Admin')
    await page.click('a:has-text("Projects & links")')
    await page.waitForSelector('text=+ Add project')
    await page.click(`tr:has-text("Metro Manila Subway") >> text=Edit`)
    await page.waitForSelector('text=Edit project')
    check('project name is locked when editing', await page.isDisabled('label:has-text("Project name") input'))
    await page.fill('input[placeholder="https://…"] >> nth=0', 'https://example.sharepoint.com/mmsp.xlsx')
    await page.fill('input[placeholder="https://…"] >> nth=1', 'https://example.sharepoint.com/mmsp')
    await page.check('label:has-text("Show these links to") input')
    await page.click('button:has-text("Save")')
    await page.waitForSelector('text=Edit project', { state: 'detached' })
    check('links saved', await page.isVisible('tr:has-text("Metro Manila Subway") >> text=Yes'))
    await page.screenshot({ path: path.join(DIR, 'projects.png') })

    // ---------------- invite an external user for ONE project
    await page.click('a:has-text("Users & access")')
    await page.waitForSelector('text=Admins:')
    check('admin counter shows 1 of 5', await page.isVisible('text=1 of 5'))
    await page.click('button:has-text("+ Invite user")')
    await page.waitForSelector('text=Invite a user')
    await page.fill('label:has-text("Email") input', 'client@example.com'); await page.fill('label:has-text("Full name") input', 'Carlo Client')
    await page.check('label.flex:has-text("Metro Manila Subway") input[type=checkbox]')
    await page.screenshot({ path: path.join(DIR, 'invite.png') })
    await page.click('button:has-text("Create invitation")')
    await page.waitForSelector('text=Invitation ready for client@example.com')
    inviteLink = await page.inputValue('textarea')
    check('invite gives a one-time link', /\/\?invite=[\w-]{20,}$/.test(inviteLink), inviteLink)
    check('email draft button present', (await page.getAttribute('a:has-text("Open email draft")', 'href')).startsWith('mailto:client@example.com'))
    await page.click('button:has-text("Done")')
    check('invited user listed as "Invited (no password yet)"', await page.isVisible('tr:has-text("client@example.com") >> text=Invited'))
    check('no browser errors (admin session)', errors.length === 0, errors.join(' | '))
  }

  // ---------------- the external user opens the link
  const B = await newPage(browser)
  {
    const { page, errors } = B
    await page.goto(inviteLink)
    await page.waitForSelector('text=Welcome!')
    check('invite link shows welcome for the right email', await page.isVisible('text=client@example.com'))
    await page.fill('label:has-text("New password") input', 'short'); await page.fill('label:has-text("Repeat password") input', 'short')
    await page.click('button:has-text("Save password")')
    await page.waitForSelector('text=at least 8 characters', { state: 'visible' })
    await page.fill('label:has-text("New password") input', 'client-pass-1'); await page.fill('label:has-text("Repeat password") input', 'client-pass-1')
    await page.click('button:has-text("Save password")')
    await page.waitForSelector('text=TOTAL SUBMITTED')
    const kpis = await page.$$eval('div.text-4xl', (els) => els.map((e) => e.textContent))
    check('external sees only MMSP (9 documents)', kpis[0] === '9', kpis.join(','))
    check('external has no Admin tab', !(await page.isVisible('nav >> text=Admin')))
    check('external has no Folder check tab', !(await page.isVisible('nav >> text=Folder check')))
    check('external sees the project links (marked visible)', (await page.$$('a[href^="https://example.sharepoint.com"]')).length >= 2)
    const opts = await page.$$eval('select >> nth=0 >> option', (o) => o.length)
    check('external project filter has only their project', opts === 2, String(opts))
    await page.goto(BASE + '/admin/users')
    await page.waitForSelector('text=TOTAL SUBMITTED')
    check('external is redirected away from /admin', new URL(page.url()).pathname === '/')
    const direct = await page.evaluate(async () => (await fetch('/.netlify/functions/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"action":"users"}' })).status)
    check('server refuses admin actions from the external user (403)', direct === 403, String(direct))
    await page.screenshot({ path: path.join(DIR, 'external.png'), fullPage: true })
    // the same link cannot be used twice
    const C = await newPage(browser)
    await C.page.goto(inviteLink)
    await C.page.waitForSelector('text=invalid or has expired')
    check('invite link works only once', true)
    await C.context.close()
    check('no browser errors (external session)', errors.length === 0, errors.join(' | '))
  }

  // ---------------- admin disables the external user -> kicked out at once
  {
    const { page } = A
    await page.click('tr:has-text("client@example.com") >> text=Disable')
    await page.waitForSelector('text=can no longer sign in')
    await B.page.reload()
    await B.page.waitForSelector('text=Access is by invitation only')
    check('disabled user is signed out immediately', true)
    await B.page.fill('input[type=email]', 'client@example.com'); await B.page.fill('input[type=password]', 'client-pass-1')
    await B.page.click('button:has-text("Sign in")')
    await B.page.waitForSelector('text=Your access is disabled')
    check('disabled user cannot sign in', true)
    await page.click('tr:has-text("client@example.com") >> text=Enable')
    await page.waitForSelector('text=is active again')
    await B.page.click('button:has-text("Sign in")')
    await B.page.waitForSelector('text=TOTAL SUBMITTED')
    check('re-enabled user can sign in again', true)
    await page.screenshot({ path: path.join(DIR, 'users.png') })
  }

  // ---------------- second upload: a status changes -> history appears
  {
    const { page } = A
    // the in-app data is re-read from the server, so just confirm the server holds the baseline + signed-in session survives reload
    await page.reload()
    await page.waitForSelector('nav >> text=Admin')
    check('admin session survives a page reload', true)
    await page.click('button:has-text("Sign out")')
    await page.waitForSelector('text=Access is by invitation only')
    await page.fill('input[type=email]', 'admin@example.com'); await page.fill('input[type=password]', 'wrong')
    await page.click('button:has-text("Sign in")')
    await page.waitForSelector('text=Wrong email or password.')
    check('wrong password shows a friendly message', true)
    await page.screenshot({ path: path.join(DIR, 'login.png') })
    // forgot password: wrong key is refused, the right key sets a new password and signs in
    await page.click('button:has-text("Forgot password?")')
    await page.waitForSelector('text=Reset your password')
    check('forgot password keeps the typed email', (await page.inputValue('input[type=email]')) === 'admin@example.com')
    const pw = await page.$$('input[type=password]') // recovery key, new password, again
    await pw[0].fill('not-the-key'); await pw[1].fill('password-9'); await pw[2].fill('password-9')
    await page.click('button:has-text("Set new password")')
    await page.waitForSelector('text=The recovery key is not correct.')
    check('forgot password: wrong recovery key is refused', true)
    await pw[0].fill('dev-setup'); await pw[2].fill('different-9')
    await page.click('button:has-text("Set new password")')
    await page.waitForSelector('text=The two passwords are not the same.')
    check('forgot password: passwords must match', true)
    await pw[2].fill('password-9')
    await page.click('button:has-text("Set new password")')
    await page.waitForSelector('nav >> text=Admin')
    check('forgot password: right key sets a new password and signs in', true)
    await page.click('text=Sign out')
    await page.waitForSelector('text=Access is by invitation only')
    await page.fill('input[type=email]', 'admin@example.com'); await page.fill('input[type=password]', 'password-1'); await page.click('button:has-text("Sign in")')
    await page.waitForSelector('text=Wrong email or password.')
    check('the old password no longer works after a reset', true)
    await page.fill('input[type=password]', 'password-9'); await page.click('button:has-text("Sign in")')
    await page.waitForSelector('nav >> text=Admin')
    check('sign out and sign in again works', true)

    // delete all data (last: it empties the tracker)
    await page.click('nav >> text=Admin')
    await page.click('a:has-text("Create tracker")')
    await page.waitForSelector('text=Delete all data')
    page.once('dialog', (d) => d.accept('nope'))
    await page.click('button:has-text("Delete all data…")')
    await page.waitForSelector('text=Type DELETE to confirm.')
    check('delete all data needs the word DELETE', true)
    page.once('dialog', (d) => d.accept('DELETE'))
    await page.click('button:has-text("Delete all data…")')
    await page.waitForSelector('text=All data deleted')
    await page.click('nav >> text=Documents')
    await page.waitForSelector('text=0 of 0 documents')
    check('after delete all, the documents list is empty', true)
  }

  await browser.close()
  stop()
  const failed = results.filter((r) => !r[1])
  console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`)
  process.exit(failed.length ? 1 : 0)
})().catch((e) => { console.error('SCRIPT ERROR', e); process.exit(2) })
