import fs from "node:fs";
import path from "node:path";
import type { Config } from "../config.js";
import { IAClient, IAHttpError, type FetchLike } from "../http.js";
import { cleanBody, cleanText, looksLikeInjection, stripHtml } from "../sanitize.js";
import {
  doabSearch,
  dplaSearch,
  europeanaSearch,
  googleBooksSearch,
  keyFor,
  librivoxSearch,
  openStaxSearch,
  otlSearch,
  standardEbooksSearch,
  type SourceHits,
} from "./more.js";
import { TERMS, hathiLicense, isFreeToRead, licenseRank, type License, type SourceId } from "./terms.js";

export interface LibraryResult {
  source: SourceId;
  id: string;
  title: string;
  authors: string[];
  year: number | null;
  language: string;
  subjects: string[];
  license: License;
  page_url: string;
  /** How an agent can read the text, if it can. */
  read: { tool: string; args: Record<string, unknown> }[] | null;
  ids: { oclc?: string[]; isbn?: string[]; lccn?: string[]; ia?: string[]; gutenberg?: string };
  rights_check?: { source: "hathitrust"; license: License; page_url: string };
  /** What it is: an ebook, an audiobook, a textbook, or a catalog item from a big aggregator. */
  format?: "ebook" | "audiobook" | "textbook" | "item";
  /** Where a person can read it online, on the library's own site. */
  read_online?: string;
  /** The institution that holds it, or the attribution a library asks for. */
  provider?: string;
  /** Audiobook length, as LibriVox gives it. */
  duration?: string;
  injection_flags: string[];
}

export interface Book {
  title: string;
  authors: string[];
  year: number | null;
  best_license: License;
  free_to_read: boolean;
  found_in: SourceId[];
  editions: LibraryResult[];
}

const WIKISOURCE_RE = /^[a-z]{2,3}(-[a-z]{2,4})?\.wikisource\.org$/;
const LOC_TEXT_RE = /^https:\/\/tile\.loc\.gov\/storage-services\/public\/[A-Za-z0-9_./-]+\.txt$/;
const HATHI_PAGE_RE = /^https:\/\/babel\.hathitrust\.org\/cgi\/pt\?id=[A-Za-z0-9._:$-]+$/;
const WEEK_MS = 7 * 24 * 3600_000;

/** RFC 4180 CSV parser (quoted fields, doubled quotes, newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const tokens = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);

interface GutenbergRow {
  id: string;
  type: string;
  title: string;
  language: string;
  authors: string;
  subjects: string;
  shelves: string;
  hay: string;
  titleHay: string;
}

/** Project Gutenberg's weekly public-domain catalog, kept on disk and searched locally. */
export class GutenbergCatalog {
  private rows: GutenbergRow[] | null = null;
  private loading: Promise<GutenbergRow[]> | null = null;
  readonly file: string;

  constructor(
    private readonly client: IAClient,
    dataDir: string,
  ) {
    this.file = path.join(dataDir, "library", "pg_catalog.csv");
  }

  private async load(): Promise<GutenbergRow[]> {
    if (this.rows) return this.rows;
    if (!this.loading) {
      this.loading = (async () => {
        let text: string | null = null;
        let st: fs.Stats | null = null;
        try {
          st = fs.statSync(this.file);
        } catch {
          st = null;
        }
        if (st && Date.now() - st.mtimeMs < WEEK_MS) text = fs.readFileSync(this.file, "utf8");
        if (!text) {
          try {
            const r = await this.client.getText(this.client.url("www.gutenberg.org", "/cache/epub/feeds/pg_catalog.csv"), { largeFile: true, timeoutMs: 120_000 });
            if (!r.text.startsWith("Text#,")) throw new IAHttpError("Project Gutenberg's catalog file has an unexpected format");
            text = r.text;
            fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
            const tmp = `${this.file}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, text, { mode: 0o600 });
            fs.renameSync(tmp, this.file);
          } catch (err) {
            // Fall back to an older copy rather than failing.
            if (st) text = fs.readFileSync(this.file, "utf8");
            else throw err;
          }
        }
        const parsed = parseCsv(text);
        const rows: GutenbergRow[] = [];
        for (const r of parsed.slice(1)) {
          if (r.length < 9 || !/^\d+$/.test(r[0]!)) continue;
          const [id, type, , title, language, authors, subjects, , shelves] = r as string[];
          rows.push({
            id: id!,
            type: type!,
            title: title!.replace(/\s+/g, " "),
            language: language!,
            authors: authors!,
            subjects: subjects!,
            shelves: shelves!,
            titleHay: ` ${tokens(title!).join(" ")} `,
            hay: ` ${tokens(`${title} ${authors} ${subjects} ${shelves}`).join(" ")} `,
          });
        }
        this.rows = rows;
        return rows;
      })().finally(() => {
        this.loading = null;
      });
    }
    return this.loading;
  }

  async search(query: string, limit: number, language?: string): Promise<{ total: number; results: LibraryResult[] }> {
    const rows = await this.load();
    const q = tokens(query.replace(/\b(AND|OR|NOT)\b/g, " "));
    if (!q.length) return { total: 0, results: [] };
    const hits: { row: GutenbergRow; score: number }[] = [];
    for (const row of rows) {
      if (language && !row.language.split(/;\s*/).includes(language)) continue;
      let ok = true;
      let score = 0;
      for (const t of q) {
        if (!row.hay.includes(` ${t}`)) {
          ok = false;
          break;
        }
        score += row.titleHay.includes(` ${t} `) ? 3 : 1;
      }
      if (ok) hits.push({ row, score: score + (row.type === "Text" ? 1 : 0) });
    }
    hits.sort((a, b) => b.score - a.score || Number(a.row.id) - Number(b.row.id));
    return { total: hits.length, results: hits.slice(0, limit).map(({ row }) => gutenbergResult(row)) };
  }

  /** Loaded row count, or null before the first search. */
  size(): number | null {
    return this.rows?.length ?? null;
  }
}

function gutenbergResult(row: GutenbergRow): LibraryResult {
  const title = cleanText(row.title, 300);
  return {
    source: "gutenberg",
    id: row.id,
    title,
    authors: row.authors
      .split(/;\s*/)
      .map((a) => cleanText(a.replace(/,?\s*\d{3,4}\??-\d{0,4}\??\s*(BCE?)?$/, "").replace(/\s*\[[^\]]*\]$/, ""), 120))
      .filter(Boolean)
      .slice(0, 5),
    year: null,
    language: cleanText(row.language, 20),
    subjects: row.subjects.split(/;\s*/).map((s) => cleanText(s, 100)).filter(Boolean).slice(0, 6),
    license: { status: "public_domain", label: "Public domain in the USA (Project Gutenberg)", details: TERMS.gutenberg.license_default },
    page_url: `https://www.gutenberg.org/ebooks/${row.id}`,
    read: null,
    ids: { gutenberg: row.id },
    injection_flags: looksLikeInjection(title),
  };
}

const strList = (v: unknown, n: number, len = 120): string[] =>
  (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).slice(0, n).map((x) => cleanText(x, len)).filter(Boolean);

/** Comparable title: lower case, no subtitle, no edition year, no leading article. */
export function titleKey(title: string): string {
  // "Pride and Prejudice. Part 1." and "... Vol. II" are volumes of the same work.
  const head = title.split(/[:;]|\s\/\s/)[0]!.replace(/\(\d{4}\)/g, "");
  const base = head.replace(/[.,]?\s*\b(part|vol\.?|volume)\s*([0-9]{1,3}|[ivxlc]{1,6})\.?\s*$/i, "").trim() || head;
  return tokens(base)
    .filter((t, i) => !(i === 0 && ["the", "a", "an"].includes(t)))
    .join(" ");
}

function authorKey(authors: string[]): string {
  const a = authors[0];
  if (!a) return "";
  // "Austen, Jane" and "Jane Austen" both become "austen"
  const surname = a.includes(",") ? a.split(",")[0]! : a.split(/\s+/).pop()!;
  return tokens(surname).join(" ");
}

/** Group results that are the same work, so one book shows once with every place to get it. */
export function mergeResults(results: LibraryResult[]): Book[] {
  const groups = new Map<string, LibraryResult[]>();
  for (const r of results) {
    const t = titleKey(r.title);
    if (!t) continue;
    const a = authorKey(r.authors);
    // Join a group with the same title whose author matches, or whose author is unknown either way.
    let key = [...groups.keys()].find((k) => {
      const [kt, ka] = k.split("|");
      return kt === t && (!a || !ka || ka === a);
    });
    if (!key) key = `${t}|${a}`;
    else if (a && key.endsWith("|")) {
      // a group without an author learns it
      const g = groups.get(key)!;
      groups.delete(key);
      key = `${t}|${a}`;
      groups.set(key, g);
    }
    const g = groups.get(key) ?? [];
    g.push(r);
    groups.set(key, g);
  }
  const books: Book[] = [];
  for (const g of groups.values()) {
    g.sort((x, y) => licenseRank(x.license) - licenseRank(y.license));
    const best = g[0]!;
    const withAuthor = g.find((r) => r.authors.length) ?? best;
    const years = g.map((r) => r.year).filter((y): y is number => typeof y === "number");
    books.push({
      title: best.title,
      authors: withAuthor.authors,
      year: years.length ? Math.min(...years) : null,
      best_license: best.license,
      free_to_read: g.some((r) => isFreeToRead(r.license)),
      found_in: [...new Set(g.map((r) => r.source))],
      editions: g,
    });
  }
  books.sort((a, b) => b.found_in.length - a.found_in.length || licenseRank(a.best_license) - licenseRank(b.best_license));
  return books;
}

/** How long one library may take in a combined search before it is left out. */
export const SEARCH_DEADLINE_MS = 35_000;

export interface SearchOptions {
  /** Per-library deadline in ms (default SEARCH_DEADLINE_MS). */
  deadlineMs?: number;
  query: string;
  sources: SourceId[];
  language?: string;
  limit: number;
  freeOnly: boolean;
  checkHathi: boolean;
}

/** One client per library, each with its own host allowlist and rate limit. */
export class Library {
  readonly clients: Record<SourceId, IAClient>;
  readonly gutenberg: GutenbergCatalog;
  private readonly keys: Config["libraryKeys"];
  private seCache: { at: number; rows: LibraryResult[] } | null = null;
  private osCache: { at: number; rows: LibraryResult[] } | null = null;

  constructor(cfg: Config, fetchImpl?: FetchLike) {
    this.keys = cfg.libraryKeys ?? {};
    const mk = (hosts: string[], rate: number, pattern?: RegExp) => new IAClient(cfg, fetchImpl, { hostPolicy: { hosts: new Set(hosts), pattern }, ratePerSec: rate });
    this.clients = {
      gutenberg: mk(["www.gutenberg.org"], TERMS.gutenberg.rate_per_sec),
      openlibrary: mk(["openlibrary.org"], TERMS.openlibrary.rate_per_sec),
      wikisource: mk(["wikisource.org"], TERMS.wikisource.rate_per_sec, WIKISOURCE_RE),
      hathitrust: mk(["catalog.hathitrust.org"], TERMS.hathitrust.rate_per_sec),
      loc: mk(["www.loc.gov", "tile.loc.gov"], TERMS.loc.rate_per_sec),
      standardebooks: mk(["standardebooks.org"], TERMS.standardebooks.rate_per_sec),
      librivox: mk(["librivox.org"], TERMS.librivox.rate_per_sec),
      openstax: mk(["openstax.org"], TERMS.openstax.rate_per_sec),
      otl: mk(["open.umn.edu"], TERMS.otl.rate_per_sec),
      doab: mk(["directory.doabooks.org"], TERMS.doab.rate_per_sec),
      googlebooks: mk(["www.googleapis.com"], TERMS.googlebooks.rate_per_sec),
      dpla: mk(["api.dp.la"], TERMS.dpla.rate_per_sec),
      europeana: mk(["api.europeana.eu"], TERMS.europeana.rate_per_sec),
    };
    this.gutenberg = new GutenbergCatalog(this.clients.gutenberg, cfg.dataDir);
  }

  hasKey(s: SourceId): boolean {
    return !!keyFor(this.keys, s);
  }

  /** Every library that can be searched now (keyed ones only when their key is set). */
  readySources(): SourceId[] {
    return (Object.keys(this.clients) as SourceId[]).filter((s) => {
      const info = TERMS[s].api_key;
      return info === "none" || !info.required || this.hasKey(s);
    });
  }

  /** Google Books exact-phrase search, for the quote checker. Needs the key. */
  googleBooksQuote(quote: string, limit: number) {
    return googleBooksSearch(this.clients.googlebooks, keyFor(this.keys, "googlebooks")!, `"${quote.replace(/"/g, "")}"`, limit);
  }

  /** Title and authors for an ISBN, from Open Library. */
  async openLibraryByIsbn(isbn: string): Promise<{ title: string; authors: string[] } | null> {
    const c = this.clients.openlibrary;
    const res = await c.getJson<{ docs?: Record<string, unknown>[] }>(c.url("openlibrary.org", "/search.json", { isbn, fields: "key,title,author_name", limit: 1 }));
    const d = res?.docs?.[0];
    if (!d) return null;
    return { title: cleanText(d.title, 300), authors: strList(d.author_name, 3) };
  }

  async search(o: SearchOptions): Promise<{ books: Book[]; per_source: Record<string, { total?: number; returned?: number; error?: string; skipped?: string }> }> {
    const per: Record<string, { total?: number; returned?: number; error?: string; skipped?: string }> = {};
    const c = this.clients;
    const k = (s: SourceId) => keyFor(this.keys, s)!;
    const runners: Record<SourceId, () => Promise<SourceHits>> = {
      gutenberg: () => this.gutenberg.search(o.query, o.limit, o.language),
      openlibrary: () => this.openLibrarySearch(o.query, o.limit, o.language),
      wikisource: () => this.wikisourceSearch(o.query, o.limit, o.language ?? "en"),
      loc: () => this.locSearch(o.query, o.limit),
      hathitrust: async () => ({ total: 0, results: [] }),
      standardebooks: async () => {
        const r = await standardEbooksSearch(c.standardebooks, this.keys, o.query, o.limit, this.seCache);
        this.seCache = r.cache;
        return r.hits;
      },
      librivox: () => librivoxSearch(c.librivox, o.query, o.limit),
      openstax: async () => {
        const r = await openStaxSearch(c.openstax, o.query, o.limit, this.osCache);
        this.osCache = r.cache;
        return r.hits;
      },
      otl: () => otlSearch(c.otl, o.query, o.limit),
      doab: () => doabSearch(c.doab, o.query, o.limit),
      googlebooks: () => googleBooksSearch(c.googlebooks, k("googlebooks"), o.query, o.limit, o.language),
      dpla: () => dplaSearch(c.dpla, k("dpla"), o.query, o.limit),
      europeana: () => europeanaSearch(c.europeana, k("europeana"), o.query, o.limit),
    };
    let picked = o.sources.filter((s) => s !== "hathitrust");
    if (o.sources.includes("hathitrust")) per.hathitrust = { skipped: "HathiTrust has no search API; it is used to check rights of books found elsewhere" };
    // Libraries that need a key are skipped, with how to get one, when no key is set.
    picked = picked.filter((s) => {
      const info = TERMS[s].api_key;
      if (info === "none" || !info.required || keyFor(this.keys, s)) return true;
      per[s] = { skipped: `needs a free API key in ${info.env}. ${info.how_to_get}` };
      return false;
    });
    // A slow library must not hold up the others past an MCP client's usual 60 s limit: each one
    // gets a deadline, and one that misses it is reported in per_source while the rest are returned.
    const started = Date.now();
    const deadline = o.deadlineMs ?? SEARCH_DEADLINE_MS;
    const withDeadline = <T>(p: Promise<T>, name: string) =>
      Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new IAHttpError(`${name} didn't answer within ${Math.round(deadline / 1000)} s, so its results were left out`)), deadline).unref?.())]);
    const settled = await Promise.allSettled(picked.map((s) => withDeadline(runners[s](), TERMS[s].name)));
    let all: LibraryResult[] = [];
    settled.forEach((r, i) => {
      const s = picked[i]!;
      if (r.status === "fulfilled") {
        per[s] = { total: r.value.total, returned: r.value.results.length };
        all.push(...r.value.results);
      } else {
        per[s] = { error: r.reason instanceof Error ? r.reason.message.slice(0, 200) : "failed" };
      }
    });

    if (o.checkHathi && o.sources.includes("hathitrust")) {
      // Check HathiTrust rights for a few books that aren't already free to read elsewhere.
      const candidates = all.filter((r) => r.source === "openlibrary" && r.ids.oclc?.length && !isFreeToRead(r.license)).slice(0, 3);
      let checked = 0;
      for (const r of candidates) {
        if (Date.now() - started > deadline) break; // no time left for rights checks
        try {
          const h = await this.hathiRights("oclc", r.ids.oclc![0]!);
          if (h.best) {
            r.rights_check = { source: "hathitrust", license: h.best.license, page_url: h.best.page_url };
            if (licenseRank(h.best.license) < licenseRank(r.license)) r.license = { ...h.best.license, details: "Free to read on HathiTrust" };
          }
          checked++;
        } catch {
          // a failed rights check leaves the result as it was
        }
      }
      per.hathitrust = { returned: checked, skipped: `checked rights for ${checked} book(s) found in Open Library` };
    }

    if (o.freeOnly) all = all.filter((r) => isFreeToRead(r.license));
    return { books: mergeResults(all), per_source: per };
  }

  async openLibrarySearch(query: string, limit: number, language?: string): Promise<{ total: number; results: LibraryResult[] }> {
    const c = this.clients.openlibrary;
    const fields = "key,title,author_name,first_publish_year,language,ebook_access,has_fulltext,ia,oclc,isbn,lccn,id_project_gutenberg,subject";
    const url = c.url("openlibrary.org", "/search.json", { q: query, fields, limit, language: language ? toMarc(language) : undefined });
    const res = await c.getJson<{ numFound?: number; docs?: Record<string, unknown>[] }>(url);
    const docs = Array.isArray(res?.docs) ? res.docs : [];
    return {
      total: typeof res?.numFound === "number" ? res.numFound : docs.length,
      results: docs
        .map((d): LibraryResult | null => {
          const key = typeof d.key === "string" && /^\/works\/OL\d+W$/.test(d.key) ? d.key : null;
          if (!key) return null;
          const title = cleanText(d.title, 300);
          const access = cleanText(d.ebook_access, 20);
          const ia = strList(d.ia, 5, 100).filter((x) => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(x));
          const license: License =
            access === "public"
              ? { status: "free_to_read", label: "Free public scan on the Internet Archive" }
              : access === "borrowable"
                ? { status: "borrow_only", label: "Borrow with a free archive.org account" }
                : access === "printdisabled"
                  ? { status: "borrow_only", label: "Only for print-disabled readers" }
                  : { status: "metadata_only", label: "Catalog record only (no ebook on Open Library)" };
          const gut = strList(d.id_project_gutenberg, 1, 10)[0];
          return {
            source: "openlibrary",
            id: key.slice(7),
            title,
            authors: strList(d.author_name, 5),
            year: typeof d.first_publish_year === "number" ? d.first_publish_year : null,
            language: strList(d.language, 3, 10).join(", "),
            subjects: strList(d.subject, 6, 80),
            license,
            page_url: `https://openlibrary.org${key}`,
            read: access === "public" && ia.length ? ia.slice(0, 3).map((identifier) => ({ tool: "ia_read_text", args: { identifier } })) : null,
            ids: { oclc: strList(d.oclc, 3, 20), isbn: strList(d.isbn, 3, 20), lccn: strList(d.lccn, 3, 30), ia, gutenberg: gut && /^\d+$/.test(gut) ? gut : undefined },
            injection_flags: looksLikeInjection(title),
          };
        })
        .filter((r): r is LibraryResult => r !== null),
    };
  }

  private wsHost(lang: string): string {
    const host = `${lang}.wikisource.org`;
    if (!WIKISOURCE_RE.test(host)) throw new IAHttpError("Wikisource language must be a code like en, fr, de or zh");
    return host;
  }

  async wikisourceSearch(query: string, limit: number, lang: string): Promise<{ total: number; results: LibraryResult[] }> {
    const c = this.clients.wikisource;
    const host = this.wsHost(lang);
    const url = c.url(host, "/w/api.php", {
      action: "query",
      list: "search",
      srsearch: query,
      srnamespace: 0,
      srlimit: limit,
      srprop: "snippet|timestamp",
      format: "json",
      formatversion: 2,
      maxlag: 5,
    });
    const res = await c.getJson<{ query?: { searchinfo?: { totalhits?: number }; search?: { title?: string; snippet?: string }[] }; error?: { info?: string } }>(url);
    if (res?.error) throw new IAHttpError(`Wikisource: ${cleanText(res.error.info, 160)}`);
    const hits = res?.query?.search ?? [];
    return {
      total: res?.query?.searchinfo?.totalhits ?? hits.length,
      results: hits
        .filter((h) => typeof h.title === "string" && h.title.length > 0 && h.title.length < 250)
        .map((h): LibraryResult => {
          const title = cleanText(h.title, 250);
          const snippet = cleanText(stripHtml(String(h.snippet ?? "")), 300);
          const by = /\bby ([A-Z][\p{L}.' -]{2,60}?)(?= \d| [A-Z]{3}|$)/u.exec(snippet);
          const year = /\((\d{4})\)/.exec(title);
          return {
            source: "wikisource",
            id: `${lang}:${title}`,
            title,
            authors: by ? [by[1]!.trim()] : [],
            year: year ? Number(year[1]) : null,
            language: lang,
            subjects: [],
            license: { status: "open_license", label: "Public domain text on Wikisource (pages CC BY-SA 4.0)", details: TERMS.wikisource.attribution },
            page_url: `https://${host}/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
            read: [{ tool: "library_read_text", args: { source: "wikisource", id: `${lang}:${title}` } }],
            ids: {},
            injection_flags: looksLikeInjection(title, snippet),
          };
        }),
    };
  }

  async locSearch(query: string, limit: number): Promise<{ total: number; results: LibraryResult[] }> {
    const c = this.clients.loc;
    const url = c.url("www.loc.gov", "/books/", { q: query, fo: "json", c: limit, at: "results,pagination" });
    const res = await c.getJson<{ results?: Record<string, unknown>[]; pagination?: { of?: number; total?: number } }>(url);
    const results = Array.isArray(res?.results) ? res.results : [];
    return {
      total: res?.pagination?.of ?? results.length,
      results: results.map(locResult).filter((r): r is LibraryResult => r !== null),
    };
  }

  /** HathiTrust rights for one identifier. Returns every volume and the most open one. */
  async hathiRights(idType: "oclc" | "isbn" | "lccn" | "htid", value: string) {
    const c = this.clients.hathitrust;
    const url = c.url("catalog.hathitrust.org", `/api/volumes/brief/${idType}/${encodeURIComponent(value)}.json`);
    const res = await c.getJson<{ records?: Record<string, { titles?: string[]; publishDates?: string[]; recordURL?: string }>; items?: Record<string, unknown>[] }>(url);
    const rec = Object.values(res?.records ?? {})[0];
    const volumes = (Array.isArray(res?.items) ? res.items : []).slice(0, 25).map((it) => {
      const page = typeof it.itemURL === "string" && HATHI_PAGE_RE.test(it.itemURL) ? it.itemURL : "";
      return {
        htid: cleanText(it.htid, 60),
        from: cleanText(it.orig, 100),
        volume: it.enumcron ? cleanText(it.enumcron, 60) : "",
        license: hathiLicense(cleanText(it.rightsCode, 20), cleanText(it.usRightsString, 60)),
        page_url: page,
      };
    });
    const best = [...volumes].sort((a, b) => licenseRank(a.license) - licenseRank(b.license))[0] ?? null;
    return {
      found: !!rec,
      title: rec ? strList(rec.titles, 1, 300)[0] ?? "" : "",
      published: rec ? strList(rec.publishDates, 1, 20)[0] ?? "" : "",
      record_url: rec && typeof rec.recordURL === "string" && /^https:\/\/catalog\.hathitrust\.org\/Record\/\d+$/.test(rec.recordURL) ? rec.recordURL : "",
      volumes,
      best,
      free_to_read: volumes.some((v) => isFreeToRead(v.license)),
    };
  }

  /** Read a slice of a text from Wikisource or the Library of Congress. */
  async readText(source: SourceId, id: string, offset: number, maxChars: number) {
    if (source === "wikisource") return this.readWikisource(id, offset, maxChars);
    if (source === "loc") return this.readLoc(id, offset, maxChars);
    if (source === "openlibrary") throw new IAHttpError("Open Library scans live on the Internet Archive: read them with ia_read_text and an identifier from the result's read list");
    if (source === "gutenberg") {
      throw new IAHttpError(
        "Project Gutenberg asks programs not to fetch books from its website, so shiphip doesn't. Open the page_url, or search with source openlibrary for an Internet Archive copy to read with ia_read_text",
      );
    }
    if (source === "hathitrust") throw new IAHttpError("HathiTrust full texts can't be read through a public API; open the volume's page_url");
    throw new IAHttpError(`${TERMS[source].name} texts can't be read through shiphip; open the result's page_url or read_online link`);
  }

  private async readWikisource(id: string, offset: number, maxChars: number) {
    const m = /^([a-z]{2,3}(?:-[a-z]{2,4})?):(.{1,250})$/.exec(id);
    if (!m) throw new IAHttpError('Wikisource ids look like "en:Pride and Prejudice (1817)/Chapter 1"');
    const [, lang, title] = m;
    const c = this.clients.wikisource;
    const host = this.wsHost(lang!);
    // Rendered page HTML, because most Wikisource texts are transcluded from scanned pages and
    // the plain-text extracts API returns nothing for them (checked live 2026-12-23).
    const url = c.url(host, "/w/api.php", {
      action: "parse",
      page: title,
      prop: "text",
      redirects: 1,
      disablelimitreport: 1,
      disableeditsection: 1,
      format: "json",
      formatversion: 2,
      maxlag: 5,
    });
    const res = await c.getJson<{ parse?: { title?: string; text?: string }; error?: { code?: string; info?: string } }>(url, { allowErrorJson: true });
    if (res?.error || !res?.parse) {
      throw new IAHttpError(res?.error?.code === "missingtitle" ? "No such page on Wikisource" : `Wikisource: ${cleanText(res?.error?.info, 160) || "could not read the page"}`);
    }
    const page = { title: cleanText(res.parse.title, 250), fullurl: `https://${host}/wiki/${encodeURIComponent(cleanText(res.parse.title, 250).replace(/ /g, "_"))}` };
    const full = wikisourceText(String(res.parse.text ?? ""));
    // Chapters of a work are subpages ("Title/Chapter 1"); list them so the agent can read one.
    const partsUrl = c.url(host, "/w/api.php", {
      action: "query",
      list: "allpages",
      apprefix: `${cleanText(page.title, 250)}/`,
      apnamespace: 0,
      aplimit: 100,
      format: "json",
      formatversion: 2,
      maxlag: 5,
    });
    let parts: string[] = [];
    try {
      const pr = await c.getJson<{ query?: { allpages?: { title?: string }[] } }>(partsUrl);
      parts = (pr?.query?.allpages ?? [])
        .map((p) => cleanText(p.title, 250))
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    } catch {
      parts = [];
    }
    const text = full.slice(offset, offset + maxChars);
    const end = offset + text.length;
    return {
      source: "wikisource" as const,
      id: `${lang}:${cleanText(page.title, 250)}`,
      title: cleanText(page.title, 250),
      page_url: page.fullurl,
      offset,
      chars_returned: text.length,
      total_chars: full.length,
      next_offset: end < full.length ? end : null,
      parts: parts.map((p) => ({ title: p, id: `${lang}:${p}` })),
      license: TERMS.wikisource.license_default,
      attribution: TERMS.wikisource.attribution,
      injection_flags: looksLikeInjection(text),
      text,
    };
  }

  private async readLoc(id: string, offset: number, maxChars: number) {
    if (!/^[A-Za-z0-9._-]{3,80}$/.test(id)) throw new IAHttpError("Library of Congress ids are the part after /item/ in the item's URL");
    const c = this.clients.loc;
    const item = await c.getJson<Record<string, unknown>>(c.url("www.loc.gov", `/item/${id}/`, { fo: "json" }));
    const resources = [
      ...(Array.isArray(item?.resources) ? item.resources : []),
      ...(Array.isArray((item?.item as Record<string, unknown> | undefined)?.resources) ? ((item.item as Record<string, unknown>).resources as unknown[]) : []),
    ] as Record<string, unknown>[];
    const textFile = resources.map((r) => r?.text_file).find((u): u is string => typeof u === "string" && LOC_TEXT_RE.test(u));
    if (!textFile) throw new IAHttpError("This Library of Congress item has no public text file");
    // Read bytes, not characters: a little more than needed, then cut on characters.
    const slice = await c.getText(textFile, { range: { offset, length: Math.min(maxChars * 2, 60_000) } });
    let text = cleanBody(slice.text);
    if (offset > 0) text = text.replace(/^\uFFFD+/, "");
    text = text.slice(0, maxChars);
    const bytes = Buffer.byteLength(text, "utf8");
    const end = offset + bytes;
    const meta = (item?.item ?? {}) as Record<string, unknown>;
    return {
      source: "loc" as const,
      id,
      title: cleanText(meta.title ?? (item as { title?: unknown }).title, 300),
      page_url: `https://www.loc.gov/item/${id}/`,
      offset,
      bytes_returned: bytes,
      total_bytes: slice.total ?? null,
      next_offset: slice.total !== undefined && end < slice.total ? end : null,
      text_file: textFile,
      license: TERMS.loc.license_default,
      rights: cleanText(meta.rights ?? (item as { rights?: unknown }).rights, 400),
      injection_flags: looksLikeInjection(text),
      text,
    };
  }
}

/** Rendered Wikisource HTML to readable text: drop page numbers, references and navigation, keep paragraphs. */
export function wikisourceText(html: string): string {
  let h = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<span[^>]*class="[^"]*\b(pagenum|ws-pagenum|reference|mw-editsection)\b[^"]*"[^>]*>[\s\S]*?<\/span>/gi, " ")
    .replace(/<sup[^>]*class="[^"]*reference[^"]*"[^>]*>[\s\S]*?<\/sup>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|dd|dt)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n");
  h = stripHtml(h).replace(/&#(\d+);/g, (_, n) => {
    const c = Number(n);
    return c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : " ";
  });
  return cleanBody(h)
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function locResult(d: Record<string, unknown>): LibraryResult | null {
  const url = typeof d.url === "string" ? d.url : "";
  const m = /^https?:\/\/www\.loc\.gov\/item\/([A-Za-z0-9._-]{3,80})\/?$/.exec(url);
  if (!m) return null;
  const id = m[1]!;
  const item = (d.item ?? {}) as Record<string, unknown>;
  const title = cleanText(item.title ?? d.title, 300).replace(/[,/;:]\s*$/, "");
  const resources = Array.isArray(d.resources) ? (d.resources as Record<string, unknown>[]) : [];
  const hasText = resources.some((r) => typeof r?.text_file === "string" && LOC_TEXT_RE.test(r.text_file));
  const restricted = d.access_restricted === true;
  const year = Number(String(item.date ?? d.date ?? "").slice(0, 4)) || null;
  return {
    source: "loc",
    id,
    title,
    authors: strList(item.contributors ?? d.contributor, 4).map((a) => a.replace(/,?\s*\d{4}-\d{0,4}\.?$/, "").replace(/\.$/, "")),
    year,
    language: strList(item.language ?? d.language, 2, 20).join(", "),
    subjects: strList(item.subjects ?? d.subject, 6, 80),
    license: restricted
      ? { status: "metadata_only", label: "Access restricted at the Library of Congress" }
      : hasText
        ? { status: "check", label: "Digitized by the Library of Congress; check the item's rights statement before reuse" }
        : { status: "metadata_only", label: "Catalog record (no public text)" },
    page_url: `https://www.loc.gov/item/${id}/`,
    read: hasText && !restricted ? [{ tool: "library_read_text", args: { source: "loc", id } }] : null,
    ids: { oclc: strList(d.number_oclc, 2, 20), lccn: strList(d.number_lccn, 2, 30) },
    injection_flags: looksLikeInjection(title),
  };
}

/** Open Library filters languages by MARC code (eng, fre, ger...). */
function toMarc(lang: string): string {
  const map: Record<string, string> = { en: "eng", fr: "fre", de: "ger", es: "spa", it: "ita", pt: "por", ru: "rus", zh: "chi", ja: "jpn", ar: "ara", ur: "urd", hi: "hin", nl: "dut", la: "lat", el: "gre" };
  return map[lang] ?? lang;
}
