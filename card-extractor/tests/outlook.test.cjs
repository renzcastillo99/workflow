// Unit tests for the Outlook export (plain Node, no dependencies):  node tests/outlook.test.cjs
const assert = require("assert");
const fs = require("fs"), path = require("path");
// public/ sits under a "type":"module" package, so require() would treat the file as ESM: load it by hand.
const mod = { exports: {} };
new Function("module", fs.readFileSync(path.join(__dirname, "../public/outlook.js"), "utf8"))(mod);
const O = mod.exports;

const n = (s) => { const p = O.parseName(s); return [p.title, p.first, p.last, p.suffix]; };

// name parsing
assert.deepStrictEqual(n("Maria Santos"), ["", "Maria", "Santos", ""]);
assert.deepStrictEqual(n("John Q. Public"), ["", "John Q.", "Public", ""]);
assert.deepStrictEqual(n("Song, Jongho (Jay)"), ["", "Jongho (Jay)", "Song", ""]);          // "Last, First" as on the old file
assert.deepStrictEqual(n("Didier WYNROCX"), ["", "Didier", "WYNROCX", ""]);
assert.deepStrictEqual(n("Dr. Luis de la Cruz Jr."), ["Dr.", "Luis", "de la Cruz", "Jr."]);
assert.deepStrictEqual(n("Engr. Enrico R. Benipayo"), ["Engr.", "Enrico R.", "Benipayo", ""]);
assert.deepStrictEqual(n("Smith, John, Jr."), ["", "John", "Smith", "Jr."]);
assert.deepStrictEqual(n("John Smith, PhD"), ["", "John", "Smith", "PhD"]);
assert.deepStrictEqual(n("Madonna"), ["", "Madonna", "", ""]);                              // single name
assert.deepStrictEqual(n("王小明"), ["", "", "王小明", ""]);                                 // CJK: kept whole
assert.deepStrictEqual(n("田中 太郎"), ["", "太郎", "田中", ""]);
assert.deepStrictEqual(n(""), ["", "", "", ""]);
const bi = O.parseName("王小明 | Wang Xiaoming");
assert.deepStrictEqual([bi.first, bi.last, bi.other], ["", "王小明", ["Wang Xiaoming"]]);

// record mapping
const base = { card: 1, page: 1, source_file: "scan.pdf::page1 [row1-col2]", name: "Fauzan Kurniawan", title: "Business Development Head",
  company: "Astra Infra", address: "Menara Astra, 11th Floor\nJl. Jenderal Sudirman Kav. 5-6", email: "a@x.com, b@x.com | c@x.com | d@x.com",
  mobile: "+62 821 1080 5138 | +62 811 000 111 | +62 800 000 000", phone: "+62 21 5082 1982; +62 21 5082 1983", fax: "+62 21 5082 1920",
  website: "www.astrainfra.co.id", qr: "https://x.example/c", notes: "EXTRA: WeChat fk_astra | CHECK: Phone has too few digits" };
const rec = O.toOutlookRecord(base);
assert.strictEqual(rec["First Name"], "Fauzan"); assert.strictEqual(rec["Last Name"], "Kurniawan");
assert.strictEqual(rec["Job Title"], "Business Development Head"); assert.strictEqual(rec["Company"], "Astra Infra");
assert.deepStrictEqual([rec["E-mail Address"], rec["E-mail 2 Address"], rec["E-mail 3 Address"]], ["a@x.com", "b@x.com", "c@x.com"]);
assert.deepStrictEqual([rec["Business Phone"], rec["Business Phone 2"]], ["+62 21 5082 1982", "+62 21 5082 1983"]);
assert.deepStrictEqual([rec["Mobile Phone"], rec["Other Phone"]], ["+62 821 1080 5138", "+62 811 000 111"]);
assert.strictEqual(rec["Business Fax"], "+62 21 5082 1920"); assert.strictEqual(rec["Web Page"], "www.astrainfra.co.id");
assert.strictEqual(rec["Business Street"], "Menara Astra, 11th Floor, Jl. Jenderal Sudirman Kav. 5-6");
assert.strictEqual(rec["Categories"], "Business Cards");
// nothing is lost: overflow values land in Notes, review flags do not, provenance does
assert(rec["Notes"].includes("EXTRA: WeChat fk_astra") && rec["Notes"].includes("More emails: d@x.com")
  && rec["Notes"].includes("More mobiles: +62 800 000 000") && rec["Notes"].includes("QR code: https://x.example/c")
  && rec["Notes"].includes("Source: scan.pdf::page1 [row1-col2]"));
assert(!rec["Notes"].includes("CHECK:"));

// an email without "@" must not become an Outlook address
const bad = O.toOutlookRecord({ ...base, email: "a.tanakasakura-sys.example" });
assert.strictEqual(bad["E-mail Address"], "");
assert(bad["Notes"].includes("Unverified email (no @, check card): a.tanakasakura-sys.example"));

// rows with no contact data are skipped, not exported as empty contacts
const failed = { card: 2, name: "", company: "", email: "", mobile: "", phone: "", website: "", notes: "EXTRACTION FAILED: timeout" };
const pageFail = { card: 0, name: "", notes: "PAGE FAILED: too big" };
assert.strictEqual(O.toOutlookRecord(failed), null); assert.strictEqual(O.toOutlookRecord(pageFail), null);
const out = O.buildCsv([base, failed, pageFail, { ...base, name: "王小明", company: "星辰科技有限公司" }]);
assert.deepStrictEqual([out.exported, out.skipped], [2, 2]);
const lines = out.csv.replace(/^﻿/, "").trim().split("\r\n");
assert.strictEqual(lines[0], O.HEADERS.join(",")); assert.strictEqual(lines.length, 3);
assert(out.csv.startsWith("﻿") && out.csv.includes("王小明") && out.csv.includes("星辰科技有限公司"));
// joined address lines: no doubled commas, label lines keep a plain space
assert.strictEqual(O.flattenAddress("58-2, Jalan PJU 8/5B, Bandar Damansara Perdana,\n47820 Petaling Jaya"),
  "58-2, Jalan PJU 8/5B, Bandar Damansara Perdana, 47820 Petaling Jaya");
assert.strictEqual(O.flattenAddress("HEAD OFFICE:\nENZO Building\r\n\n399 Sen. Gil Puyat Avenue"),
  "HEAD OFFICE: ENZO Building, 399 Sen. Gil Puyat Avenue");
assert.strictEqual(O.flattenAddress("Line one\nLine two"), "Line one, Line two");
assert.strictEqual(O.flattenAddress(""), ""); assert.strictEqual(O.flattenAddress(undefined), "");
assert.strictEqual(O.toOutlookRecord({ ...base, address: "Ayala Plaza,\nAyala Avenue" })["Business Street"], "Ayala Plaza, Ayala Avenue");
// a credential after a full name is a suffix, not a given name
const nm = (n) => { const o = O.parseName(n); return [o.first, o.last, o.suffix]; };
assert.deepStrictEqual(nm("KIMBERLY CHONG, GreenRE AP"), ["KIMBERLY", "CHONG", "GreenRE AP"]);
assert.deepStrictEqual(nm("John Smith, CPA"), ["John", "Smith", "CPA"]);
assert.deepStrictEqual(nm("Rizal, Jose"), ["Jose", "Rizal", ""]);           // real "Last, First" still works
assert.deepStrictEqual(nm("dela Cruz, Juan"), ["Juan", "dela Cruz", ""]);
assert.deepStrictEqual(nm("Smith Jr., John"), ["John", "Smith Jr.", ""]);
console.log("outlook unit tests passed");
