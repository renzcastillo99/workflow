/* Page selection ("7-8", "1,3,5-6", "4-") so a failed or skipped page can be re-run without paying for the
 * pages that already worked. Pure functions, no DOM: unit-tested in Node (tests/pages.test.cjs). */
(function (root) {
  "use strict";

  /** "" -> { all: true }; "1,3,5-6" -> { ranges: [[1,1],[3,3],[5,6]] }; "4-" is open-ended; bad input -> { error } */
  function parse(text) {
    const t = String(text || "").replace(/\s*[-–—]\s*/g, "-").trim();
    if (!t) return { all: true };
    const ranges = [];
    for (const part of t.split(/[,;\s]+/).filter(Boolean)) {
      const m = /^(\d+)(?:-(\d*))?$/.exec(part);
      if (!m) return { error: `"${part}" is not a page number or range. Use for example 7-8 or 1,3,5-6.` };
      const a = Number(m[1]);
      const b = m[2] === undefined ? a : (m[2] === "" ? Infinity : Number(m[2]));
      if (a < 1 || b < a) return { error: `"${part}" is not a valid page range.` };
      ranges.push([a, b]);
    }
    return { ranges };
  }

  const includes = (sel, page) => !!sel.all || sel.ranges.some(([a, b]) => page >= a && page <= b);

  /** [7, 8, 9, 12] -> "7-9,12" */
  function compress(pages) {
    const p = [...new Set(pages)].sort((x, y) => x - y);
    const out = [];
    for (let i = 0; i < p.length;) {
      let j = i;
      while (j + 1 < p.length && p[j + 1] === p[j] + 1) j++;
      out.push(j > i ? `${p[i]}-${p[j]}` : String(p[i]));
      i = j + 1;
    }
    return out.join(",");
  }

  const api = { parse, includes, compress };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PageRange = api;
})(typeof window !== "undefined" ? window : globalThis);
