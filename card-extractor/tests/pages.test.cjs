// Unit tests for public/pages.js (the "Pages" box). Run: node tests/pages.test.cjs
// Loaded with new Function because the parent package.json sets "type":"module".
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const m = { exports: {} };
new Function("module", fs.readFileSync(path.join(__dirname, "..", "public", "pages.js"), "utf8"))(m);
const P = m.exports;

assert.deepStrictEqual(P.parse(""), { all: true });
assert.deepStrictEqual(P.parse("   "), { all: true });
assert.deepStrictEqual(P.parse("7-8"), { ranges: [[7, 8]] });
assert.deepStrictEqual(P.parse("7 - 8"), { ranges: [[7, 8]] });
assert.deepStrictEqual(P.parse("1,3,5-6"), { ranges: [[1, 1], [3, 3], [5, 6]] });
assert.deepStrictEqual(P.parse("1, 3 ; 5–6"), { ranges: [[1, 1], [3, 3], [5, 6]] });   // spaces, semicolon, en dash
assert.deepStrictEqual(P.parse("4-"), { ranges: [[4, Infinity]] });
for (const bad of ["abc", "0", "5-3", "1.5", "-2", "7-8-9"]) assert(P.parse(bad).error, "should reject " + bad);

const sel = P.parse("2,5-6,9-");
assert.deepStrictEqual([1, 2, 3, 5, 6, 7, 9, 40].filter((p) => P.includes(sel, p)), [2, 5, 6, 9, 40]);
assert(P.includes({ all: true }, 123));

assert.strictEqual(P.compress([7, 8]), "7-8");
assert.strictEqual(P.compress([12, 7, 8, 9, 7]), "7-9,12");
assert.strictEqual(P.compress([3]), "3");
assert.strictEqual(P.compress([]), "");
console.log("pages unit tests passed");
