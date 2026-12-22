import { cleanText, stripHtml } from "./sanitize.js";

/** Turn an archived page into short, clean text lines suitable for a line diff. */
export function pageToLines(body: string, contentType: string, maxLines = 5000): string[] {
  const isHtml = /html|xml/i.test(contentType) || /^\s*<(!doctype|html|head|body)/i.test(body);
  let text = body;
  if (isHtml) {
    text = text
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(noscript|svg|template)[\s\S]*?<\/\1>/gi, " ")
      // block-level ends become line breaks so the diff follows the page's structure
      .replace(/<\/(p|div|li|h[1-6]|tr|td|th|section|article|header|footer|blockquote|pre|dt|dd|title|option)>/gi, "\n")
      .replace(/<(br|hr)\s*\/?>/gi, "\n");
    text = stripHtml(text).replace(/&#(\d+);/g, (_, n) => {
      const c = Number(n);
      return c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : " ";
    });
  }
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanText(raw, 500);
    if (line) out.push(line);
    if (out.length >= maxLines) break;
  }
  return out;
}

export function pageTitle(body: string): string {
  const m = /<title[^>]*>([\s\S]{0,500}?)<\/title>/i.exec(body);
  return m ? cleanText(m[1], 200) : "";
}

export interface LineChange {
  op: "added" | "removed";
  line: number; // 1-based line number in the old (removed) or new (added) text
  text: string;
}

export interface DiffResult {
  changes: LineChange[];
  added: number;
  removed: number;
  unchanged: number;
  similarity: number; // 0..1
  approximate: boolean;
}

/**
 * Line diff using Myers' O((N+M)D) algorithm after trimming the common prefix and suffix.
 * If the pages differ in more than maxEdits lines, falls back to a multiset comparison
 * (still correct counts of what was added and removed, but without exact ordering).
 */
export function diffLines(a: string[], b: string[], maxEdits = 1500): DiffResult {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const A = a.slice(start, endA);
  const B = b.slice(start, endB);
  const common = start + (a.length - endA);
  const ops = myers(A, B, maxEdits);
  const changes: LineChange[] = [];
  let approximate = false;
  if (ops) {
    let i = 0;
    let j = 0;
    for (const op of ops) {
      if (op === "=") {
        i++;
        j++;
      } else if (op === "-") {
        changes.push({ op: "removed", line: start + i + 1, text: A[i]! });
        i++;
      } else {
        changes.push({ op: "added", line: start + j + 1, text: B[j]! });
        j++;
      }
    }
  } else {
    approximate = true;
    const count = new Map<string, number>();
    for (const l of A) count.set(l, (count.get(l) ?? 0) + 1);
    const inB = new Map<string, number>();
    B.forEach((l, j) => {
      const n = count.get(l) ?? 0;
      if (n > 0) count.set(l, n - 1);
      else changes.push({ op: "added", line: start + j + 1, text: l });
      inB.set(l, (inB.get(l) ?? 0) + 1);
    });
    A.forEach((l, i) => {
      const n = inB.get(l) ?? 0;
      if (n > 0) inB.set(l, n - 1);
      else changes.push({ op: "removed", line: start + i + 1, text: l });
    });
  }
  const added = changes.filter((c) => c.op === "added").length;
  const removed = changes.length - added;
  const unchanged = common + (A.length - removed);
  const total = a.length + b.length;
  return { changes, added, removed, unchanged, similarity: total ? Math.round(((2 * unchanged) / total) * 1000) / 1000 : 1, approximate };
}

function myers(a: string[], b: string[], maxD: number): ("=" | "-" | "+")[] | null {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  if (max === 0) return [];
  const offset = max + 1;
  let v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= Math.min(max, maxD); d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, v, n, m, offset, d);
    }
  }
  return null;
}

function backtrack(trace: Int32Array[], last: Int32Array, n: number, m: number, offset: number, dEnd: number): ("=" | "-" | "+")[] {
  const ops: ("=" | "-" | "+")[] = [];
  let x = n;
  let y = m;
  for (let d = dEnd; d > 0; d--) {
    const v = trace[d]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? k + 1 : k - 1;
    const prevX = v[offset + prevK]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push("=");
      x--;
      y--;
    }
    ops.push(x === prevX ? "+" : "-");
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    ops.push("=");
    x--;
    y--;
  }
  void last;
  return ops.reverse();
}
