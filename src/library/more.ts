/**
 * The second group of free libraries: Standard Ebooks, LibriVox, OpenStax, the Open Textbook
 * Library, DOAB, Google Books, DPLA and Europeana. Each function talks to one library through
 * its own client (host allowlist and rate limit) and returns results in the shared shape.
 * Response shapes were checked live on 2026-12-23, except DOAB (it refuses cloud servers) and
 * DPLA (it needs a key), which follow their published documentation.
 */
import type { LibraryKeys } from "../config.js";
import { IAHttpError, type IAClient } from "../http.js";
import { cleanText, looksLikeInjection } from "../sanitize.js";
import type { LibraryResult } from "./index.js";
import { licenseFromName, rightsUrlLicense, type License } from "./terms.js";

export interface SourceHits {
  total: number;
  results: LibraryResult[];
}

const DAY_MS = 24 * 3600_000;

const list = (v: unknown, n: number, len = 120): string[] =>
  (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).slice(0, n).map((x) => cleanText(x, len)).filter(Boolean);

const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);

/** True if every query word starts a word in the haystack. */
function matches(query: string, hay: string): number {
  const q = words(query.replace(/\b(AND|OR|NOT)\b/g, " "));
  if (!q.length) return 0;
  const h = ` ${words(hay).join(" ")} `;
  return q.every((t) => h.includes(` ${t}`)) ? q.length : 0;
}

const yearOf = (v: unknown): number | null => {
  const m = /\b(\d{4})\b/.exec(String(v ?? ""));
  const y = m ? Number(m[1]) : NaN;
  return y > 0 && y <= new Date().getUTCFullYear() + 1 ? y : null;
};

/** A link is kept only if it is https on the library's own host. */
const safeUrl = (u: unknown, host: RegExp): string => {
  if (typeof u !== "string") return "";
  try {
    const p = new URL(u.replace(/^http:/, "https:"));
    return p.protocol === "https:" && host.test(p.hostname) && !p.username && !p.password ? p.toString() : "";
  } catch {
    return "";
  }
};

const result = (r: Omit<LibraryResult, "injection_flags" | "ids"> & { ids?: LibraryResult["ids"] }, ...texts: string[]): LibraryResult => ({
  ...r,
  ids: r.ids ?? {},
  injection_flags: looksLikeInjection(r.title, ...texts),
});

function xmlDecode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d{1,7});/g, (_, d) => safeChar(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
const safeChar = (c: number) => (c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : " ");
const tag = (xml: string, name: string) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? xmlDecode(m[1]!) : "";
};

// ---------------- Standard Ebooks ----------------

const SE_BOOK_RE = /^https:\/\/standardebooks\.org\/ebooks\/[a-z0-9-]+(\/[a-z0-9-]+){1,3}$/;

/** Standard Ebooks entries from an Atom feed. */
export function parseStandardEbooksAtom(xml: string): LibraryResult[] {
  const out: LibraryResult[] = [];
  for (const entry of xml.split("<entry>").slice(1, 301)) {
    const id = tag(entry, "id").trim();
    if (!SE_BOOK_RE.test(id)) continue;
    const title = cleanText(tag(entry, "title"), 300);
    const authors = [...entry.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/g)].map((m) => cleanText(xmlDecode(m[1]!), 120)).slice(0, 5);
    const subjects = [...entry.matchAll(/<category [^>]*term="([^"]{1,200})"/g)].map((m) => cleanText(xmlDecode(m[1]!), 100)).slice(0, 6);
    const summary = cleanText(tag(entry, "summary"), 400);
    out.push(
      result(
        {
          source: "standardebooks",
          id: id.slice("https://standardebooks.org/ebooks/".length),
          title,
          authors,
          year: null,
          language: "en",
          subjects,
          license: { status: "public_domain", label: "Public domain in the USA (Standard Ebooks, CC0 for their own work)" },
          page_url: id,
          read: null,
          format: "ebook",
        },
        summary,
      ),
    );
  }
  return out;
}

export async function standardEbooksSearch(c: IAClient, keys: LibraryKeys, query: string, limit: number, cache: { at: number; rows: LibraryResult[] } | null) {
  if (keys.standardEbooksEmail) {
    // Patrons Circle: HTTP Basic with the member's email and an empty password, as Standard Ebooks documents.
    const auth = `Basic ${Buffer.from(`${keys.standardEbooksEmail}:`).toString("base64")}`;
    const url = c.url("standardebooks.org", "/feeds/atom/all", { query, "per-page": Math.min(limit * 2, 48) });
    let xml: string;
    try {
      xml = (await c.getText(url, { accept: "application/atom+xml", headers: { Authorization: auth } })).text;
    } catch (err) {
      if (err instanceof IAHttpError && err.status === 401) throw new IAHttpError("Standard Ebooks didn't accept the Patrons Circle email in SHIPHIP_STANDARD_EBOOKS_EMAIL");
      throw err;
    }
    const rows = parseStandardEbooksAtom(xml);
    return { hits: { total: rows.length, results: rows.slice(0, limit) }, cache };
  }
  let rows = cache && Date.now() - cache.at < DAY_MS / 4 ? cache.rows : null;
  if (!rows) {
    const xml = (await c.getText(c.url("standardebooks.org", "/feeds/atom/new-releases"), { accept: "application/atom+xml" })).text;
    rows = parseStandardEbooksAtom(xml);
    cache = { at: Date.now(), rows };
  }
  const hits = rows
    .map((r) => ({ r, s: matches(query, `${r.title} ${r.authors.join(" ")} ${r.subjects.join(" ")}`) }))
    .filter((x) => x.s > 0)
    .map((x) => x.r);
  return { hits: { total: hits.length, results: hits.slice(0, limit) }, cache };
}

// ---------------- LibriVox ----------------

export async function librivoxSearch(c: IAClient, query: string, limit: number): Promise<SourceHits> {
  const q = cleanText(query.replace(/\b(AND|OR|NOT)\b/g, " "), 120).replace(/\s+/g, " ");
  const get = async (params: Record<string, string | number>) => {
    try {
      const res = await c.getJson<{ books?: Record<string, unknown>[] }>(c.url("librivox.org", "/api/feed/audiobooks/", { ...params, format: "json", limit }));
      return Array.isArray(res?.books) ? res.books : [];
    } catch (err) {
      if (err instanceof IAHttpError && err.status === 404) return []; // LibriVox answers 404 for "no matches"
      throw err;
    }
  };
  // LibriVox matches whole titles; a leading ^ matches titles that start with the query.
  let books = await get({ title: `^${q}` });
  // A single word that starts no title may be an author's last name.
  if (!books.length && /^[\p{L}'-]{2,40}$/u.test(q)) books = await get({ author: q });
  const results = books
    .map((b): LibraryResult | null => {
      const id = String(b.id ?? "");
      if (!/^\d{1,7}$/.test(id)) return null;
      const t = cleanText(b.title, 300);
      const authors = (Array.isArray(b.authors) ? (b.authors as Record<string, unknown>[]) : [])
        .map((a) => cleanText(`${a.first_name ?? ""} ${a.last_name ?? ""}`, 120))
        .filter(Boolean)
        .slice(0, 5);
      const page = safeUrl(b.url_librivox, /^librivox\.org$/) || `https://librivox.org/search?q=${encodeURIComponent(t)}`;
      const iaUrl = safeUrl(b.url_iarchive, /^(www\.)?archive\.org$/);
      const ia = /\/details\/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})$/.exec(iaUrl)?.[1];
      return result({
        source: "librivox",
        id,
        title: t,
        authors,
        year: yearOf(b.copyright_year),
        language: cleanText(b.language, 30),
        subjects: [],
        license: { status: "public_domain", label: "Public-domain audiobook (LibriVox)" },
        page_url: page,
        read: null,
        format: "audiobook",
        duration: cleanText(b.totaltime, 12) || undefined,
        ids: ia ? { ia: [ia] } : {},
      });
    })
    .filter((r): r is LibraryResult => r !== null);
  return { total: results.length, results };
}

// ---------------- OpenStax ----------------

const OPENSTAX_DETAILS_RE = /^openstax\.org$/;

export function parseOpenStax(items: Record<string, unknown>[]): LibraryResult[] {
  return items
    .filter((b) => b.book_state === "live" || b.book_state === "new_edition_available")
    .map((b): LibraryResult | null => {
      const meta = (b.meta ?? {}) as Record<string, unknown>;
      const slug = typeof meta.slug === "string" && /^[a-z0-9-]{2,120}$/.test(meta.slug) ? meta.slug : null;
      if (!slug) return null;
      const t = cleanText(b.title, 200);
      const authors = (Array.isArray(b.authors) ? (b.authors as Record<string, unknown>[]) : [])
        .map((a) => cleanText((a.value as Record<string, unknown> | undefined)?.name, 120))
        .filter(Boolean)
        .slice(0, 5);
      const subjects = (Array.isArray(b.book_subjects) ? (b.book_subjects as Record<string, unknown>[]) : []).map((s) => cleanText(s.subject_name, 60)).filter(Boolean).slice(0, 4);
      const licenseName = cleanText(b.license_name, 120);
      const license: License = licenseName ? { ...licenseFromName(licenseName), details: safeUrl(b.license_url, /^creativecommons\.org$/) || undefined } : { status: "open_license", label: "Creative Commons (see the book page)" };
      const online = safeUrl(b.webview_rex_link, OPENSTAX_DETAILS_RE);
      return result({
        source: "openstax",
        id: slug,
        title: t,
        authors,
        year: yearOf(b.publish_date),
        language: cleanText(meta.locale, 10) || "en",
        subjects,
        license,
        page_url: `https://openstax.org/details/books/${slug}`,
        read: null,
        format: "textbook",
        read_online: online || undefined,
      });
    })
    .filter((r): r is LibraryResult => r !== null);
}

export async function openStaxSearch(c: IAClient, query: string, limit: number, cache: { at: number; rows: LibraryResult[] } | null) {
  let rows = cache && Date.now() - cache.at < DAY_MS ? cache.rows : null;
  if (!rows) {
    const url = c.url("openstax.org", "/apps/cms/api/v2/pages/", {
      type: "books.Book",
      fields: "title,book_state,license_name,license_url,webview_rex_link,book_subjects,authors,publish_date",
      limit: 250,
    });
    const res = await c.getJson<{ items?: Record<string, unknown>[] }>(url);
    rows = parseOpenStax(Array.isArray(res?.items) ? res.items : []);
    cache = { at: Date.now(), rows };
  }
  const hits = rows
    .map((r) => ({ r, s: matches(query, `${r.title} ${r.subjects.join(" ")} ${r.authors.join(" ")}`) + (matches(query, r.title) ? 2 : 0) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.r);
  return { hits: { total: hits.length, results: hits.slice(0, limit) }, cache };
}

// ---------------- Open Textbook Library ----------------

export async function otlSearch(c: IAClient, query: string, limit: number): Promise<SourceHits> {
  const url = c.url("open.umn.edu", "/opentextbooks/textbooks.json", { q: query });
  const res = await c.getJson<{ data?: Record<string, unknown>[]; links?: { total_count?: number } }>(url);
  const data = Array.isArray(res?.data) ? res.data : [];
  const results = data
    .slice(0, limit)
    .map((b): LibraryResult | null => {
      const page = safeUrl(b.url, /^open\.umn\.edu$/);
      if (!page.startsWith("https://open.umn.edu/opentextbooks/textbooks/")) return null;
      const t = cleanText(b.title, 300);
      const ed = cleanText(b.edition_statement, 30);
      // Authors only: people who wrote reviews are left out on purpose.
      const authors = (Array.isArray(b.contributors) ? (b.contributors as Record<string, unknown>[]) : [])
        .filter((p) => /author|editor/i.test(String(p.contribution ?? "")))
        .map((p) => cleanText([p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" "), 120))
        .filter(Boolean)
        .slice(0, 5);
      const isbn = cleanText(b.isbn13, 20);
      return result(
        {
          source: "otl",
          id: String(b.id ?? ""),
          title: ed ? `${t} (${ed})` : t,
          authors,
          year: yearOf(b.copyright_year),
          language: cleanText(b.language, 10),
          subjects: (Array.isArray(b.subjects) ? (b.subjects as Record<string, unknown>[]) : []).map((s) => cleanText(s.name, 60)).filter(Boolean).slice(0, 4),
          license: licenseFromName(cleanText(b.license, 80)),
          page_url: page,
          read: null,
          format: "textbook",
          ids: /^\d{13}$/.test(isbn) ? { isbn: [isbn] } : {},
        },
        cleanText(b.description, 300),
      );
    })
    .filter((r): r is LibraryResult => r !== null);
  return { total: typeof res?.links?.total_count === "number" ? res.links.total_count : results.length, results };
}

// ---------------- DOAB ----------------

export async function doabSearch(c: IAClient, query: string, limit: number): Promise<SourceHits> {
  const url = c.url("directory.doabooks.org", "/rest/search", { query, expand: "metadata", limit });
  let res: unknown;
  try {
    res = await c.getJson(url);
  } catch (err) {
    if (err instanceof IAHttpError && err.status === 403) {
      throw new IAHttpError("DOAB refused this network (its API only allows some addresses, and refuses cloud servers). It may work from a home or office connection.", 403);
    }
    throw err;
  }
  const items = (Array.isArray(res) ? res : []) as Record<string, unknown>[];
  const results = items
    .slice(0, limit)
    .map((it): LibraryResult | null => {
      const handle = cleanText(it.handle, 40);
      if (!/^20\.500\.12854\/\d{1,9}$/.test(handle)) return null;
      const md = (Array.isArray(it.metadata) ? (it.metadata as Record<string, unknown>[]) : []).slice(0, 300);
      const get = (re: RegExp) => md.filter((m) => re.test(String(m.key ?? ""))).map((m) => String(m.value ?? ""));
      const t = cleanText(get(/^dc\.title$/)[0] ?? it.name, 300);
      const rights = [...get(/^dc\.rights(\.uri)?$/), ...get(/^oapen\.license/i)];
      const ccUrl = rights.find((r) => /creativecommons\.org|rightsstatements\.org/i.test(r));
      const license: License = ccUrl ? rightsUrlLicense(ccUrl) : { status: "free_to_read", label: "Open access (license on the book's DOAB page)" };
      const isbn = get(/isbn/i)
        .map((v) => v.replace(/[^0-9X]/gi, ""))
        .filter((v) => /^(\d{9}[\dX]|\d{13})$/i.test(v))
        .slice(0, 3);
      return result({
        source: "doab",
        id: handle,
        title: t,
        authors: [...get(/^dc\.contributor\.author$/), ...get(/^dc\.contributor\.editor$/)].map((a) => cleanText(a, 120)).filter(Boolean).slice(0, 5),
        year: yearOf(get(/^dc\.date\.issued$/)[0]),
        language: cleanText(get(/^dc\.language/)[0], 20),
        subjects: get(/^dc\.subject/).map((s) => cleanText(s, 80)).filter(Boolean).slice(0, 5),
        license,
        page_url: `https://directory.doabooks.org/handle/${handle}`,
        read: null,
        format: "ebook",
        ids: isbn.length ? { isbn } : {},
      });
    })
    .filter((r): r is LibraryResult => r !== null);
  return { total: results.length, results };
}

// ---------------- Google Books ----------------

export async function googleBooksSearch(c: IAClient, key: string, query: string, limit: number, language?: string): Promise<SourceHits> {
  const url = c.url("www.googleapis.com", "/books/v1/volumes", { q: query, maxResults: limit, printType: "books", langRestrict: language });
  let res: { totalItems?: number; items?: Record<string, unknown>[]; error?: { message?: string } };
  try {
    // The key goes in a header, so it never appears in a URL or a log.
    res = await c.getJson(url, { headers: { "X-Goog-Api-Key": key }, allowErrorJson: true });
  } catch (err) {
    if (err instanceof IAHttpError && (err.status === 401 || err.status === 403)) {
      throw new IAHttpError("Google Books refused the key in SHIPHIP_GOOGLE_BOOKS_KEY (check that the Books API is enabled for its project)", err.status);
    }
    if (err instanceof IAHttpError && err.status === 429) throw new IAHttpError("The Google Books key has used its quota for today", 429);
    throw err;
  }
  if (res?.error) throw new IAHttpError(/api key/i.test(String(res.error.message)) ? "Google Books says the key in SHIPHIP_GOOGLE_BOOKS_KEY isn't valid" : `Google Books: ${cleanText(res.error.message, 160)}`);
  const items = Array.isArray(res?.items) ? res.items : [];
  const results = items
    .map((v): LibraryResult | null => {
      const id = String(v.id ?? "");
      if (!/^[A-Za-z0-9_-]{8,20}$/.test(id)) return null;
      const info = (v.volumeInfo ?? {}) as Record<string, unknown>;
      const access = (v.accessInfo ?? {}) as Record<string, unknown>;
      const view = String(access.viewability ?? "");
      const license: License =
        access.publicDomain === true
          ? { status: "public_domain", label: "Public domain, full view on Google Books" }
          : view === "ALL_PAGES"
            ? { status: "free_to_read", label: "Full view on Google Books" }
            : view === "PARTIAL"
              ? { status: "check", label: "Preview only on Google Books" }
              : { status: "metadata_only", label: "No preview on Google Books" };
      const ids = (Array.isArray(info.industryIdentifiers) ? (info.industryIdentifiers as Record<string, unknown>[]) : [])
        .filter((x) => /ISBN/.test(String(x.type)))
        .map((x) => cleanText(x.identifier, 20))
        .filter((x) => /^(\d{9}[\dX]|\d{13})$/.test(x));
      const t = cleanText([info.title, info.subtitle].filter(Boolean).join(": "), 300);
      return result(
        {
          source: "googlebooks",
          id,
          title: t,
          authors: list(info.authors, 5),
          year: yearOf(info.publishedDate),
          language: cleanText(info.language, 10),
          subjects: list(info.categories, 4, 80),
          license,
          page_url: `https://books.google.com/books?id=${id}`,
          read: null,
          format: "ebook",
          ids: ids.length ? { isbn: ids.slice(0, 3) } : {},
          provider: "Powered by Google Books",
        },
        cleanText(info.description, 300),
      );
    })
    .filter((r): r is LibraryResult => r !== null);
  return { total: typeof res?.totalItems === "number" ? res.totalItems : results.length, results };
}

// ---------------- DPLA ----------------

export async function dplaSearch(c: IAClient, key: string, query: string, limit: number): Promise<SourceHits> {
  // DPLA takes the key only as a query parameter. Errors never include the URL, and the
  // in-memory cache is the only place the URL is kept.
  const url = c.url("api.dp.la", "/v2/items", { q: query, page_size: limit, "sourceResource.type": "text", api_key: key });
  let res: { count?: number; docs?: Record<string, unknown>[] };
  try {
    res = await c.getJson(url);
  } catch (err) {
    if (err instanceof IAHttpError && (err.status === 401 || err.status === 403)) throw new IAHttpError("DPLA refused the key in SHIPHIP_DPLA_KEY", err.status);
    throw err;
  }
  const docs = Array.isArray(res?.docs) ? res.docs : [];
  const results = docs
    .map((d): LibraryResult | null => {
      const id = String(d.id ?? "");
      if (!/^[a-f0-9]{32}$/.test(id)) return null;
      const sr = (d.sourceResource ?? {}) as Record<string, unknown>;
      const date = (Array.isArray(sr.date) ? sr.date[0] : sr.date) as Record<string, unknown> | undefined;
      const rights = list(d.rights ?? sr.rights, 1, 300)[0] ?? "";
      const named = (v: unknown, n: number) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => cleanText(typeof x === "object" && x ? (x as Record<string, unknown>).name : x, 80)).filter(Boolean).slice(0, n);
      const provider = cleanText((d.dataProvider as Record<string, unknown> | undefined)?.name ?? d.dataProvider, 160);
      return result({
        source: "dpla",
        id,
        title: cleanText(list(sr.title, 1, 300)[0], 300),
        authors: list(sr.creator, 4),
        year: yearOf(date?.displayDate ?? date?.begin),
        language: named(sr.language, 2).join(", "),
        subjects: named(sr.subject, 5),
        license: /^https?:\/\//.test(rights) ? rightsUrlLicense(rights) : { status: "check", label: rights ? cleanText(rights, 160) : "Check the item's rights at the contributing institution" },
        page_url: `https://dp.la/item/${id}`,
        read: null,
        format: "item",
        provider: provider || undefined,
      });
    })
    .filter((r): r is LibraryResult => r !== null && r.title.length > 0);
  return { total: typeof res?.count === "number" ? res.count : results.length, results };
}

// ---------------- Europeana ----------------

export async function europeanaSearch(c: IAClient, key: string, query: string, limit: number): Promise<SourceHits> {
  const url = c.url("api.europeana.eu", "/record/v2/search.json", { query, rows: limit, profile: "standard", qf: "TYPE:TEXT" });
  let res: { totalResults?: number; items?: Record<string, unknown>[]; success?: boolean; error?: string };
  try {
    res = await c.getJson(url, { headers: { "X-Api-Key": key } });
  } catch (err) {
    if (err instanceof IAHttpError && (err.status === 401 || err.status === 403)) throw new IAHttpError("Europeana refused the key in SHIPHIP_EUROPEANA_KEY", err.status);
    throw err;
  }
  if (res?.success === false) throw new IAHttpError(`Europeana: ${cleanText(res.error, 160) || "search failed"}`);
  const items = Array.isArray(res?.items) ? res.items : [];
  const results = items
    .map((it): LibraryResult | null => {
      // Only the record id is used for links: Europeana's own links carry the API key.
      const id = String(it.id ?? "");
      if (!/^\/[A-Za-z0-9_]{1,40}\/[A-Za-z0-9_.-]{1,200}$/.test(id)) return null;
      const rights = list(it.rights, 1, 300)[0] ?? "";
      return result({
        source: "europeana",
        id,
        title: cleanText(list(it.title, 1, 300)[0], 300),
        authors: [...new Set(list(it.dcCreator, 6))].slice(0, 4),
        year: yearOf(list(it.year, 1, 10)[0]),
        language: [...new Set(list(it.dcLanguage ?? it.language, 3, 10))].join(", "),
        subjects: [],
        license: rights ? rightsUrlLicense(rights) : { status: "check", label: "Check the item's rights on Europeana" },
        page_url: `https://www.europeana.eu/item${id}`,
        read: null,
        format: "item",
        provider: cleanText(list(it.dataProvider, 1, 160)[0], 160) || undefined,
      });
    })
    .filter((r): r is LibraryResult => r !== null && r.title.length > 0);
  return { total: typeof res?.totalResults === "number" ? res.totalResults : results.length, results };
}

/** Used by tests to check a key never leaves through a result. */
export const KEYED_SOURCES = ["googlebooks", "dpla", "europeana"] as const;
export const keyFor = (keys: LibraryKeys, s: string): string | undefined =>
  s === "googlebooks" ? keys.googleBooks : s === "dpla" ? keys.dpla : s === "europeana" ? keys.europeana : undefined;

