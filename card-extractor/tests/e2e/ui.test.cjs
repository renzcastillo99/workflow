// End-to-end browser test. Run via run.sh (starts the fake API + dev server first).
const { chromium } = require("playwright");
const fs = require("fs");
const assert = require("assert");

const BASE = process.env.BASE || "http://127.0.0.1:3111";
const PDF = process.env.PDF;
const OUT = process.env.OUT;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // --- login ---
  await page.goto(BASE);
  await page.waitForSelector("#login:not(.hidden)");
  assert(await page.isHidden("#app"), "app must be hidden before login");
  const unauth = await page.evaluate(async () => (await fetch("/api/extract", { method: "POST", body: "x" })).status);
  assert.strictEqual(unauth, 401, "extract must refuse unauthenticated calls");
  await page.fill("#pw", "wrong");
  await page.click("#login-btn");
  await page.waitForFunction(() => document.getElementById("login-err").textContent.length > 0);
  assert.match(await page.textContent("#login-err"), /Incorrect/);
  await page.fill("#pw", "secret");
  await page.click("#login-btn");
  await page.waitForSelector("#app:not(.hidden)");
  const cookies = await ctx.cookies();
  const c = cookies.find((k) => k.name === "cardx_session");
  assert(c && c.httpOnly && c.sameSite === "Strict", "session cookie must be HttpOnly + SameSite=Strict");

  // --- upload + progress ---
  await page.setInputFiles("#file", PDF);
  assert.match(await page.textContent("#files-list"), /scan\.pdf/);
  assert.strictEqual(await page.isChecked("#locator"), true, "AI locator fallback is on by default");
  await page.click("#go");
  await page.waitForFunction(() => /Processing page \d+ of 2/.test(document.getElementById("status").textContent), null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById("status").textContent === "Done.", null, { timeout: 120000 });

  // --- results ---
  const nRows = await page.locator("#table tbody tr").count();
  assert.strictEqual(nRows, 14, "8 + 6 cards expected, got " + nRows);
  const title = await page.textContent("#summary-title");
  assert.match(title, /^14 cards from 2 pages/);
  const pagesText = await page.textContent("#pages-list");
  assert.match(pagesText, /Page 1: 8 cards detected/);
  assert.match(pagesText, /Page 2: 6 cards detected/);
  const headers = await page.locator("#table thead th").allTextContents();
  assert.deepStrictEqual(headers.slice(2), ["Source File","Name","Title","Company","Address","Email","Mobile","Phone","Fax","Website","Notes","QR Code / Link"]);
  assert(await page.locator("#table tbody tr.flag").count() >= 1, "the bad-email row must be highlighted");
  assert(await page.locator("#table tbody img").count() === 14, "every card has a thumbnail");
  assert.match(await page.locator("#table tbody tr").first().locator("td").nth(2).textContent(), /^scan\.pdf::page1 \[row1-col1\]$/);
  assert.match(await page.locator("#table tbody tr").nth(13).locator("td").nth(2).textContent(), /^scan\.pdf::page2 \[row3-col2\]$/);
  await page.screenshot({ path: OUT + "/results.png" });

  // --- inline edit, then export Excel ---
  const nameCell = page.locator("#table tbody tr").nth(1).locator("td").nth(3);   // idx, thumb, source, NAME
  await nameCell.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("EDITED NAME");
  const [dx] = await Promise.all([page.waitForEvent("download"), page.click("#export-xlsx")]);
  assert.match(dx.suggestedFilename(), /^business_cards_\d{4}-\d{2}-\d{2}\.xlsx$/);
  await dx.saveAs(OUT + "/export.xlsx");

  // --- CSV: plain by default, wrapped phones when the box is ticked ---
  const [dc] = await Promise.all([page.waitForEvent("download"), page.click("#export-csv")]);
  await dc.saveAs(OUT + "/export_plain.csv");
  const raw = fs.readFileSync(OUT + "/export_plain.csv");
  assert.strictEqual(raw.slice(0, 3).toString("hex"), "efbbbf", "CSV starts with a UTF-8 BOM");
  const text = raw.toString("utf8").replace(/^\uFEFF/, "");
  assert.strictEqual(text.trim().split("\r\n")[0], "Source File,Name,Title,Company,Address,Email,Mobile,Phone,Fax,Website,Notes,QR Code / Link");
  assert(text.includes("EDITED NAME") && text.includes("王小明") && text.includes("星辰科技有限公司"), "edits + non-Latin text exported");
  assert(text.includes(",+63 917 123 4567,") && !text.includes('="'), "plain CSV has no phone wrapper");
  assert(/CHECK: Email has no '@'/.test(text) && /last digit could be 3 or 8/.test(text), "validation + model notes exported");
  await page.check("#protect");
  const [dw] = await Promise.all([page.waitForEvent("download"), page.click("#export-csv")]);
  await dw.saveAs(OUT + "/export_wrapped.csv");
  assert(fs.readFileSync(OUT + "/export_wrapped.csv", "utf8").includes('"=""+63 917 123 4567"""'), "wrapped phones when ticked");

  // --- Outlook export: Outlook's own column names, edits carried over, nothing lost ---
  const [dox] = await Promise.all([page.waitForEvent("download"), page.click("#export-outlook")]);
  assert.match(dox.suggestedFilename(), /^outlook_contacts_\d{4}-\d{2}-\d{2}\.csv$/);
  await dox.saveAs(OUT + "/outlook.csv");
  const oraw = fs.readFileSync(OUT + "/outlook.csv");
  assert.strictEqual(oraw.slice(0, 3).toString("hex"), "efbbbf", "Outlook CSV starts with a UTF-8 BOM");
  const otext = oraw.toString("utf8").replace(/^\uFEFF/, "");
  const olines = otext.trim().split("\r\n");
  assert.strictEqual(olines[0], "First Name,Last Name,Title,Suffix,Company,Job Title,E-mail Address,E-mail 2 Address,E-mail 3 Address,Business Phone,Business Phone 2,Mobile Phone,Other Phone,Business Fax,Web Page,Business Street,Notes,Categories");
  assert(otext.includes("EDITED") && otext.includes("王小明") && otext.includes("星辰科技有限公司"), "edits + non-Latin text in Outlook file");
  assert(otext.includes("Business Cards") && otext.includes("Source: "), "category + provenance present");
  assert(!otext.includes("CHECK:"), "review flags are not exported as contact notes");
  assert(olines.length > 1, "at least one contact row");
  const msg = await page.textContent("#export-msg");
  assert(/Outlook file: \d+ contact/.test(msg), "export message shown: " + msg);

  // --- lightbox, start over ---
  await page.locator("#table tbody img").first().click();
  await page.waitForSelector("#lightbox[open]");
  await page.keyboard.press("Escape");
  await page.click("#reset");
  await page.waitForSelector("#results-panel.hidden", { state: "attached" });

  // --- the Claude account runs out of credit part-way: stop at once, keep results, resume with only the rest ---
  const FLAG = OUT + "/credit_flag";
  const requests = () => fs.readFileSync(OUT + "/api_requests.jsonl", "utf8").trim().split("\n").filter(Boolean).length;
  {
    await page.setInputFiles("#file", PDF);
    let extractCalls = 0;
    await page.route("**/api/extract", (route) => {            // page 1 goes through for real, page 2 gets "no credit"
      extractCalls++;
      if (extractCalls === 1) return route.continue();
      return route.fulfill({ status: 402, contentType: "application/json",
        body: JSON.stringify({ error: "Anthropic credit balance is too low (simulated)", stop: true }) });
    });
    await page.click("#go");
    await page.waitForFunction(() => /credit balance/i.test(document.getElementById("run-err").textContent), null, { timeout: 60000 });
    await page.waitForFunction(() => !document.getElementById("go").disabled);
    assert.strictEqual(extractCalls, 2, "no page is sent after the stop");
    assert.strictEqual(await page.locator("#table tbody tr").count(), 9, "8 cards of page 1 + 1 failed row for page 2");
    assert.match(await page.textContent("#run-err"), /Stopped at page 2.*1 page was not processed/);
    assert.strictEqual(await page.inputValue("#pages"), "2", "Pages box is filled with the unprocessed pages");
    assert(await page.isChecked("#append"), "results are kept when resuming");
    assert.match(await page.textContent("#usage"), /Claude API use so far: \d+ calls/);
    await page.unroute("**/api/extract");

    const before = requests();
    await page.click("#go");                                      // resumes with page 2 only
    await page.waitForFunction(() => document.getElementById("status").textContent === "Done.", null, { timeout: 120000 });
    assert.strictEqual(requests() - before >= 6, true, "the 6 cards of page 2 were read");
    assert.strictEqual(await page.locator("#table tbody tr").count(), 14, "page 1 kept, page 2 added, no duplicates");
    assert.strictEqual(await page.locator("#table tbody tr").filter({ hasText: "PAGE FAILED" }).count(), 0);
    const pagesAfter = await page.textContent("#pages-list");
    assert.match(pagesAfter, /Page 1: 8 cards detected/); assert.match(pagesAfter, /Page 2: 6 cards detected/);
    assert.match(await page.locator("#table tbody tr").nth(13).locator("td").nth(2).textContent(), /page2 \[row3-col2\]$/);

    // the real server path: Anthropic itself refuses with the credit-balance 400
    page.once("dialog", (d) => d.accept());
    await page.click("#reset");
    fs.writeFileSync(FLAG, "1");
    const base = requests();
    await page.setInputFiles("#file", PDF);
    await page.click("#go");
    await page.waitForFunction(() => /credit balance/i.test(document.getElementById("run-err").textContent), null, { timeout: 60000 });
    await page.waitForFunction(() => !document.getElementById("go").disabled);
    const used = requests() - base;
    assert(used >= 1 && used <= 8, "only the first page was attempted, and no card was retried: " + used + " requests");
    assert.match(await page.textContent("#run-err"), /Stopped at page 1.*2 pages were not processed/);
    assert.strictEqual(await page.inputValue("#pages"), "1-2");
    assert.match(await page.textContent("#run-err"), /console\.anthropic\.com/);
    fs.unlinkSync(FLAG);
    await page.click("#go");                                      // credit is back: both pages, nothing lost
    await page.waitForFunction(() => document.getElementById("status").textContent === "Done.", null, { timeout: 120000 });
    assert.strictEqual(await page.locator("#table tbody tr").count(), 14);
    assert.strictEqual(await page.locator("#table tbody tr").filter({ hasText: "PAGE FAILED" }).count(), 0);
    // an invalid Pages entry is refused before anything is sent
    page.once("dialog", (d) => d.accept());
    await page.click("#reset");
    await page.setInputFiles("#file", PDF);
    await page.fill("#pages", "abc");
    const n0 = requests();
    await page.click("#go");
    assert.match(await page.textContent("#run-err"), /not a page number/);
    await page.fill("#pages", "9");
    await page.click("#go");
    await page.waitForFunction(() => /No page matches/.test(document.getElementById("run-err").textContent));
    assert.strictEqual(requests(), n0, "nothing was sent");
  }

  // --- logout ---
  await page.click("#logout");
  await page.waitForSelector("#login:not(.hidden)");
  const after = await page.evaluate(async () => (await (await fetch("/api/auth")).json()).authenticated);
  assert.strictEqual(after, false);

  assert.deepStrictEqual(errors, [], "no uncaught page errors");
  await browser.close();
  console.log("UI E2E PASSED");
})().catch((e) => { console.error("UI E2E FAILED:", e.message); process.exit(1); });
