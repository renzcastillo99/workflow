/* Outlook-ready contact export.
 *
 * Turns the reviewed table rows into a CSV that uses Outlook's standard contact column names, so the
 * Outlook import wizard maps every field automatically. Pure functions, no DOM: unit-tested in Node
 * (tests/outlook.test.cjs) and used in the page as window.OutlookExport.
 */
(function (root) {
  "use strict";

  const HEADERS = [
    "First Name", "Last Name", "Title", "Suffix", "Company", "Job Title",
    "E-mail Address", "E-mail 2 Address", "E-mail 3 Address",
    "Business Phone", "Business Phone 2", "Mobile Phone", "Other Phone", "Business Fax",
    "Web Page", "Business Street", "Notes", "Categories",
  ];
  const CATEGORY = "Business Cards";

  const PREFIXES = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "prof", "engr", "eng", "ing", "ir", "ar",
    "atty", "hon", "rev", "capt", "col", "gen", "maj", "lt", "sgt", "sir", "dato", "datuk"]);
  const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "phd", "md", "mba", "cpa", "pmp", "esq", "cfa", "msc", "mph", "dba"]);
  const PARTICLES = new Set(["de", "del", "della", "dela", "van", "von", "der", "den", "bin", "binti", "bte", "binte",
    "al", "el", "la", "le", "di", "da", "dos", "das", "du", "ter", "ten"]);
  const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

  const strip = (t) => t.replace(/[.,]+$/g, "").toLowerCase();
  const isPrefix = (t) => PREFIXES.has(strip(t));
  const isSuffix = (t) => SUFFIXES.has(strip(t));

  /** Join address lines with ", " without doubling punctuation: a line that already ends in a comma
   *  ("Perdana,") gets no second one, and a label line ("HEAD OFFICE:") is followed by a space only. */
  function flattenAddress(raw) {
    const lines = String(raw || "").split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean);
    let out = "";
    lines.forEach((line, i) => {
      if (i === 0) { out = line; return; }
      out += /[:;,]$/.test(out) ? " " + line : ", " + line;
    });
    return out;
  }

  /** Split "First Last", "Last, First", "Dr. First M. Last Jr." and CJK names into Outlook parts. */
  function parseName(raw) {
    const out = { title: "", first: "", last: "", suffix: "", other: [] };
    const segments = String(raw || "").split("|").map((s) => s.trim()).filter(Boolean);
    if (!segments.length) return out;
    // several scripts/spellings on one card: use the first for the name fields, keep the rest in Notes
    let name = segments[0].replace(/\s+/g, " ");
    out.other = segments.slice(1);

    if (CJK.test(name) && !/[A-Za-z]/.test(name)) {      // surname/given-name split is not reliable: keep whole
      const parts = name.split(" ");
      if (parts.length === 2) { out.last = parts[0]; out.first = parts[1]; } else out.last = name;
      return out;
    }

    let tokens;
    let commaParts = name.split(",").map((s) => s.trim()).filter(Boolean);
    let credential = "";
    if (commaParts.length >= 2) {
      // "Last, First" only when what precedes the comma is a single surname ("Rizal", "dela Cruz").
      // After a full name ("John Smith, CPA", "KIMBERLY CHONG, GreenRE AP") the tail is a credential.
      const before = commaParts[0].split(" ");
      while (before.length > 1 && isSuffix(before[before.length - 1])) before.pop();
      const surnameLike = before.length === 1 || before.slice(0, -1).every((t) => PARTICLES.has(t.toLowerCase()));
      if (!surnameLike) {
        credential = commaParts.slice(1).join(", ");
        name = commaParts[0];
        commaParts = [name];
      }
    }
    if (commaParts.length >= 2 && !commaParts[1].split(" ").every(isSuffix)) {
      // "Last, First [, Suffix]"
      const lastPart = commaParts[0];
      const rest = commaParts.slice(1);
      let givenTokens = rest[0].split(" ");
      const extra = rest.slice(1).join(" ").split(" ").filter(isSuffix);
      while (givenTokens.length > 1 && isPrefix(givenTokens[0]) && !out.title) out.title = givenTokens.shift();
      out.last = lastPart;
      out.first = givenTokens.join(" ");
      out.suffix = extra.join(" ");
      return out;
    }
    tokens = name.replace(/,/g, " ").split(" ").filter(Boolean);

    while (tokens.length > 1 && isPrefix(tokens[0]) && !out.title) out.title = tokens.shift();
    const suffixes = [];
    while (tokens.length > 1 && isSuffix(tokens[tokens.length - 1])) suffixes.unshift(tokens.pop());
    out.suffix = suffixes.concat(credential ? [credential] : []).join(" ");

    if (tokens.length === 1) { out.first = tokens[0]; return out; }
    let cut = tokens.length - 1;                          // last token is the surname...
    while (cut > 1 && PARTICLES.has(tokens[cut - 1].toLowerCase())) cut--;   // ...plus particles ("de la Cruz")
    out.first = tokens.slice(0, cut).join(" ");
    out.last = tokens.slice(cut).join(" ");
    return out;
  }

  const splitOn = (value, re) => String(value || "").split(re).map((s) => s.trim()).filter(Boolean);
  const splitEmails = (v) => splitOn(v, /[\s,;|]+/);
  const splitPhones = (v) => splitOn(v, /\s*[|;,]\s*/);
  const splitWeb = (v) => splitOn(v, /[\s,;|]+/);

  // Review flags added by the app are not contact information; keep them out of Outlook.
  const FLAG = /^(CHECK:|EXTRACTION FAILED|PAGE FAILED|NO CARDS DETECTED|Crop is |Low-resolution crop|Card boundaries not detected)/;
  function contactNotes(notes) {
    return String(notes || "").split(" | ").map((s) => s.trim()).filter((s) => s && !FLAG.test(s));
  }

  /** Convert one table row into an Outlook record (object keyed by HEADERS), or null if it has no contact data. */
  function toOutlookRecord(r) {
    const allEmails = splitEmails(r.email);
    const emails = allEmails.filter((e) => e.includes("@")), badEmails = allEmails.filter((e) => !e.includes("@"));
    const phones = splitPhones(r.phone), mobiles = splitPhones(r.mobile);
    const faxes = splitPhones(r.fax), webs = splitWeb(r.website);
    const hasData = [r.name, r.company, r.email, r.mobile, r.phone, r.website].some((v) => String(v || "").trim());
    if (!hasData || /^(PAGE FAILED|NO CARDS DETECTED)/.test(r.notes || "") || !(r.card > 0)) return null;

    const n = parseName(r.name);
    const notes = contactNotes(r.notes);
    if (n.other.length) notes.push("Also printed as: " + n.other.join(" / "));
    // a value with no "@" is a likely misread: never let it become a live Outlook address
    if (badEmails.length) notes.push("Unverified email (no @, check card): " + badEmails.join(", "));
    if (emails.length > 3) notes.push("More emails: " + emails.slice(3).join(", "));
    if (phones.length > 2) notes.push("More phones: " + phones.slice(2).join(", "));
    if (mobiles.length > 2) notes.push("More mobiles: " + mobiles.slice(2).join(", "));
    if (faxes.length > 1) notes.push("More faxes: " + faxes.slice(1).join(", "));
    if (webs.length > 1) notes.push("More websites: " + webs.slice(1).join(", "));
    if (r.qr) notes.push("QR code: " + r.qr);
    if (r.source_file) notes.push("Source: " + r.source_file);

    return {
      "First Name": n.first, "Last Name": n.last, "Title": n.title, "Suffix": n.suffix,
      "Company": r.company || "", "Job Title": r.title || "",
      "E-mail Address": emails[0] || "", "E-mail 2 Address": emails[1] || "", "E-mail 3 Address": emails[2] || "",
      "Business Phone": phones[0] || "", "Business Phone 2": phones[1] || "",
      "Mobile Phone": mobiles[0] || "", "Other Phone": mobiles[1] || "", "Business Fax": faxes[0] || "",
      "Web Page": webs[0] || "",
      "Business Street": flattenAddress(r.address),
      "Notes": notes.join(" | "), "Categories": CATEGORY,
    };
  }

  const cell = (v) => { v = String(v ?? ""); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

  /** Build the CSV text (UTF-8 with BOM). Returns { csv, exported, skipped }. */
  function buildCsv(rows) {
    const records = rows.map(toOutlookRecord);
    const kept = records.filter(Boolean);
    const lines = [HEADERS.map(cell).join(",")];
    kept.forEach((rec) => lines.push(HEADERS.map((h) => cell(rec[h])).join(",")));
    return { csv: "﻿" + lines.join("\r\n") + "\r\n", exported: kept.length, skipped: records.length - kept.length };
  }

  const api = { HEADERS, CATEGORY, parseName, flattenAddress, toOutlookRecord, buildCsv };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.OutlookExport = api;
})(typeof window !== "undefined" ? window : globalThis);
