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
  assert.deepStrictEqual(headers.slice(2), ["Source File","Name","Title","Company","Address","Email","Mobile","Phone","Fax","Website","QR Code / Link","Notes"]);
  assert(await page.locator("#table tbody tr.flag").count() >= 1, "the bad-email row must be highlighted");
  assert(await page.locator("#table tbody img").count() === 14, "every card has a thumbnail");
  await page.screenshot({ path: OUT + "/results.png" });

  // --- inline edit, then export ---
  const nameCell = page.locator("#table tbody tr").nth(1).locator("td").nth(3);   // idx, thumb, source, NAME
  await nameCell.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("EDITED NAME");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export")]);
  const file = OUT + "/export.csv";
  await dl.saveAs(file);
  const raw = fs.readFileSync(file);
  assert.strictEqual(raw.slice(0, 3).toString("hex"), "efbbbf", "CSV starts with a UTF-8 BOM");
  const text = raw.toString("utf8").replace(/^﻿/, "");
  const lines = text.trim().split("\r\n");
  assert.strictEqual(lines[0], "Source File,Name,Title,Company,Address,Email,Mobile,Phone,Fax,Website,QR Code / Link,Notes");
  assert(text.includes("EDITED NAME"), "edits must be exported");
  assert(text.includes("王小明") && text.includes("星辰科技有限公司"), "non-Latin text preserved");
  assert(text.includes('"=""+63 917 123 4567"""'), "phone protected for Excel by default");
  assert(/CHECK: Email has no '@'/.test(text), "validation note exported");
  assert(/last digit could be 3 or 8/.test(text), "model note exported");

  // plain export (protect off)
  await page.uncheck("#protect");
  const [dl2] = await Promise.all([page.waitForEvent("download"), page.click("#export")]);
  await dl2.saveAs(OUT + "/export_plain.csv");
  const plain = fs.readFileSync(OUT + "/export_plain.csv", "utf8");
  assert(plain.includes(",+63 917 123 4567,") && !plain.includes('="'), "plain phone export has no wrapper");

  // --- lightbox, start over ---
  await page.locator("#table tbody img").first().click();
  await page.waitForSelector("#lightbox[open]");
  await page.keyboard.press("Escape");
  await page.click("#reset");
  await page.waitForSelector("#results-panel.hidden", { state: "attached" });

  // --- logout ---
  await page.click("#logout");
  await page.waitForSelector("#login:not(.hidden)");
  const after = await page.evaluate(async () => (await (await fetch("/api/auth")).json()).authenticated);
  assert.strictEqual(after, false);

  assert.deepStrictEqual(errors, [], "no uncaught page errors");
  await browser.close();
  console.log("UI E2E PASSED");
})().catch((e) => { console.error("UI E2E FAILED:", e.message); process.exit(1); });
