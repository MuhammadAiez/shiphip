/**
 * check_sources: are the quotes, links, papers and books in a draft real? Each claim is checked
 * against the source it names: the page (or its archived copy), a scan of the book, Crossref,
 * DataCite and Open Library. "Couldn't check" is always reported as unsure, never as wrong.
 */
import { formatCitation } from "./cite.js";
import { type Crossref, type DataCite, normalizeDoi, type PaperRecord } from "./crossref.js";
import { IAHttpError } from "./http.js";
import { doiToIdentifier, type InternetArchive, type Paper } from "./ia.js";
import type { Library, LibraryResult } from "./library/index.js";
import { urlProblem, type LinkCheck, type LinkFetcher } from "./linkcheck.js";
import { normalizeIsbn, normalizeQuote } from "./power.js";
import { cleanText, looksLikeInjection } from "./sanitize.js";
import { type Difference, findQuote, htmlToText, quoteSegments, titleSimilarity, tokenize } from "./textmatch.js";

export interface SourceClaim {
  quote?: string;
  url?: string;
  title?: string;
  author?: string;
  year?: number;
  doi?: string;
  isbn?: string;
}

export type Verdict = "verified" | "needs_fixing" | "not_found" | "unsure";

export const MAX_CLAIMS = 20;
const DEADLINE_MS = 50_000;
const WIKISOURCE_MS = 10_000;
/** Full-text searches are slow (up to 50 s), so one call runs only a few, one at a time. */
const MAX_FULLTEXT = 3;
const MAX_BOOK_BYTES = 3 * 1024 * 1024;
/** Sites that ask programs to stay off their pages. Only their archived copies are read. */
const STAY_OFF_RE = /(^|\.)(gutenberg\.org|nap\.edu|nap\.nationalacademies\.org)$/i;
const PAYWALL_RE = /"isAccessibleForFree"\s*:\s*"?false|\b(subscribe|sign in|log in|register) to (continue|keep) reading\b/i;

// ---------------- Finding the claims in a draft ----------------

const URL_RE = /https?:\/\/[^\s<>"'`\]\u201C\u201D«»]+/g;
const DOI_IN_TEXT_RE = /\b10\.\d{4,9}\/[^\s"<>\]]+/;
const ISBN_IN_TEXT_RE = /\bISBN(?:-1[03])?:?\s*([\dXx][\dXx\s-]{8,20}[\dXx])/i;
const QUOTE_RE = /\u201C([^\u201C\u201D]{8,1000})\u201D|"([^"\n]{8,1000})"|«([^«»]{8,1000})»|\u201E([^\u201C\u201D\u201E]{8,1000})[\u201C\u201D]|\u300C([^\u300C\u300D]{8,1000})\u300D/g;
const REF_LINE_RE = /^\s*(?:\[\^?([\w-]{1,20})\]:?|(\d{1,3})[.)]|[-*•])\s+(.+)$/;
const REF_HEADING_RE = /^\s*(?:#{1,6}\s*|\*\*)?(references|bibliography|sources|works cited|notes|footnotes|citations)\b[\s:*]*$/i;

const cleanUrl = (raw: string): string => {
  let s = raw.replace(/&amp;/g, "&").replace(/[.,;:!?'*]+$/, "");
  while (s.endsWith(")") && (s.match(/\(/g)?.length ?? 0) < (s.match(/\)/g)?.length ?? 0)) s = s.slice(0, -1).replace(/[.,;:!?'*]+$/, "");
  return s;
};

const longEnough = (q: string): boolean => {
  const w = tokenize(q).words;
  // Languages written without spaces give few, long words.
  return w.length >= 5 || w.some((x) => x.length >= 8 && /[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/.test(x));
};

const quotesIn = (s: string) => [...s.matchAll(QUOTE_RE)].map((m) => ({ text: (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5])!.trim(), at: m.index, end: m.index + m[0].length }));

/** A URL or DOI as a claim's source. */
function sourceOf(raw: string): SourceClaim {
  const url = cleanUrl(raw);
  const doi = /^https?:\/\/(dx\.)?doi\.org\//i.test(url) ? normalizeDoi(url) : null;
  return doi ? { doi } : { url };
}

function parseReference(line: string): SourceClaim | null {
  const url = line.match(URL_RE)?.[0];
  const doi = normalizeDoi(line.match(DOI_IN_TEXT_RE)?.[0] ?? "");
  const isbn = normalizeIsbn(line.match(ISBN_IN_TEXT_RE)?.[1] ?? "");
  if (!url && !doi && !isbn) return null;
  const c: SourceClaim = { ...(url ? sourceOf(url) : {}) };
  if (doi) {
    c.doi = doi;
    delete c.url; // the link is only the DOI's own page
  }
  if (isbn) c.isbn = isbn;
  const title = quotesIn(line)[0]?.text ?? /\[([^\]]{8,300})\]\(/.exec(line)?.[1] ?? /(?:^|[^*])\*([^*]{4,300})\*/.exec(line)?.[1] ?? /(?:^|\s)_([^_]{4,300})_/.exec(line)?.[1];
  if (title) c.title = cleanText(title.replace(/[.,]$/, ""), 300);
  const year = /\((\d{4})[a-z]?\)/.exec(line)?.[1];
  if (year) c.year = Number(year);
  return c;
}

/** Quotes, links, DOIs and reference-list entries in a draft, each quote paired with the source cited next to it. */
export function extractClaims(draft: string): SourceClaim[] {
  const text = draft.replace(/\r\n?/g, "\n").replace(/```[\s\S]*?(?:```|$)/g, "\n\n").replace(/`[^`\n]*`/g, " ");
  const refs = new Map<string, SourceClaim>();
  const looseRefs: SourceClaim[] = [];
  const body: string[] = [];
  let inRefs = false;
  for (const line of text.split("\n")) {
    if (REF_HEADING_RE.test(line)) {
      inRefs = true;
      continue;
    }
    if (/^\s*#{1,6}\s/.test(line)) inRefs = false;
    const m = REF_LINE_RE.exec(line);
    // "[1] ..." and "[^1]: ..." are always references; numbered and bulleted lines only under a References heading.
    const ref = m && (m[1] || inRefs) ? parseReference(m[3]!) : inRefs && line.trim() ? parseReference(line) : null;
    if (ref) {
      const key = m?.[1] ?? m?.[2];
      if (key && !refs.has(key)) refs.set(key, ref);
      else looseRefs.push(ref);
    } else body.push(line);
  }

  const claims: SourceClaim[] = [];
  const usedRefs = new Set<string>();
  const usedLinks = new Set<string>();
  const paras = body.join("\n").split(/\n\s*\n/);
  paras.forEach((para, n) => {
    const isBlock = /^\s*>/.test(para);
    let p = isBlock ? para.replace(/^\s*>\s?/gm, "") : para;
    let quotes = quotesIn(p);
    if (isBlock && !quotes.length) {
      // A block quote without quote marks: everything before the "— Author" line is the quote.
      const said = p.split(/\n\s*(?:\u2014|\u2013|--?)\s/)[0]!;
      const plain = said.replace(URL_RE, " ").replace(/\[\^?[\w-]{1,20}\]/g, " ").trim();
      if (plain.length <= 1000) quotes = [{ text: plain, at: 0, end: said.length }];
      const next = paras[n + 1];
      if (next && /^\s*(\u2014|\u2013|--?\s)/.test(next)) p += `\n${next}`;
    }
    const marks: { at: number; source: SourceClaim; ref?: string; link?: string }[] = [];
    for (const m of p.matchAll(URL_RE)) marks.push({ at: m.index, source: sourceOf(m[0]), link: cleanUrl(m[0]) });
    for (const m of p.matchAll(/\[\^?([\w-]{1,20})\](?!\()/g)) if (refs.has(m[1]!)) marks.push({ at: m.index, source: refs.get(m[1]!)!, ref: m[1]! });
    for (const m of p.matchAll(new RegExp(DOI_IN_TEXT_RE, "g"))) {
      const doi = normalizeDoi(m[0]);
      if (doi && !marks.some((k) => k.source.doi === doi)) marks.push({ at: m.index, source: { doi } });
    }
    marks.sort((a, b) => a.at - b.at);
    for (const q of quotes) {
      if (!longEnough(q.text) || /^https?:/.test(q.text)) continue;
      const near = marks.find((m) => m.at >= q.end) ?? marks.filter((m) => m.at < q.at || (m.at > q.at && m.at < q.end)).pop();
      if (near?.ref) usedRefs.add(near.ref);
      if (near?.link) usedLinks.add(near.link);
      claims.push({ quote: q.text, ...(near?.source ?? {}) });
      if (near && !near.ref && !near.link) usedLinks.add(near.source.doi!);
    }
    for (const m of marks) if (!m.ref && !usedLinks.has(m.link ?? m.source.doi!)) looseRefs.push(m.source);
  });
  for (const [key, ref] of refs) if (!usedRefs.has(key)) claims.push(ref);
  const cited = new Set(claims.map((c) => c.doi ?? c.isbn ?? c.url));
  for (const ref of looseRefs) {
    const id = ref.doi ?? ref.isbn ?? ref.url;
    if (cited.has(id)) continue;
    cited.add(id);
    claims.push(ref);
  }
  return claims;
}

// ---------------- Checking them ----------------

export interface SourceDeps {
  ia: InternetArchive;
  library: Library;
  crossref: Crossref;
  datacite: DataCite;
  links: LinkFetcher;
}

interface Part {
  verdict: Verdict;
  why: string;
  data?: Record<string, unknown>;
}

interface State {
  quote?: Part;
  link?: Part;
  work?: Part;
  archived_copy?: { snapshot_url: string; timestamp: string } | null;
}

/** The answer, or null when it fails or takes too long (a busy service can ask for a long wait before a retry). */
function within<T>(ms: number, p: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)))])
    .catch(() => null)
    .finally(() => clearTimeout(timer));
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "failed");
const surname = (author: string): string => {
  const first = author.split(/\s+(?:and|&|et al)\b|;/i)[0]!.trim();
  return tokenize(first.includes(",") ? first.split(",")[0]! : first.split(/\s+/).pop()!).words.join("");
};
const wroteIt = (claimed: string, authors: string[]): boolean => {
  const s = surname(claimed);
  return !s || authors.some((a) => tokenize(a).words.join(" ").includes(s) || tokenize(a).words.join("").includes(s));
};
const SAME_TITLE = 0.9;

function differenceText(d: Difference[]): string {
  return d
    .slice(0, 4)
    .map((x) => (x.draft && x.source ? `"${x.draft}" should be "${x.source}"` : x.draft ? `"${x.draft}" is not in the source` : `"${x.source}" was left out`))
    .join("; ");
}

/** Wayback address -> its timestamp and page. */
function waybackParts(url: string): { ts: string; original: string } | null {
  const m = /^https?:\/\/web\.archive\.org\/web\/(\d{4,14})[a-z_]*\/(https?:\/\/.+)$/i.exec(url);
  return m ? { ts: m[1]!, original: m[2]! } : null;
}

const archiveItem = (url: string): string | null => /^https?:\/\/(?:www\.)?archive\.org\/(?:details|stream|download)\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})/.exec(url)?.[1] ?? null;

/** Check a quote against a scan or text held by archive.org. Null when it isn't there and the whole text was read. */
async function quoteInItem(ia: InternetArchive, identifier: string, quote: string): Promise<Part> {
  const t = await ia.readText(identifier, { offset: 0, maxBytes: MAX_BOOK_BYTES });
  const scan = t.format === "DjVuTXT" || /_djvu\.txt$/i.test(t.file);
  const f = findQuote(t.text, quote, scan);
  const data = { found_in: `https://archive.org/details/${identifier}`, passage: f.passage || undefined, differences: f.differences.length ? f.differences : undefined };
  if (f.match === "exact") return { verdict: "verified", why: `the quote is in the source's text on archive.org${scan ? " (a scan, so check the page for small misreadings)" : ""}`, data };
  if (f.match === "close") return { verdict: "needs_fixing", why: `the source says it a little differently: ${differenceText(f.differences)}`, data };
  if (t.next_offset !== null) return { verdict: "unsure", why: "the quote isn't in the first 3 MB of this text, and the rest wasn't read", data };
  if (tokenize(t.text.slice(0, 20_000)).words.length < 80) return { verdict: "unsure", why: "archive.org has almost no readable text for this item", data };
  return { verdict: "not_found", why: `the quote isn't in this text on archive.org${scan ? " (a scan; a badly misread page could hide it)" : ""}`, data };
}

class SourceChecker {
  private fulltextRuns = 0;
  private fulltextQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly d: SourceDeps) {}

  async check(c: SourceClaim, st: State): Promise<void> {
    const jobs: Promise<void>[] = [];
    if (c.url) jobs.push(this.page(c, st));
    // A web page's headline isn't in any catalog, so a title is looked up only when there is no link.
    if (c.doi || c.isbn || (c.title && !c.url)) jobs.push(this.work(c).then((p) => void (st.work = p)));
    if (c.quote && !c.url) jobs.push(this.print(c).then((p) => void (st.quote = p)));
    await Promise.all(jobs);
    // Its words were just read in it, so the work exists even if the catalogs don't list it.
    if (st.work?.verdict === "not_found" && c.title && !c.doi && st.quote?.verdict === "verified") st.work = { verdict: "verified", why: "the work itself is on archive.org or Wikisource" };
  }

  // ---- a link, and a quote cited to it ----

  private async page(c: SourceClaim, st: State): Promise<void> {
    const url = c.url!;
    const problem = urlProblem(url);
    if (problem) {
      st.link = { verdict: "unsure", why: `the link was not checked: ${problem}` };
      return;
    }
    const item = archiveItem(url);
    if (item) {
      if (c.quote) st.quote = await quoteInItem(this.d.ia, item, c.quote).catch(
          (e: unknown): Part => (/^Item not found/.test(errMsg(e)) ? { verdict: "not_found", why: "archive.org has no such item, or it holds no files" } : { verdict: "unsure", why: `the item's text couldn't be read: ${errMsg(e)}` }),
        );
      else {
        const { item: found } = await this.d.ia.validate(item);
        st.link = found ? { verdict: "verified", why: `the archive.org item exists: ${found.title}` } : { verdict: "not_found", why: "archive.org has no such item" };
      }
      return;
    }
    const wb = waybackParts(url);
    if (wb) {
      const inner = urlProblem(wb.original);
      if (inner) st.link = { verdict: "unsure", why: `the link was not checked: ${inner}` };
      else await this.archivedPage(c, st, wb.original, wb.ts);
      return;
    }

    let archiveError = "";
    const archived = this.d.ia
      .waybackAvailable(url)
      .then((w) => {
        st.archived_copy = w.archived && w.snapshot_url ? { snapshot_url: w.snapshot_url, timestamp: w.timestamp } : null;
        return st.archived_copy;
      })
      .catch((e: unknown) => {
        archiveError = errMsg(e);
        return undefined;
      });

    const stayOff = STAY_OFF_RE.test(new URL(url).hostname);
    if (!c.quote) {
      const link: LinkCheck = stayOff ? { url, status: "unsure", reason: "this site asks programs to stay off its pages, so only its archived copy was looked up" } : await this.d.links.check(url);
      const copy = await archived;
      st.link = this.linkPart(link, copy, archiveError);
      return;
    }

    // Read the live page first; the archived copy when that fails or the quote isn't there.
    let live: Part | null = null;
    let link: LinkCheck | null = null;
    if (!stayOff) {
      try {
        const pg = await this.d.links.page(url);
        live = this.quoteInPage(c.quote, pg.text, pg.contentType, pg.url, "the page");
      } catch (e) {
        live = { verdict: "unsure", why: `the page couldn't be read: ${errMsg(e)}` };
        link = await this.d.links.check(url);
      }
    }
    const copy = await archived;
    if (live?.verdict === "verified") {
      st.quote = live;
      return;
    }
    let old: Part | null = null;
    if (copy) {
      const w = waybackParts(copy.snapshot_url);
      if (w) old = await this.snapshotQuote(c.quote, w.original, w.ts).catch(() => null);
    }
    if (old && (old.verdict === "verified" || !live || live.verdict === "unsure" || (old.verdict === "needs_fixing" && live.verdict === "not_found"))) {
      st.quote = old.verdict === "verified" && live && live.verdict !== "unsure" ? { ...old, why: `${old.why}; the live page no longer shows it, so cite the archived copy` } : old;
    } else st.quote = live ?? { verdict: "unsure", why: "this site asks programs to stay off its pages, and no archived copy could be read" };
    if (link?.status === "dead") st.link = this.linkPart(link, copy, archiveError);
  }

  private linkPart(link: LinkCheck, copy: State["archived_copy"], archiveError: string): Part {
    const data = { status: link.status, http_status: link.http_status, final_url: link.final_url };
    if (link.status === "ok") return { verdict: "verified", why: "the link works", data };
    if (link.status === "dead") {
      if (copy) return { verdict: "needs_fixing", why: `the link is dead (${link.reason}); cite the archived copy instead`, data };
      if (copy === null) return { verdict: "not_found", why: `the link is dead (${link.reason}) and the Wayback Machine has no copy of it, so it may never have existed`, data };
      return { verdict: "needs_fixing", why: `the link is dead (${link.reason}); the archive lookup failed (${archiveError}), so try again for a copy`, data };
    }
    // The site didn't answer a program, but an archived copy proves the page is real.
    if (copy) return { verdict: "verified", why: `the page exists: the Wayback Machine has a copy (${link.reason})`, data };
    return { verdict: "unsure", why: link.reason, data };
  }

  private quoteInPage(quote: string, body: string, contentType: string, foundIn: string, name: string): Part {
    const html = /html|xml/i.test(contentType) || /^\s*<(!doctype|html|head|body)/i.test(body);
    const text = html ? htmlToText(body) : body;
    const f = findQuote(text, quote);
    const data = { found_in: foundIn, passage: f.passage ? cleanText(f.passage, 1200) : undefined, differences: f.differences.length ? f.differences : undefined };
    if (f.match === "exact") return { verdict: "verified", why: `the quote is on ${name}, word for word`, data };
    if (f.match === "close") return { verdict: "needs_fixing", why: `${name} says it differently: ${differenceText(f.differences)}`, data };
    if (tokenize(text).words.length < 80) return { verdict: "unsure", why: `${name} shows almost no text to a program (it may need JavaScript or a login)`, data: { found_in: foundIn } };
    if (html && PAYWALL_RE.test(body)) return { verdict: "unsure", why: `the quote isn't in the part of ${name} that can be read without an account`, data: { found_in: foundIn } };
    return { verdict: "not_found", why: `the quote isn't on ${name}`, data: { found_in: foundIn } };
  }

  private async snapshotQuote(quote: string, original: string, ts: string): Promise<Part> {
    const s = await this.d.ia.readSnapshot(ts, original);
    return this.quoteInPage(quote, s.text, s.contentType, `https://web.archive.org/web/${ts}/${original}`, `the archived copy from ${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`);
  }

  private async archivedPage(c: SourceClaim, st: State, original: string, ts: string): Promise<void> {
    try {
      const w = await this.d.ia.waybackAvailable(original, ts);
      if (!w.archived || !w.snapshot_url) {
        st.link = { verdict: "not_found", why: "the Wayback Machine has no copy of this page" };
        return;
      }
      st.archived_copy = { snapshot_url: w.snapshot_url, timestamp: w.timestamp };
      if (c.quote) st.quote = await this.snapshotQuote(c.quote, original, w.timestamp);
      else st.link = { verdict: "verified", why: "the Wayback Machine has this page" };
    } catch (e) {
      st[c.quote ? "quote" : "link"] = { verdict: "unsure", why: `the archived copy couldn't be read: ${errMsg(e)}` };
    }
  }

  // ---- a paper or a book ----

  private async work(c: SourceClaim): Promise<Part> {
    if (c.doi) return this.byDoi(c).catch((e: unknown): Part => ({ verdict: "unsure", why: `the DOI registries couldn't be reached: ${errMsg(e)}` }));
    if (c.isbn) return this.byIsbn(c).catch((e: unknown): Part => ({ verdict: "unsure", why: `Open Library couldn't be reached: ${errMsg(e)}` }));
    return this.byTitle(c);
  }

  /** byDoi: the record is certainly the one cited, so a mismatch is the reference's mistake. */
  private paperPart(w: PaperRecord, c: SourceClaim, byDoi: boolean): Part {
    const data = {
      title: w.title,
      authors: w.authors.slice(0, 6),
      year: w.year,
      journal: w.journal || undefined,
      registry: w.registry,
      doi: w.doi,
      url: w.url,
      citation: formatCitation({ title: w.title, authors: w.authors.slice(0, 6), year: w.year, publisher: w.journal || undefined, site: w.journal || w.registry, url: w.url, kind: "book", license: "see the publisher's page" }, new Date()).apa,
      injection_flags: w.injection_flags.length ? w.injection_flags : undefined,
    };
    const wrong: string[] = [];
    if (w.retracted) wrong.push("it has been retracted or withdrawn");
    if (c.title && titleSimilarity(c.title, w.title) < 0.75) wrong.push(`this DOI belongs to a different work, "${w.title}"`);
    if (c.author && w.authors.length && !wroteIt(c.author, w.authors)) wrong.push(`its authors are ${w.authors.slice(0, 3).join("; ")}, not ${c.author}`);
    const yearOff = !!c.year && !!w.year && Math.abs(c.year - w.year) > 1;
    if (yearOff && byDoi) wrong.push(`it was published in ${w.year}, not ${c.year}`);
    if (wrong.length) return { verdict: "needs_fixing", why: `the work exists, but ${wrong.join(", and ")}`, data };
    // Found by title only, another year may mean another version (a preprint, a reprint, a copy).
    if (yearOff) return { verdict: "unsure", why: `the work exists, but the record found is from ${w.year}, not ${c.year}; it may be another version, so check the year`, data };
    if (c.author && !w.authors.length) return { verdict: byDoi ? "verified" : "unsure", why: `the work is registered with ${w.registry}, but its record lists no authors, so ${c.author} couldn't be confirmed`, data };
    return { verdict: "verified", why: `the work is registered with ${w.registry}${c.title || c.author || c.year ? " and matches the reference" : ""}`, data };
  }

  private async byDoi(c: SourceClaim): Promise<Part> {
    const doi = normalizeDoi(c.doi!);
    if (!doi) return { verdict: "needs_fixing", why: "that isn't a valid DOI (they look like 10.1234/abc)" };
    // arXiv DOIs are always DataCite's; most others are Crossref's.
    const registries = doi.startsWith("10.48550/") ? [this.d.datacite, this.d.crossref] : [this.d.crossref, this.d.datacite];
    for (const reg of registries) {
      const w = await reg.byDoi(doi);
      if (w) return this.paperPart(w, c, true);
    }
    // A few smaller agencies register DOIs too; doi.org knows them all.
    const h = await this.d.links.check(`https://doi.org/api/handles/${encodeURI(doi)}`);
    if (h.status === "dead" && h.http_status === 404) return { verdict: "not_found", why: "no such DOI is registered", data: { doi } };
    if (h.status !== "ok") return { verdict: "unsure", why: "Crossref and DataCite have no record of this DOI, and doi.org couldn't be asked", data: { doi } };
    const url = `https://doi.org/${doi}`;
    if (c.title || c.author || c.year) return { verdict: "unsure", why: "the DOI is real but registered with another agency, so its title and authors couldn't be compared; open it to check", data: { doi, url } };
    return { verdict: "verified", why: "the DOI is registered", data: { doi, url } };
  }

  private async byIsbn(c: SourceClaim): Promise<Part> {
    const isbn = normalizeIsbn(c.isbn!);
    if (!isbn || !isbnValid(isbn)) return { verdict: "needs_fixing", why: "that ISBN is impossible: its check digit is wrong" };
    const b = await this.d.library.openLibraryByIsbn(isbn);
    if (!b) return { verdict: "unsure", why: "the ISBN is well formed, but Open Library has no record of it", data: { isbn } };
    const wrong: string[] = [];
    if (c.title && titleSimilarity(c.title, b.title) < 0.75) wrong.push(`this ISBN belongs to "${b.title}"`);
    if (c.author && b.authors.length && !wroteIt(c.author, b.authors)) wrong.push(`its author is ${b.authors.join("; ")}, not ${c.author}`);
    const data = { title: b.title, authors: b.authors, isbn };
    return wrong.length ? { verdict: "needs_fixing", why: wrong.join(", and "), data } : { verdict: "verified", why: "Open Library has this book", data };
  }

  private async byTitle(c: SourceClaim): Promise<Part> {
    const title = c.title!;
    const [cr, dc, books] = await Promise.allSettled([this.d.crossref.search(`${title}${c.author ? ` ${c.author}` : ""}`), this.d.datacite.search(title, c.author ? surname(c.author) : ""), this.d.library.openLibrarySearch(title, 8)]);
    const options: { score: number; part: Part }[] = [];
    for (const papers of [cr, dc]) {
      if (papers.status !== "fulfilled") continue;
      for (const w of papers.value) {
        const s = titleSimilarity(title, w.title);
        if (s >= SAME_TITLE) options.push({ score: s, part: this.paperPart(w, c, false) });
      }
    }
    if (books.status === "fulfilled") {
      for (const b of books.value.results) {
        const s = titleSimilarity(title, b.title);
        if (s >= SAME_TITLE) options.push({ score: s, part: bookPart(b, c) });
      }
    }
    // A record that fits beats one that names other authors, and that beats one with too little to compare.
    const rank = (p: Part) => (p.verdict === "verified" ? 0 : p.verdict === "unsure" && (p.data?.authors as unknown[] | undefined)?.length ? 1 : p.verdict === "needs_fixing" ? 2 : 3);
    const down = [cr.status === "rejected" && "Crossref", dc.status === "rejected" && "DataCite", books.status === "rejected" && "Open Library"].filter(Boolean);
    options.sort((a, b) => rank(a.part) - rank(b.part) || b.score - a.score);
    const best = options[0]?.part;
    if (best) {
      const doi = best.data?.doi;
      if (best.verdict === "verified" && typeof doi === "string" && best.data?.registry === "Crossref") {
        // The search result doesn't say whether a paper was retracted; its full record does.
        const full = await this.d.crossref.byDoi(doi).catch(() => null);
        if (full?.retracted) return this.paperPart(full, c, false);
      }
      // Another work shares the title; the one cited may be in a catalog that didn't answer.
      if (best.verdict === "needs_fixing" && down.length) return { ...best, verdict: "unsure", why: `${best.why} (${down.join(" and ")} couldn't be reached, and may have the right one)` };
      return best;
    }
    if (down.length) return { verdict: "unsure", why: `no match yet, but ${down.join(" and ")} couldn't be reached` };
    return { verdict: "not_found", why: "none of Crossref and DataCite (papers) and Open Library (books) has a work with this title; news and web articles aren't in them, so give a link for those" };
  }

  // ---- a quote with no link ----

  private async print(c: SourceClaim): Promise<Part> {
    const quote = c.quote!;
    // Search the longest unbroken part of the quote.
    const part = quoteSegments(normalizeQuote(quote)).sort((a, b) => b.length - a.length)[0] ?? "";
    const phrase = part.length > 180 ? part.slice(0, 180).replace(/\s+\S*$/, "") : part;
    const named = (m: { title: string; authors: string[] }) => (c.title ? titleSimilarity(c.title, m.title) >= SAME_TITLE : !!c.author) && (!c.author || (c.title && !m.authors.length) || wroteIt(c.author, m.authors));
    const hasSource = !!(c.title || c.author || c.doi || c.isbn);
    const found = (title: string, year: number | null, url: string, passage: string, citation: string | undefined, isNamed: boolean): Part => {
      const data = { found_in: url, title, year, passage: passage || undefined, citation };
      if (isNamed) return { verdict: "verified", why: `the quote is in ${title}`, data };
      return { verdict: "needs_fixing", why: `the quote is real but the draft names no source; it appears in ${title}${year ? ` (${year})` : ""}. Use quote_check for its earliest printing`, data };
    };

    // Wikisource first: it answers in a second or two, and its texts are proofread.
    const ws = await within(WIKISOURCE_MS, this.d.library.wikisourceSearch(`"${phrase}"`, 5, "en"));
    // A search hit is only a lead: read the page and look for the words.
    for (const w of (ws?.results ?? []).filter((x) => named(x) || !hasSource).slice(0, 2)) {
      const f = await within(WIKISOURCE_MS, this.d.library.readText("wikisource", w.id, 0, MAX_BOOK_BYTES).then((t) => findQuote(t.text, quote)));
      if (f?.match === "exact") return found(w.title, w.year, w.page_url, f.passage, undefined, named(w));
    }

    let near: Part | null = null;
    const missed: string[] = [];
    for (const id of await this.scansOf(c)) {
      try {
        const p = await quoteInItem(this.d.ia, id, quote);
        if (p.verdict === "verified") return p;
        if (p.verdict === "needs_fixing") near ??= p;
        if (p.verdict === "not_found") missed.push(`https://archive.org/details/${id}`);
      } catch {
        // this copy has no readable text; try the next one
      }
    }
    if (near) return near;

    if (phrase.split(" ").length < 3) return { verdict: "unsure", why: "the quote is too short to search for without a source" };
    if (this.fulltextRuns >= MAX_FULLTEXT) return { verdict: "unsure", why: `not searched yet: one call runs at most ${MAX_FULLTEXT} full-text searches, so check this quote in another call` };
    this.fulltextRuns++;
    const run = this.fulltextQueue.then(() => this.d.ia.quoteSearch(phrase, { limit: 5 }));
    this.fulltextQueue = run.catch(() => undefined);
    let papers: Paper[];
    try {
      papers = (await run).papers;
    } catch (e) {
      return { verdict: "unsure", why: `no match yet, but archive.org's full text couldn't be searched: ${errMsg(e)}` };
    }
    // Oldest first. Keep hits whose passage really has the words; years before 1500 are cataloging errors.
    const hits = papers
      .map((p) => ({ title: p.title, authors: p.creators, year: p.year && p.year >= 1500 ? p.year : null, url: p.url, passage: p.matches.find((m) => findQuote(m.replace(/[«»]/g, ""), phrase, true).match !== "none") ?? "" }))
      .filter((h) => h.passage);
    const cite = (h: (typeof hits)[number]) => formatCitation({ title: h.title, authors: h.authors, year: h.year, site: "Internet Archive", url: h.url, kind: "book", license: "see the item" }, new Date()).apa;
    const hit = hits.find(named);
    if (hit) return found(hit.title, hit.year, hit.url, hit.passage, cite(hit), true);
    const e = hits.find((h) => h.year) ?? hits[0];
    if (e && !hasSource) return found(e.title, e.year, e.url, e.passage, cite(e), false);
    if (e) {
      const data = { found_in: e.url, title: e.title, year: e.year, passage: e.passage, citation: cite(e) };
      if (c.year && e.year && e.year < c.year - 1) return { verdict: "needs_fixing", why: `these words were in print by ${e.year} (${e.title}), before the source you name (${c.year})`, data };
      return { verdict: "unsure", why: `the quote appears in other works, such as ${e.title}${e.year ? ` (${e.year})` : ""}, but couldn't be confirmed in the source you name`, data };
    }
    if (!ws) return { verdict: "unsure", why: "the quote isn't in archive.org's full text, but Wikisource couldn't be searched" };
    const where = missed.length ? `the copies of the source on archive.org (${missed.join(", ")}), ` : "";
    return { verdict: "not_found", why: `the quote isn't in ${where}archive.org's full text or Wikisource. Recent books and articles may not be there, so look in the source itself` };
  }

  /** Free scans or texts of the named work that archive.org lets anyone read. */
  private async scansOf(c: SourceClaim): Promise<string[]> {
    const doi = c.doi ? normalizeDoi(c.doi) : null;
    if (doi) return [doiToIdentifier(doi)];
    let title = c.title;
    if (!title && c.isbn && normalizeIsbn(c.isbn)) title = (await this.d.library.openLibraryByIsbn(normalizeIsbn(c.isbn)!).catch(() => null))?.title;
    if (!title) return [];
    const r = await this.d.library.openLibrarySearch(title, 8).catch(() => null);
    const same = (r?.results ?? []).filter((b) => titleSimilarity(title!, b.title) >= SAME_TITLE && (!c.author || wroteIt(c.author, b.authors)));
    return same.flatMap((b) => (b.read ?? []).map((x) => String(x.args.identifier ?? ""))).filter(Boolean).slice(0, 2);
  }
}

function bookPart(b: LibraryResult, c: SourceClaim): Part {
  const data = { title: b.title, authors: b.authors, first_published: b.year, url: b.page_url, injection_flags: b.injection_flags.length ? b.injection_flags : undefined };
  if (c.author && b.authors.length && !wroteIt(c.author, b.authors)) return { verdict: "needs_fixing", why: `a book with this title exists, but by ${b.authors.slice(0, 3).join("; ")}, not ${c.author}`, data };
  if (c.author && !b.authors.length) return { verdict: "unsure", why: `Open Library has a book with this title, but lists no author, so ${c.author} couldn't be confirmed`, data };
  // Any later year can be a new edition; an earlier one is impossible.
  if (c.year && b.year && c.year < b.year - 1) return { verdict: "needs_fixing", why: `the book exists, but was first published in ${b.year}, after the year you give (${c.year})`, data };
  return { verdict: "verified", why: "Open Library has this book", data };
}

export function isbnValid(isbn: string): boolean {
  const d = [...isbn].map((x) => (x === "X" ? 10 : Number(x)));
  if (d.length === 10) return d.reduce((s, x, i) => s + x * (10 - i), 0) % 11 === 0;
  return d.length === 13 && !isbn.includes("X") && d.reduce((s, x, i) => s + x * (i % 2 ? 3 : 1), 0) % 10 === 0;
}

const ORDER: Verdict[] = ["not_found", "needs_fixing", "unsure", "verified"];

export async function checkSources(deps: SourceDeps, input: { text?: string; claims: SourceClaim[] }, deadlineMs = DEADLINE_MS) {
  const all = [...input.claims, ...(input.text ? extractClaims(input.text) : [])].map((c): SourceClaim => (c.url && !c.doi && sourceOf(c.url).doi ? { ...c, ...sourceOf(c.url), url: undefined } : c));
  if (!all.length) throw new IAHttpError('Nothing to check: no quotes of 5 or more words, links, DOIs or ISBNs were found. Pass references by title and author in "claims".');
  const claims = all.slice(0, MAX_CLAIMS);
  const checker = new SourceChecker(deps);
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), deadlineMs)));
  const results = await Promise.all(
    claims.map(async (c, i) => {
      const st: State = {};
      const work = checker.check(c, st).then(
        () => "done" as const,
        (e: unknown) => ({ failed: errMsg(e) }),
      );
      const end = await Promise.race([work, deadline]);
      const parts = [st.quote, st.link, st.work].filter((p): p is Part => !!p);
      if (end === "late") parts.push({ verdict: "unsure", why: "time ran out before every check finished; run this one again on its own" });
      else if (end !== "done") parts.push({ verdict: "unsure", why: end.failed });
      const verdict = ORDER.find((v) => parts.some((p) => p.verdict === v)) ?? "unsure";
      return {
        n: i + 1,
        verdict,
        // The reason for the verdict first, then what else was found.
        why: parts.sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict)).map((p) => p.why).join(". ") || "nothing could be checked",
        claim: { ...c, quote: c.quote ? cleanText(c.quote, 300) : undefined },
        quote: st.quote ? { verdict: st.quote.verdict, ...st.quote.data, injection_flags: flags(st.quote.data?.passage) } : undefined,
        link: st.link ? { verdict: st.link.verdict, ...st.link.data } : undefined,
        work: st.work ? { verdict: st.work.verdict, ...st.work.data } : undefined,
        archived_copy: st.archived_copy ?? undefined,
      };
    }),
  );
  clearTimeout(timer);
  const count = (v: Verdict) => results.filter((r) => r.verdict === v).length;
  return {
    checked: results.length,
    not_checked: all.length - claims.length,
    summary: { verified: count("verified"), needs_fixing: count("needs_fixing"), not_found: count("not_found"), unsure: count("unsure") },
    results,
    notes: [
      "not_found means these sources don't have it, not proof that it was made up. unsure means it couldn't be checked, not that it is wrong.",
      "verified means the words or the work exist as cited, not that the source is right or supports the draft's argument.",
      ...(all.length > claims.length ? [`Only the first ${MAX_CLAIMS} of ${all.length} were checked; send the rest in another call.`] : []),
      ...(input.text ? ['References given only by author and title are not picked up from text; pass them in "claims".'] : []),
    ],
  };
}

const flags = (passage: unknown): string[] | undefined => {
  const f = typeof passage === "string" ? looksLikeInjection(passage) : [];
  return f.length ? f : undefined;
};
