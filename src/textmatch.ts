/**
 * Finding a quote inside a source's text, and saying exactly how it differs when it isn't
 * word for word. Used by check_sources. Pure functions: no network, linear in the text size.
 */

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201D", ldquo: "\u201C",
  mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", laquo: "\u00AB", raquo: "\u00BB", shy: "", eacute: "é", egrave: "è", agrave: "à",
  aacute: "á", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", ccedil: "ç", auml: "ä", ouml: "ö", uuml: "ü", szlig: "ß", ecirc: "ê", ocirc: "ô",
};

const SKIP_TAGS = new Set(["script", "style", "noscript", "svg", "template"]);
const BLOCK_TAGS = new Set(["p", "div", "li", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "td", "th", "section", "article", "header", "footer", "blockquote", "pre", "dt", "dd", "title", "ul", "ol", "table", "figcaption"]);

function decodeEntities(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/gi, (all, hex: string, dec: string, name: string) => {
    if (name) return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? all;
    const c = hex ? parseInt(hex, 16) : Number(dec);
    return c > 31 && c < 0x10ffff && !(c >= 0xd800 && c <= 0xdfff) ? String.fromCodePoint(c) : " ";
  });
}

/** Readable text of an HTML page. One pass over the input, so a hostile page can't make it slow. */
export function htmlToText(html: string): string {
  const lower = html.toLowerCase();
  const out: string[] = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      out.push(html.slice(i));
      break;
    }
    out.push(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    const m = /^<\/?([a-z][a-z0-9]*)/.exec(lower.slice(lt, lt + 20));
    if (!m) {
      out.push("<");
      i = lt + 1;
      continue;
    }
    const gt = html.indexOf(">", lt);
    if (gt < 0) break;
    i = gt + 1;
    const tag = m[1]!;
    if (SKIP_TAGS.has(tag) && lower[lt + 1] !== "/" && html[gt - 1] !== "/") {
      const close = lower.indexOf(`</${tag}`, i);
      if (close < 0) break;
      const end = html.indexOf(">", close);
      if (end < 0) break;
      i = end + 1;
      out.push(" ");
    } else if (BLOCK_TAGS.has(tag)) out.push("\n");
  }
  return decodeEntities(out.join(""));
}

export interface Tokens {
  words: string[];
  /** Start and end of each word in the original text. */
  start: number[];
  end: number[];
}

/** Words for comparison: case, accents, punctuation, quote styles, the long s and line-end hyphens don't count. */
export function tokenize(text: string): Tokens {
  const t: Tokens = { words: [], start: [], end: [] };
  for (const m of text.matchAll(/[\p{L}\p{N}\p{M}]+(?:(?:['\u2019\u02BC\u00AD]|-[ \t]{0,3}\r?\n[ \t]{0,20})[\p{L}\p{N}\p{M}]+)*/gu)) {
    const w = m[0]
      .replace(/ſ/g, "s")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\p{L}\p{N}\p{M}]/gu, "");
    if (!w) continue;
    t.words.push(w);
    t.start.push(m.index);
    t.end.push(m.index + m[0].length);
  }
  return t;
}

export interface Difference {
  /** Words in the draft's quote, empty when the source has words the draft left out. */
  draft: string;
  /** Words in the source, empty when the draft added words. */
  source: string;
}

export interface QuoteFind {
  /** exact: word for word. close: nearly, see differences. none: not there. */
  match: "exact" | "close" | "none";
  passage: string;
  differences: Difference[];
}

const NONE: QuoteFind = { match: "none", passage: "", differences: [] };

/** Scans misread a letter or two: "univerfally" for "universally". Short words must match exactly. */
function sameWord(a: string, b: string, scan: boolean): boolean {
  if (a === b) return true;
  if (!scan || a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  const allowed = Math.max(a.length, b.length) >= 8 ? 2 : 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]! <= allowed;
}

/** Longest common word sequence between the quote and a window of the source, as aligned index pairs. */
function align(q: string[], s: string[], scan: boolean): [number, number][] {
  const w = s.length + 1;
  const eq = q.map((a) => s.map((b) => sameWord(a, b, scan)));
  const L = new Uint16Array((q.length + 1) * w);
  for (let i = q.length - 1; i >= 0; i--)
    for (let j = s.length - 1; j >= 0; j--) L[i * w + j] = eq[i]![j] ? L[(i + 1) * w + j + 1]! + 1 : Math.max(L[(i + 1) * w + j]!, L[i * w + j + 1]!);
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < q.length && j < s.length; ) {
    if (eq[i]![j] && L[i * w + j] === L[(i + 1) * w + j + 1]! + 1) pairs.push([i++, j++]);
    else if (L[(i + 1) * w + j]! >= L[i * w + j + 1]!) i++;
    else j++;
  }
  // The first match of a common word can be far too early ("a truth ... a single man"), which would
  // report the words between as left out. Move each match as close to the next one as it can go.
  for (let k = pairs.length - 2; k >= 0; k--) {
    for (let j = pairs[k + 1]![1] - 1; j > pairs[k]![1]; j--) {
      if (eq[pairs[k]![0]]![j]) {
        pairs[k]![1] = j;
        break;
      }
    }
  }
  return pairs;
}

interface Hit {
  match: "exact" | "close";
  from: number; // first word in the source
  to: number; // last word in the source
  differences: Difference[];
}

function findSegment(q: Tokens, src: Tokens, joined: { text: string; at: number[] }, after: number, scan: boolean): Hit | null {
  const n = q.words.length;
  // Word for word, ignoring where spaces fall (scans and inline tags split words). It must start at a word.
  const needle = q.words.join("");
  for (let p = joined.text.indexOf(needle, joined.at[after] ?? 0); p >= 0; p = joined.text.indexOf(needle, p + 1)) {
    const from = wordAt(joined.at, p);
    const to = wordAt(joined.at, p + needle.length - 1);
    if (joined.at[from] === p && (to + 1 >= joined.at.length || joined.at[to + 1] === p + needle.length)) return { match: "exact", from, to, differences: [] };
  }
  if (n < 5) return null;
  // The window of the source that shares the most words with the quote.
  const size = Math.ceil(n * 1.25) + 1;
  const need = new Map<string, number>();
  for (const w of q.words) need.set(w, (need.get(w) ?? 0) + 1);
  const have = new Map<string, number>();
  let shared = 0;
  let best = 0;
  let bestAt = -1;
  for (let i = after; i < src.words.length; i++) {
    const w = src.words[i]!;
    if (need.has(w)) {
      const h = (have.get(w) ?? 0) + 1;
      have.set(w, h);
      if (h <= need.get(w)!) shared++;
    }
    const out = i - size;
    if (out >= after) {
      const o = src.words[out]!;
      if (need.has(o)) {
        const h = have.get(o)!;
        have.set(o, h - 1);
        if (h <= need.get(o)!) shared--;
      }
    }
    if (shared > best) {
      best = shared;
      bestAt = i;
    }
  }
  if (bestAt < 0 || best < n * 0.5) return null;
  const lo = Math.max(after, bestAt - size - Math.ceil(n / 4));
  const hi = Math.min(src.words.length, bestAt + Math.ceil(n / 4) + 2);
  const win = src.words.slice(lo, hi);
  const pairs = align(q.words, win, scan);
  if (pairs.length < Math.ceil(n * (n < 8 ? 0.8 : 0.7))) return null;
  const first = pairs[0]!;
  const last = pairs[pairs.length - 1]!;
  if (last[1] - first[1] + 1 > n * 1.6 + 2) return null;
  const differences: Difference[] = [];
  let qi = 0;
  let si = first[1];
  for (const [a, b] of [...pairs, [n, last[1] + 1] as [number, number]]) {
    if (a > qi || b > si) differences.push({ draft: q.words.slice(qi, a).join(" "), source: win.slice(si, b).join(" ") });
    qi = a + 1;
    si = b + 1;
  }
  return { match: differences.length ? "close" : "exact", from: lo + first[1], to: lo + last[1], differences };
}

/** Index of the word that holds a character of the joined text. */
function wordAt(at: number[], p: number): number {
  let lo = 0;
  let hi = at.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (at[mid]! <= p) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The parts of a quote between "...", "…" and editor's insertions in [brackets]. */
export function quoteSegments(quote: string): string[] {
  return quote
    .replace(/\[(\p{L})\](?=\p{L})/gu, "$1") // "[T]he": only the capital was changed
    .split(/\[[^\]]{0,80}\]|\u2026|\.(?:\s?\.){2,}/)
    .map((s) => s.trim())
    .filter((s) => tokenize(s).words.length > 0);
}

/**
 * Look for a quote in a source's text. Parts around an ellipsis must appear in order.
 * scan: the text comes from a scanned book, so a letter or two misread per word is allowed.
 */
export function findQuote(text: string, quote: string, scan = false): QuoteFind {
  const segments = quoteSegments(quote).map(tokenize);
  if (!segments.length) return NONE;
  const src = tokenize(text);
  if (!src.words.length) return NONE;
  const at: number[] = [];
  let len = 0;
  for (const w of src.words) {
    at.push(len);
    len += w.length;
  }
  const joined = { text: src.words.join(""), at };
  const hits: Hit[] = [];
  let after = 0;
  for (const seg of segments) {
    const hit = findSegment(seg, src, joined, after, scan);
    if (!hit) return NONE;
    hits.push(hit);
    after = hit.to + 1;
  }
  const passage = hits
    .map((h) => text.slice(Math.max(0, src.start[h.from]! - 60), Math.min(text.length, src.end[h.to]! + 60)).replace(/\s+/g, " ").trim())
    .join(" […] ");
  return { match: hits.every((h) => h.match === "exact") ? "exact" : "close", passage, differences: hits.flatMap((h) => h.differences).slice(0, 12) };
}

/** How alike two titles are, 0 to 1. A title without its subtitle counts as the same. */
export function titleSimilarity(a: string, b: string): number {
  const clean = (s: string) => tokenize(s).words.filter((w, i, all) => !(i === 0 && all.length > 1 && ["the", "a", "an"].includes(w)) && !(i > 0 && i === all.length - 1 && /^1[4-9]\d\d$|^20\d\d$/.test(w)));
  const x = clean(a);
  const y = clean(b);
  if (!x.length || !y.length) return 0;
  const [short, long, longText] = x.length <= y.length ? [x, y, b] : [y, x, a];
  if (short.every((w, i) => w === long[i])) {
    if (short.length === long.length) return 1;
    const head = clean(longText.split(/[:;(]|\s[-\u2013\u2014]\s/)[0]!);
    if (head.length === short.length || short.length >= 4) return 0.95;
  }
  return align(x.slice(0, 60), y.slice(0, 60), false).length / Math.max(x.length, y.length);
}
