import { IAClient, IAHttpError } from "./http.js";
import { SEARCH_FIELDS, assessDeep, assessSummary, summarizeSearchDoc, type Assessment, type DeepItem, type ItemSummary } from "./quality.js";
import { cleanText, cleanBody, looksLikeInjection } from "./sanitize.js";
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

  async waybackAvailable(lookupUrl: string, timestamp?: string) {
    const url = IAClient.buildUrl("archive.org", "/wayback/available", { url: lookupUrl, timestamp });
    const res = await this.client.getJson<{ archived_snapshots?: { closest?: Record<string, unknown> } }>(url);
    const c = res?.archived_snapshots?.closest;
    if (!c) return { archived: false as const };
    const snapUrl = String(c.url ?? "");
    return {
      archived: c.available === true,
      timestamp: cleanText(c.timestamp, 14),
      status: cleanText(c.status, 5),
      snapshot_url: /^https?:\/\/web\.archive\.org\//.test(snapUrl) ? snapUrl.replace(/^http:/, "https:") : "",
    };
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
