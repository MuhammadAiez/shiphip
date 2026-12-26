import { IAClient, IAHttpError } from "./http.js";
import { SEARCH_FIELDS, assessDeep, assessSummary, summarizeSearchDoc, type Assessment, type DeepItem, type ItemSummary } from "./quality.js";
import { cleanText, cleanBody, looksLikeInjection } from "./sanitize.js";
import { diffLines, pageTitle, pageToLines, type LineChange } from "./diff.js";
import { isoNoMs, quoteTerm } from "./validate.js";
import type { MediaType } from "./config.js";

export interface SearchFilters {
  text?: string;
  mediatypes?: MediaType[];
  collection?: string;
  from?: string; // already in IA form, e.g. 2026-12-19T00:00:00Z
  to?: string;
  dateField?: "publicdate" | "addeddate";
}

export function buildQuery(f: SearchFilters): string {
  const parts: string[] = [];
  if (f.text) parts.push(`(${f.text})`);
  if (f.mediatypes?.length) parts.push(`mediatype:(${f.mediatypes.join(" OR ")})`);
  if (f.collection) parts.push(`collection:${quoteTerm(f.collection)}`);
  if (f.from || f.to) {
    // archive.org's search does not honour relative ranges like now-1day; explicit UTC ranges only.
    const field = f.dateField ?? "publicdate";
    parts.push(`${field}:[${f.from ?? "1900-01-01T00:00:00Z"} TO ${f.to ?? isoNoMs(new Date())}]`);
  }
  // Negations (NOT / -field:) are refused by the scrape API (checked live 2026-12-20), so
  // sandbox uploads in test_collection are filtered out after the search, in quality.ts.
  return parts.length ? parts.join(" AND ") : "*:*";
}

interface ScrapeResponse {
  items?: Record<string, unknown>[];
  count?: number;
  total?: number;
  cursor?: string;
  error?: string;
}

export interface ScoredItem {
  item: ItemSummary;
  assessment: Assessment;
}

export class InternetArchive {
  constructor(public readonly client: IAClient) {}

  /** One page of the scrape API (cursor-based, no 10k paging limit). */
  async scrapePage(q: string, opts: { cursor?: string; count?: number; sort?: string; fields?: string[] } = {}): Promise<ScrapeResponse> {
    const url = IAClient.buildUrl("archive.org", "/services/search/v1/scrape", {
      q,
      fields: (opts.fields ?? SEARCH_FIELDS).join(","),
      sorts: opts.sort,
      count: Math.max(100, Math.min(10000, opts.count ?? 100)),
      cursor: opts.cursor,
    });
    const res = await this.client.getJson<ScrapeResponse>(url, { cache: !opts.cursor });
    if (res && typeof res.error === "string") throw new Error(`archive.org search error: ${cleanText(res.error, 200)}`);
    return res ?? {};
  }

  async countOnly(q: string): Promise<number> {
    const url = IAClient.buildUrl("archive.org", "/services/search/v1/scrape", { q, total_only: "true" });
    const res = await this.client.getJson<ScrapeResponse>(url);
    return typeof res?.total === "number" ? res.total : 0;
  }

  async search(f: SearchFilters, limit: number, sort = "publicdate desc", sample = 100): Promise<{ total: number; results: ScoredItem[] }> {
    const q = buildQuery(f);
    const page = await this.scrapePage(q, { count: Math.max(100, Math.min(1000, sample)), sort });
    const docs = (page.items ?? []).slice(0, limit);
    return {
      total: page.total ?? docs.length,
      results: docs.map((d) => {
        const item = summarizeSearchDoc(d);
        return { item, assessment: assessSummary(item) };
      }),
    };
  }

  /** Walk all pages of a query up to maxItems, calling onPage for each batch. */
  async scrapeAll(q: string, maxItems: number, sort: string, onPage: (docs: Record<string, unknown>[]) => void): Promise<{ total: number; scanned: number }> {
    let cursor: string | undefined;
    let scanned = 0;
    let total = 0;
    do {
      const page = await this.scrapePage(q, { cursor, count: 1000, sort });
      total = cursor ? total : page.total ?? 0;
      const docs = page.items ?? [];
      scanned += docs.length;
      onPage(docs);
      cursor = page.cursor;
      if (!docs.length) break;
    } while (cursor && scanned < maxItems);
    return { total, scanned };
  }

  async metadata(identifier: string): Promise<Record<string, unknown>> {
    const url = IAClient.buildUrl("archive.org", `/metadata/${encodeURIComponent(identifier)}`, { extended_err: 1 });
    const md = await this.client.getJson<Record<string, unknown> | unknown[]>(url);
    return Array.isArray(md) ? {} : (md ?? {});
  }

  async validate(identifier: string): Promise<{ item: DeepItem | null; assessment: Assessment }> {
    return assessDeep(await this.metadata(identifier));
  }

  /**
   * The snapshot closest to a time. Under load the availability API answers "no snapshot" for
   * pages that have thousands, so an empty answer is confirmed with the capture index (CDX).
   * If the index can't be reached either, this throws: "unknown" must never read as "not archived".
   */
  async waybackAvailable(lookupUrl: string, timestamp?: string) {
    const url = IAClient.buildUrl("archive.org", "/wayback/available", { url: lookupUrl, timestamp });
    const res = await this.client.getJson<{ archived_snapshots?: { closest?: Record<string, unknown> } }>(url);
    const c = res?.archived_snapshots?.closest;
    if (!c) return this.waybackFromIndex(lookupUrl, timestamp);
    const snapUrl = String(c.url ?? "");
    return {
      archived: c.available === true,
      timestamp: cleanText(c.timestamp, 14),
      status: cleanText(c.status, 5),
      snapshot_url: /^https?:\/\/web\.archive\.org\//.test(snapUrl) ? snapUrl.replace(/^http:/, "https:") : "",
    };
  }

  private async waybackFromIndex(lookupUrl: string, timestamp?: string) {
    const newest = (to?: string) => this.cdx(lookupUrl, { to, limit: 1, matchType: "exact", onlyOk: true, collapseDigest: false });
    let row: Awaited<ReturnType<InternetArchive["cdx"]>>[number] | undefined;
    try {
      row = (await newest(timestamp))[0] ?? (timestamp ? (await newest())[0] : undefined);
    } catch (e) {
      const why = e instanceof IAHttpError ? ` (${e.message})` : "";
      throw new IAHttpError(`The Wayback Machine couldn't confirm whether this page is archived${why}. That is not a "no"; try again in a minute.`);
    }
    if (!row?.snapshot_url) return { archived: false as const };
    return { archived: true, timestamp: row.timestamp, status: row.status, snapshot_url: row.snapshot_url };
  }

  async cdx(lookupUrl: string, opts: { from?: string; to?: string; limit: number; matchType: "exact" | "prefix" | "host" | "domain"; onlyOk: boolean; collapseDigest: boolean }) {
    const u = new URL(IAClient.buildUrl("web.archive.org", "/cdx/search/cdx", {
      url: lookupUrl,
      output: "json",
      fl: "timestamp,original,mimetype,statuscode,digest,length",
      matchType: opts.matchType,
      from: opts.from,
      to: opts.to,
      limit: -Math.abs(opts.limit), // newest captures
    }));
    if (opts.onlyOk) u.searchParams.append("filter", "statuscode:200");
    if (opts.collapseDigest) u.searchParams.append("collapse", "digest");
    const rows = await this.client.getJson<unknown>(u.toString());
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const [header, ...data] = rows as unknown[][];
    const keys = (header ?? []).map((h) => String(h));
    return data
      .filter((r) => Array.isArray(r) && r.length === keys.length)
      .map((r) => {
        const o: Record<string, string> = {};
        keys.forEach((k, i) => (o[k] = cleanText(r[i], 500)));
        const ts = o.timestamp ?? "";
        return {
          timestamp: ts,
          original: o.original ?? "",
          mimetype: o.mimetype ?? "",
          status: o.statuscode ?? "",
          length: o.length ?? "",
          digest: o.digest ?? "",
          snapshot_url: /^\d{14}$/.test(ts) ? `https://web.archive.org/web/${ts}/${o.original ?? ""}` : "",
        };
      })
      .reverse();
  }

  /**
   * Read a slice of a text file that belongs to an item (OCR text of a book, subtitles,
   * a CSV, a README...). The file must be listed in the item's own metadata, so an agent
   * can't use this to reach anything else.
   */
  async readText(identifier: string, opts: { file?: string; offset: number; maxBytes: number }): Promise<ReadTextResult> {
    const md = await this.metadata(identifier);
    const files = Array.isArray(md.files) ? (md.files as Record<string, unknown>[]) : [];
    if (!files.length) throw new IAHttpError(typeof md.error === "string" ? "Item is not available" : "Item not found or has no files");
    const textFiles = files
      .filter((f) => typeof f.name === "string" && TEXT_EXT_RE.test(String(f.name)) && !/_files\.xml$|_meta\.xml$|_reviews\.xml$/i.test(String(f.name)))
      .map((f) => ({ name: String(f.name), format: cleanText(f.format, 40), size: Number(f.size) || null }));
    let chosen: (typeof textFiles)[number] | undefined;
    if (opts.file) {
      chosen = textFiles.find((f) => f.name === opts.file);
      if (!chosen) {
        throw new IAHttpError(
          `"${cleanText(opts.file, 120)}" is not a readable text file of this item. Readable files: ${textFiles.slice(0, 15).map((f) => f.name).join(", ") || "none"}`,
        );
      }
    } else {
      const rank = (f: (typeof textFiles)[number]) =>
        f.format === "DjVuTXT" ? 0 : /\.txt$/i.test(f.name) ? 1 : /\.(md|srt|vtt)$/i.test(f.name) ? 2 : /\.(csv|tsv|json|jsonl)$/i.test(f.name) ? 3 : 4;
      chosen = [...textFiles].sort((a, b) => rank(a) - rank(b))[0];
      if (!chosen) throw new IAHttpError("This item has no text file to read (no OCR text, subtitles, CSV or similar)");
    }
    const url = `https://archive.org/download/${encodeURIComponent(identifier)}/${chosen.name.split("/").map(encodeURIComponent).join("/")}`;
    const slice = await this.client.getTextRange(url, opts.offset, opts.maxBytes);
    const isHtml = /\.html?$/i.test(chosen.name);
    let text = cleanBody(slice.text, isHtml);
    // A byte range can start in the middle of a multi-byte character; drop a broken first char.
    if (opts.offset > 0) text = text.replace(/^\uFFFD+/, "");
    const total = slice.total ?? chosen.size ?? undefined;
    const end = opts.offset + Buffer.byteLength(slice.text, "utf8");
    return {
      identifier,
      file: chosen.name,
      format: chosen.format,
      offset: opts.offset,
      bytes_returned: Buffer.byteLength(slice.text, "utf8"),
      total_bytes: total ?? null,
      next_offset: total !== undefined && end < total ? end : null,
      download_url: url,
      other_text_files: textFiles.filter((f) => f.name !== chosen!.name).slice(0, 10).map((f) => f.name),
      injection_flags: looksLikeInjection(text),
      text,
    };
  }

  /** Pauses between tries when the search backend turns a query away. */
  searchRetryDelaysMs = [2_000, 4_000, 8_000];

  /**
   * archive.org's newer search service ("page production"). Backends used here, checked
   * live on 2026-12-22: tvs (TV news closed captions) and fts (full text of texts).
   */
  async pageSearch(
    backend: "tvs" | "fts",
    userQuery: string,
    opts: { hitsPerPage: number; page?: number; filterMap?: Record<string, Record<string, string>>; sort?: string; timeoutMs?: number; retries?: number },
  ) {
    const url = IAClient.buildUrl("archive.org", "/services/search/beta/page_production/", {
      service_backend: backend,
      user_query: userQuery,
      hits_per_page: opts.hitsPerPage,
      page: opts.page && opts.page > 1 ? opts.page : undefined,
      filter_map: opts.filterMap ? JSON.stringify(opts.filterMap) : undefined,
      sort: opts.sort,
    });
    const failed = (r: PageProductionResponse) => !!r?.response?.errors?.length || r?.response?.header?.succeeded === false;
    const started = Date.now();
    const budget = opts.timeoutMs ?? 55_000;
    let res: PageProductionResponse;
    for (let attempt = 0; ; attempt++) {
      res = await this.client.getJson<PageProductionResponse>(url, { timeoutMs: opts.timeoutMs && budget - (Date.now() - started), retries: opts.retries ?? 1, allowErrorJson: true });
      if (!failed(res)) break;
      const msg = (res.response?.errors ?? []).map((e) => cleanText(e?.message, 160)).filter(Boolean).join("; ") || "search failed";
      // Its backend has bad spells when it turns new queries away, some seconds long, some minutes (2026-12-26): wait, then ask again.
      if (!/backend encountered|HTTP 5\d\d/i.test(msg)) throw new IAHttpError(`archive.org search refused the query: ${msg}`);
      const wait = this.searchRetryDelaysMs[attempt];
      // A real search takes about 15 s, so don't start one that can't finish.
      if (wait === undefined || Date.now() - started + wait > budget - 15_000) {
        throw new SearchBusyError();
      }
      await new Promise((r) => setTimeout(r, wait));
    }
    const hits = res?.response?.body?.hits;
    return { total: typeof hits?.total === "number" ? hits.total : 0, hits: Array.isArray(hits?.hits) ? hits!.hits : [] };
  }

  /** Search TV news closed captions. Returns clips with the matching caption text. */
  async tvSearch(f: { query: string; channel?: string; from?: string; to?: string; sort: "relevance" | "newest" | "oldest"; limit: number; page: number }) {
    const q = `(${f.query})${f.channel ? ` AND creator:${f.channel}` : ""}`;
    const date: Record<string, string> = {};
    if (f.from) date[f.from] = "gte";
    if (f.to) date[f.to] = "lte";
    const { total, hits } = await this.pageSearch("tvs", q, {
      hitsPerPage: f.limit,
      page: f.page,
      filterMap: Object.keys(date).length ? { date } : undefined,
      sort: f.sort === "newest" ? "date:desc" : f.sort === "oldest" ? "date:asc" : undefined,
    });
    return { total, clips: hits.map(tvClip).filter((c): c is TvClip => c !== null) };
  }

  /**
   * Search scholarly papers that the Internet Archive itself holds (collection "journals":
   * PubMed Central, arXiv, DOI-mirrored papers, ChinaXiv and more, the same corpus behind
   * scholar.archive.org). fulltext=true searches inside the papers and returns matching passages.
   */
  async scholarSearch(f: { query: string; fulltext: boolean; yearFrom?: number; yearTo?: number; scope: "papers" | "all_texts"; limit: number }): Promise<{ total: number; mode: "fulltext" | "metadata"; papers: Paper[]; fulltext_unavailable?: boolean }> {
    const years = f.yearFrom || f.yearTo ? ` AND year:[${f.yearFrom ?? 1000} TO ${f.yearTo ?? 2100}]` : "";
    const scope = f.scope === "papers" ? " AND collection:journals" : "";
    if (f.fulltext) {
      // Full-text search can take tens of seconds on a cold query, so it gets a longer timeout.
      // Full-text search can take about 50 s on a cold query: one try, cut off before a client's usual 60 s limit.
      const hit = await this.pageSearch("fts", `(${f.query})${scope}${years}`, { hitsPerPage: f.limit, timeoutMs: 55_000, retries: 0 }).catch((err: unknown) => {
        if (err instanceof IAHttpError && /timed out/.test(err.message)) {
          throw new IAHttpError("archive.org's full-text search took too long. It is often slow on a first query; try again in a minute, or set fulltext to false to search titles and metadata.", undefined, true);
        }
        if (err instanceof SearchBusyError) return null;
        throw err;
      });
      // Titles and metadata are served by another system, so they still answer when full text doesn't.
      if (!hit) return { ...(await this.scholarSearch({ ...f, fulltext: false })), fulltext_unavailable: true };
      const { total, hits } = hit;
      return { total, mode: "fulltext" as const, papers: hits.map(paperHit).filter((p): p is Paper => p !== null) };
    }
    // Metadata search uses the advanced search API, which ranks by relevance (the scrape API can't).
    const q = `(${f.query})${f.scope === "papers" ? " AND collection:journals" : " AND mediatype:texts"}${years}`;
    const u = new URL(IAClient.buildUrl("archive.org", "/advancedsearch.php", { q, rows: f.limit, page: 1, output: "json" }));
    for (const fl of SEARCH_FIELDS) u.searchParams.append("fl[]", fl);
    const res = await this.client.getJson<{ response?: { numFound?: number; docs?: Record<string, unknown>[] }; error?: string }>(u.toString());
    if (res && typeof res.error === "string") throw new IAHttpError(`archive.org search error: ${cleanText(res.error, 200)}`);
    const docs = res?.response?.docs ?? [];
    return {
      total: res?.response?.numFound ?? docs.length,
      mode: "metadata" as const,
      papers: docs.map((d) => {
        const item = summarizeSearchDoc(d);
        const a = assessSummary(item);
        return {
          identifier: item.identifier,
          title: item.title,
          creators: item.creator ? [item.creator] : [],
          year: Number(item.date.slice(0, 4)) || null,
          collections: item.collections,
          url: item.url,
          original_source: "",
          file: "",
          matches: [] as string[],
          injection_flags: a.injection_flags,
        };
      }),
    };
  }

  /**
   * Exact-phrase search inside every digitized text archive.org holds (books, papers,
   * periodicals), oldest first, for the quote checker. Same full-text service and limits as
   * scholarSearch: one try, 55 s.
   */
  async quoteSearch(quote: string, opts: { yearTo?: number; limit: number }) {
    const phrase = `"${quote.replace(/"/g, "")}"`;
    const years = opts.yearTo ? ` AND year:[1000 TO ${opts.yearTo}]` : "";
    const { total, hits } = await this.pageSearch("fts", `${phrase}${years}`, { hitsPerPage: Math.min(opts.limit * 2, 20), sort: QUOTE_SORT, timeoutMs: 55_000, retries: 0 }).catch(
      (err: unknown) => {
        if (err instanceof IAHttpError && /timed out/.test(err.message)) {
          throw new IAHttpError("archive.org's full-text search took too long. It is often slow on a first query; try again in a minute.", undefined, true);
        }
        throw err;
      },
    );
    const papers = hits.map(paperHit).filter((p): p is Paper => p !== null);
    return { total, papers };
  }

  /** One capture per year (the first successful one), oldest first, from the Wayback CDX index. */
  async siteYears(lookupUrl: string): Promise<{ year: number; timestamp: string; original: string; digest: string; length: string; snapshot_url: string }[]> {
    const u = new URL(
      IAClient.buildUrl("web.archive.org", "/cdx/search/cdx", { url: lookupUrl, output: "json", fl: "timestamp,original,statuscode,digest,length", collapse: "timestamp:4", limit: 200 }),
    );
    u.searchParams.append("filter", "statuscode:200");
    const rows = await this.client.getJson<unknown>(u.toString(), { timeoutMs: 55_000, retries: 1 });
    if (!Array.isArray(rows) || rows.length < 2) return [];
    const [header, ...data] = rows as unknown[][];
    const keys = (header ?? []).map((h) => String(h));
    return data
      .filter((r) => Array.isArray(r) && r.length === keys.length)
      .map((r) => {
        const o: Record<string, string> = {};
        keys.forEach((k, i) => (o[k] = cleanText(r[i], 500)));
        return o;
      })
      .filter((o) => /^\d{14}$/.test(o.timestamp ?? "") && /^https?:\/\//.test(o.original ?? ""))
      .map((o) => ({
        year: Number(o.timestamp!.slice(0, 4)),
        timestamp: o.timestamp!,
        original: o.original!,
        digest: o.digest ?? "",
        length: o.length ?? "",
        snapshot_url: `https://web.archive.org/web/${o.timestamp}/${o.original}`,
      }));
  }

  /** Read one archived copy (raw, no Wayback toolbar). Only web.archive.org is contacted. */
  readSnapshot(timestamp: string, original: string) {
    if (!/^\d{14}$/.test(timestamp)) throw new IAHttpError("Not a Wayback timestamp");
    return this.client.getWaybackPage(`https://web.archive.org/web/${timestamp}id_/${original}`);
  }

  /** Find the archive.org copy of a paper by DOI (items named paper-doi-...). */
  async paperByDoi(doi: string) {
    const id = doiToIdentifier(doi);
    const { item, assessment } = await this.validate(id);
    return { doi, identifier: id, found: item !== null, item, assessment };
  }

  /**
   * Compare two Wayback snapshots of a page as text. Without timestamps, uses the two newest
   * captures whose content differs. Only archived copies are read; the live site is never contacted.
   */
  async waybackDiff(lookupUrl: string, opts: { from?: string; to?: string; maxChanges: number }): Promise<WaybackDiff> {
    let fromTs = opts.from;
    let toTs = opts.to;
    let original = lookupUrl;
    if (!fromTs || !toTs) {
      // Newest distinct-content captures (up to `to` when given), newest first.
      const caps = await this.cdx(lookupUrl, { limit: 8, matchType: "exact", onlyOk: true, collapseDigest: true, to: toTs });
      if (caps.length && caps[0]!.original) original = caps[0]!.original;
      if (!toTs) toTs = caps[0]?.timestamp;
      if (!fromTs) fromTs = caps.find((c) => c.timestamp !== toTs && c.digest !== caps[0]?.digest)?.timestamp ?? caps.find((c) => c.timestamp !== toTs)?.timestamp;
      if (!toTs || !fromTs) throw new IAHttpError("The Wayback Machine has fewer than two different captures of this URL, so there is nothing to compare");
    }
    if (fromTs === toTs) throw new IAHttpError("from and to are the same snapshot");
    if (fromTs > toTs) [fromTs, toTs] = [toTs, fromTs];
    const snap = (ts: string) => `https://web.archive.org/web/${ts}id_/${original}`;
    const [oldPage, newPage] = await Promise.all([this.client.getWaybackPage(snap(fromTs)), this.client.getWaybackPage(snap(toTs))]);
    const tsOf = (u: string, fallback: string) => /\/web\/(\d{1,14})/.exec(new URL(u).pathname)?.[1] ?? fallback;
    const oldLines = pageToLines(oldPage.text, oldPage.contentType);
    const newLines = pageToLines(newPage.text, newPage.contentType);
    const d = diffLines(oldLines, newLines);
    const changes = d.changes.slice(0, opts.maxChanges);
    const oldTs = tsOf(oldPage.finalUrl, fromTs);
    const newTs = tsOf(newPage.finalUrl, toTs);
    return {
      url: original,
      from: { timestamp: oldTs, snapshot_url: `https://web.archive.org/web/${oldTs}/${original}`, title: pageTitle(oldPage.text), lines: oldLines.length },
      to: { timestamp: newTs, snapshot_url: `https://web.archive.org/web/${newTs}/${original}`, title: pageTitle(newPage.text), lines: newLines.length },
      summary: { added: d.added, removed: d.removed, unchanged: d.unchanged, similarity: d.similarity, identical: d.added + d.removed === 0, approximate: d.approximate },
      changes,
      changes_truncated: d.changes.length > changes.length ? d.changes.length - changes.length : 0,
      injection_flags: looksLikeInjection(changes.filter((c) => c.op === "added").map((c) => c.text).join("\n")),
    };
  }
}

/** archive.org's search backend is turning requests away; the query itself is fine. */
export class SearchBusyError extends IAHttpError {
  constructor() {
    super("archive.org's full-text search is turning requests away right now. Nothing is wrong with the query; try again in a few minutes.", undefined, true);
  }
}

interface PageProductionResponse {
  response?: {
    header?: { succeeded?: boolean };
    errors?: { message?: string }[];
    body?: { hits?: { total?: number; returned?: number; hits?: PageHit[] } } | null;
  };
}

interface PageHit {
  hit_type?: string;
  fields?: Record<string, unknown>;
  highlight?: { text?: unknown[] };
}

export interface TvClip {
  identifier: string;
  title: string;
  channel: string;
  date: string;
  language: string;
  clip_url: string;
  start_sec: number | null;
  end_sec: number | null;
  caption_match: string;
  thumbnail_url: string;
  subjects: string[];
  injection_flags: string[];
}

export interface Paper {
  identifier: string;
  title: string;
  creators: string[];
  year: number | null;
  collections: string[];
  url: string;
  original_source: string;
  file: string;
  matches: string[];
  /** Scan page of the first match, when the full-text search gives one. */
  page?: number;
  injection_flags: string[];
}

/** archive.org marks search matches as {{{word}}}; show them as «word». */
function highlights(h: PageHit, maxEach = 400, maxCount = 5): string[] {
  const arr = Array.isArray(h.highlight?.text) ? h.highlight!.text : [];
  return arr
    .slice(0, maxCount)
    .map((t) => cleanText(String(t).replace(/\{\{\{/g, "«").replace(/\}\}\}/g, "»"), maxEach))
    .filter(Boolean);
}

function first(v: unknown): string {
  return cleanText(Array.isArray(v) ? v[0] : v, 200);
}

function tvClip(h: PageHit): TvClip | null {
  const f = h.fields ?? {};
  const id = cleanText(f.identifier, 120);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(id)) return null;
  const href = typeof f.__href__ === "string" ? f.__href__ : "";
  const m = /^\/details\/[A-Za-z0-9_.-]+\/start\/(\d+)\/end\/(\d+)/.exec(href);
  const img = typeof f.__img__ === "string" && /^\/download\/[A-Za-z0-9_.\/-]+\.jpg$/.test(f.__img__) ? `https://archive.org${f.__img__}` : "";
  const caption = highlights(h, 600, 3).join(" … ") || cleanText(f.cc_excerpt, 400);
  return {
    identifier: id,
    title: cleanText(f.title, 200),
    channel: first(f.creator),
    date: cleanText(f.date, 25).slice(0, 10),
    language: first(f.language),
    clip_url: m ? `https://archive.org/details/${id}/start/${m[1]}/end/${m[2]}` : `https://archive.org/details/${id}`,
    start_sec: m ? Number(m[1]) : null,
    end_sec: m ? Number(m[2]) : null,
    caption_match: caption,
    thumbnail_url: img,
    subjects: (Array.isArray(f.subject) ? f.subject : []).slice(0, 8).map((s) => cleanText(s, 60)).filter(Boolean),
    injection_flags: looksLikeInjection(caption, cleanText(f.title, 200)),
  };
}

function paperHit(h: PageHit): Paper | null {
  const f = h.fields ?? {};
  const id = cleanText(f.identifier, 120);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(id)) return null;
  const creators = (Array.isArray(f.creator) ? f.creator : f.creator ? [f.creator] : []).slice(0, 5).map((c) => cleanText(c, 200)).filter(Boolean);
  const src = typeof f.source === "string" && /^https?:\/\/[^\s]{4,300}$/.test(f.source) ? f.source.replace(/^http:/, "https:") : "";
  const matches = highlights(h);
  const title = cleanText(f.title, 300);
  return {
    identifier: id,
    title,
    creators,
    year: typeof f.year === "number" ? f.year : null,
    collections: (Array.isArray(f.collection) ? f.collection : []).slice(0, 5).map((c) => cleanText(c, 60)),
    url: `https://archive.org/details/${id}`,
    original_source: src,
    file: cleanText(f.file_basename, 200),
    matches,
    page: typeof f.page_num === "number" && f.page_num > 0 ? f.page_num : undefined,
    injection_flags: looksLikeInjection(title, ...matches),
  };
}

/** Sort for the quote checker's full-text search (checked live on 2026-12-24). */
const QUOTE_SORT: string | undefined = "year:asc";

/** 10.1098/rstl.1751.0090 -> paper-doi-10_1098_rstl_1751_0090 (archive.org's naming, checked 2026-12-22). */
export function doiToIdentifier(doi: string): string {
  return `paper-doi-${doi.trim().toLowerCase().replace(/[^a-z0-9-]/g, "_")}`.slice(0, 100);
}

export interface WaybackDiff {
  url: string;
  from: { timestamp: string; snapshot_url: string; title: string; lines: number };
  to: { timestamp: string; snapshot_url: string; title: string; lines: number };
  summary: { added: number; removed: number; unchanged: number; similarity: number; identical: boolean; approximate: boolean };
  changes: LineChange[];
  changes_truncated: number;
  injection_flags: string[];
}

const TEXT_EXT_RE = /\.(txt|md|csv|tsv|json|jsonl|xml|srt|vtt|ya?ml|html?)$/i;

export interface ReadTextResult {
  identifier: string;
  file: string;
  format: string;
  offset: number;
  bytes_returned: number;
  total_bytes: number | null;
  next_offset: number | null;
  download_url: string;
  other_text_files: string[];
  injection_flags: string[];
  text: string;
}