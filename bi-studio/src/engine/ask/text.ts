/** Tiny text toolkit for the question parser: tokens, light stemming, typo-tolerant comparison. */

export interface Tok {
  /** Lower-case, accent-free word. */
  w: string;
  /** Stem: plural/"-ies" folded so "regions" matches "Region". */
  s: string;
}

const strip = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

export function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(xes|ches|shes|sses)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

/** Words, numbers, `%` and `&` — the same tokenizer is used for questions and for data values. */
export function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  for (const m of strip(text).matchAll(/[a-z0-9]+|%|&/g)) out.push({ w: m[0], s: stem(m[0]) });
  return out;
}

export const stems = (text: string): string[] => tokenize(text).map((t) => t.s);

/** Edit distance where swapping two neighbouring letters ("regoin") counts as one slip. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let pp: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2] + 1);
      cur[j] = v;
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    pp = prev;
    prev = cur;
  }
  return prev[b.length];
}

/** Is `typed` a plausible misspelling of `known`? Conservative: same first letter, small distance, long enough. */
export function looksLike(typed: string, known: string): boolean {
  if (typed === known) return true;
  if (typed.length < 6 || known.length < 6 || typed[0] !== known[0]) return false;
  return editDistance(typed, known, typed.length >= 10 ? 2 : 1) <= (typed.length >= 10 ? 2 : 1);
}

/** Join stems into a lookup key. */
export const keyOfStems = (s: string[]): string => s.join(' ');

export const STOP = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'for', 'to', 'by', 'per', 'and', 'or', 'is', 'are', 'was', 'were', 'what', 'which', 'who', 'how', 'me', 'my', 'we',
  'our', 'show', 'give', 'tell', 'with', 'from', 'at', 'as', 'do', 'does', 'did', 'it', 'its', 'this', 'that', 'there', 'be', 'can', 'you', 'i', 'all',
  'please', 'than', 'then', 'has', 'have', 'had', 'get', 'across', 'each', 'every', 'about',
]);
