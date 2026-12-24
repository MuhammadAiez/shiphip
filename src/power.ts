/**
 * The five headline tools. Each one combines several sources into one answer an agent can
 * use straight away: quote checker, research pack, website time machine, dead link rescue,
 * and find a book everywhere. They only read, and everything they return is untrusted data.
 */
import { formatCitation, type CiteSource } from "./cite.js";
import { pageToLines } from "./diff.js";
import { IAHttpError } from "./http.js";
import type { InternetArchive, Paper, TvClip } from "./ia.js";
import { type Book, type Library, type LibraryResult, titleKey } from "./library/index.js";
import { isFreeToRead, licenseRank, TERMS, type SourceId } from "./library/terms.js";
import { extractLinks, urlProblem, type LinkCheck, type LinkFetcher } from "./linkcheck.js";
import { pageTitle } from "./diff.js";
import { cleanText, looksLikeInjection } from "./sanitize.js";

const today = () => new Date();
const apa = (s: CiteSource) => formatCitation(s, today()).apa;

function editionCitation(e: LibraryResult): string {
  return apa({
    title: e.title,
    authors: e.authors,
    year: e.year,
    publisher: e.source === "googlebooks" ? undefined : e.provider,
    site: TERMS[e.source].name,
    url: e.page_url,
    kind: e.format === "audiobook" ? "audiobook" : e.format === "item" ? "item" : e.source === "wikisource" ? "web" : "book",
    license: e.license.label,
  });
}

// ---------------- 1. Quote checker ----------------

export interface QuoteMatch {
  source: "archive.org full text" | "Wikisource" | "Google Books";
  title: string;
  authors: string[];
  year: number | null;
  url: string;
  passage: string;
  /** Scan page of the match, for archive.org texts. */
  page?: number;
  /** True when the catalog year is before printing was common (1500), which usually means a cataloging error. */
  date_doubtful?: boolean;
  citation: string;
  injection_flags: string[];
}

/** Normalize a pasted quote: straight quotes, single spaces, no surrounding quote marks. */
export function normalizeQuote(raw: string): string {
  return raw
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .replace(/"/g, "")
    .trim();
}

export async function quoteCheck(ia: InternetArchive, library: Library, raw: string, opts: { yearTo?: number; limit: number }) {
  const quote = normalizeQuote(raw);
  if (quote.split(" ").length < 3) throw new IAHttpError("Give at least 3 words of the quote, so the search is specific enough");
  if (quote.length > 200) throw new IAHttpError("Give at most 200 characters of the quote; a distinctive part works best");
  const per: Record<string, { returned?: number; total?: number; error?: string; skipped?: string }> = {};
  const matches: QuoteMatch[] = [];

  const jobs: Promise<void>[] = [];
  jobs.push(
    ia
      .quoteSearch(quote, { yearTo: opts.yearTo, limit: opts.limit })
      .then((r) => {
        per["archive.org full text"] = { total: r.total, returned: r.papers.length };
        for (const p of r.papers) matches.push(paperMatch(p));
      })
      .catch((e: unknown) => void (per["archive.org full text"] = { error: errMsg(e) })),
  );
  jobs.push(
    library
      .wikisourceSearch(`"${quote}"`, opts.limit, "en")
      .then((r) => {
        per.Wikisource = { total: r.total, returned: r.results.length };
        for (const w of r.results) {
          matches.push({
            source: "Wikisource",
            title: w.title,
            authors: w.authors,
            year: w.year,
            url: w.page_url,
            passage: "",
            citation: editionCitation(w),
            injection_flags: w.injection_flags,
          });
        }
      })
      .catch((e: unknown) => void (per.Wikisource = { error: errMsg(e) })),
  );
  if (library.hasKey("googlebooks")) {
    jobs.push(
      library
        .googleBooksQuote(quote, opts.limit)
        .then((r) => {
          per["Google Books"] = { total: r.total, returned: r.results.length };
          for (const g of r.results) {
            matches.push({ source: "Google Books", title: g.title, authors: g.authors, year: g.year, url: g.page_url, passage: "", citation: editionCitation(g), injection_flags: g.injection_flags });
          }
        })
        .catch((e: unknown) => void (per["Google Books"] = { error: errMsg(e) })),
    );
  } else per["Google Books"] = { skipped: "set SHIPHIP_GOOGLE_BOOKS_KEY to search Google Books too" };
  await Promise.all(jobs);

  for (const m of matches) if (m.year && m.year < 1500) m.date_doubtful = true;
  const dated = matches.filter((m) => m.year).sort((a, b) => a.year! - b.year!);
  const undated = matches.filter((m) => !m.year);
  const ordered = [...dated, ...undated].slice(0, opts.limit * 2);
  const earliest = dated.find((m) => !m.date_doubtful) ?? null;
  return {
    quote,
    earliest_found: earliest
      ? { year: earliest.year, title: earliest.title, authors: earliest.authors, source: earliest.source, url: earliest.url, page: earliest.page, passage: earliest.passage, citation: earliest.citation }
      : null,
    matches: ordered,
    per_source: per,
    caveats: [
      "This is the earliest match in the sources searched, not proof of who said it first. Older printings may exist that these sources don't hold.",
      "Dates and text come from scans and catalog records, and both can be wrong. Open the match and check the page before you rely on it.",
      "Matches dated before 1500 are marked date_doubtful and skipped for earliest_found, because such dates are usually cataloging errors (a volume number read as a year).",
    ],
  };
}

function paperMatch(p: Paper): QuoteMatch {
  return {
    source: "archive.org full text",
    title: p.title,
    authors: p.creators,
    year: p.year,
    url: p.url,
    passage: p.matches[0] ?? "",
    page: p.page,
    citation: apa({ title: p.title, authors: p.creators, year: p.year, site: "Internet Archive", url: p.url, kind: "book", license: "see the item" }),
    injection_flags: p.injection_flags,
  };
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "failed");

// ---------------- 2. Research pack ----------------

export async function researchPack(ia: InternetArchive, library: Library, topic: string, opts: { urls: string[]; perSection: number; yearFrom?: number; yearTo?: number }) {
  const per: Record<string, { returned?: number; error?: string }> = {};
  const fast: SourceId[] = ["gutenberg", "openlibrary", "wikisource", "standardebooks", "openstax", "otl", "doab", "googlebooks", "dpla", "europeana"];
  const [books, papers, tv, pages] = await Promise.all([
    library
      .search({ query: topic, sources: fast, limit: Math.min(opts.perSection, 5), freeOnly: true, checkHathi: false })
      .then((r) => {
        per.books = { returned: r.books.length };
        return r.books.slice(0, opts.perSection).map((b: Book) => {
          const best = b.editions[0]!;
          return {
            title: b.title,
            authors: b.authors,
            year: b.year,
            license: b.best_license.label,
            found_in: b.found_in,
            url: best.page_url,
            read: best.read,
            citation: editionCitation(best),
            injection_flags: best.injection_flags,
          };
        });
      })
      .catch((e: unknown) => ((per.books = { error: errMsg(e) }), [])),
    ia
      .scholarSearch({ query: topic, fulltext: false, scope: "papers", limit: opts.perSection, yearFrom: opts.yearFrom, yearTo: opts.yearTo })
      .then((r) => {
        per.papers = { returned: r.papers.length };
        return r.papers.map((p) => ({ title: p.title, authors: p.creators, year: p.year, url: p.url, citation: paperMatch(p).citation, injection_flags: p.injection_flags }));
      })
      .catch((e: unknown) => ((per.papers = { error: errMsg(e) }), [])),
    ia
      .tvSearch({ query: topic, sort: "relevance", limit: Math.min(opts.perSection, 8), page: 1, from: opts.yearFrom ? `${opts.yearFrom}-01-01` : undefined, to: opts.yearTo ? `${opts.yearTo}-12-31` : undefined })
      .then((r) => {
        per.tv_news = { returned: r.clips.length };
        return r.clips.map((c: TvClip) => ({
          title: c.title,
          channel: c.channel,
          date: c.date,
          clip_url: c.clip_url,
          said: c.caption_match,
          citation: apa({ title: c.title, authors: [c.channel], year: Number(c.date.slice(0, 4)) || null, site: "Internet Archive TV News Archive", url: c.clip_url, kind: "item", license: "news clip; quote briefly" }),
          injection_flags: c.injection_flags,
        }));
      })
      .catch((e: unknown) => ((per.tv_news = { error: errMsg(e) }), [])),
    Promise.all(
      opts.urls.slice(0, 5).map(async (u) => {
        try {
          const caps = await ia.siteYears(u);
          const first = caps[0];
          const last = caps[caps.length - 1];
          return {
            url: u,
            archived: caps.length > 0,
            first_capture: first ? { year: first.year, snapshot_url: first.snapshot_url } : null,
            latest_capture: last ? { year: last.year, snapshot_url: last.snapshot_url } : null,
            years_archived: caps.length,
            citation: first ? apa({ title: u, authors: [], year: first.year, site: "Internet Archive Wayback Machine", url: last!.snapshot_url, kind: "web", license: "archived web page" }) : "",
          };
        } catch (e) {
          return { url: u, archived: false, error: errMsg(e) };
        }
      }),
    ).then((r) => ((per.web_pages = { returned: r.length }), r)),
  ]);
  return {
    topic,
    sections: { books, papers, tv_news: tv, web_pages: pages },
    per_section: per,
    how_to_use: "Each entry has an APA citation. Use cite for MLA or BibTeX, library_read_text or ia_read_text to read, and ia_scholar_search with fulltext for passages inside papers.",
  };
}

// ---------------- 3. Website time machine ----------------

export async function siteHistory(ia: InternetArchive, url: string, opts: { readPages: number }) {
  const years = await ia.siteYears(url);
  if (!years.length) return { url, archived: false, years: [], summary: { years_archived: 0 }, read_note: "The Wayback Machine has no successful captures of this address." };
  // Read the page in a few years, spread from the first to the newest, to show how it changed.
  const n = Math.min(opts.readPages, years.length);
  const pick = new Set<number>();
  for (let i = 0; i < n; i++) pick.add(n === 1 ? years.length - 1 : Math.round((i * (years.length - 1)) / (n - 1)));
  let blocked = "";
  const out = [];
  let prevWords: Set<string> | null = null;
  for (let i = 0; i < years.length; i++) {
    const y = years[i]!;
    const entry: Record<string, unknown> = { year: y.year, first_capture: y.timestamp, snapshot_url: y.snapshot_url, changed_since_previous_year: i === 0 ? null : y.digest !== years[i - 1]!.digest };
    if (pick.has(i) && !blocked) {
      try {
        const page = await ia.readSnapshot(y.timestamp, y.original);
        const lines = pageToLines(page.text, page.contentType);
        const words = new Set(lines.join(" ").toLowerCase().split(/\W+/).filter((w) => w.length > 3));
        entry.title = pageTitle(page.text);
        entry.words = lines.join(" ").split(/\s+/).filter(Boolean).length;
        entry.headline = cleanText(lines[0] ?? "", 160);
        if (prevWords) {
          let same = 0;
          for (const w of words) if (prevWords.has(w)) same++;
          entry.vocabulary_kept_from_last_read = words.size ? Math.round((100 * same) / words.size) / 100 : null;
        }
        prevWords = words;
        entry.injection_flags = looksLikeInjection(String(entry.title), String(entry.headline));
      } catch (e) {
        if (e instanceof IAHttpError && e.status === 429) blocked = errMsg(e);
        else entry.read_error = errMsg(e);
      }
    }
    out.push(entry);
  }
  const changes = out.filter((e) => e.changed_since_previous_year === true).length;
  return {
    url,
    archived: true,
    summary: {
      first_seen: years[0]!.timestamp,
      last_seen: years[years.length - 1]!.timestamp,
      years_archived: years.length,
      years_with_changes: changes,
    },
    years: out,
    read_note: blocked
      ? `Yearly captures are listed, but reading the pages stopped: ${blocked}`
      : "Pages read for the years that show a title. Use ia_wayback_diff with two timestamps to see exactly what changed.",
  };
}

// ---------------- 4. Dead link rescue ----------------

export async function rescueLinks(ia: InternetArchive, fetcher: LinkFetcher, input: { text?: string; pageUrl?: string; maxLinks: number; checkAll: boolean }) {
  let text = input.text ?? "";
  let base: string | undefined;
  let scanned = "pasted text";
  if (input.pageUrl) {
    const problem = urlProblem(input.pageUrl);
    if (problem) throw new IAHttpError(`That page can't be read: ${problem}`);
    const page = await fetcher.page(input.pageUrl);
    text = page.text;
    base = page.url;
    scanned = page.url;
  }
  const all = extractLinks(text, base);
  const links = all.slice(0, input.maxLinks);
  const results: (LinkCheck & { archived_copy?: { snapshot_url: string; timestamp: string } | null; archive_note?: string })[] = [];
  for (const link of links) {
    const problem = urlProblem(link);
    const check: LinkCheck = problem ? { url: link, status: "refused", reason: problem } : await fetcher.check(link);
    const r: (typeof results)[number] = { ...check };
    if (check.status === "refused") r.archive_note = "not looked up: private or internal links are never checked or sent to archive.org";
    else if (check.status === "dead" || check.status === "unsure" || (input.checkAll && check.status === "ok")) {
      {
        try {
          const w = await ia.waybackAvailable(link);
          r.archived_copy = w.archived && w.snapshot_url ? { snapshot_url: w.snapshot_url, timestamp: w.timestamp } : null;
          if (!r.archived_copy) r.archive_note = "no archived copy in the Wayback Machine";
        } catch (e) {
          r.archive_note = `archive lookup failed: ${errMsg(e)}`;
        }
      }
    }
    results.push(r);
  }
  const count = (s: string) => results.filter((r) => r.status === s).length;
  const rescued = results.filter((r) => r.status !== "ok" && r.archived_copy).length;
  return {
    scanned,
    links_found: all.length,
    links_checked: links.length,
    summary: { ok: count("ok"), dead: count("dead"), unsure: count("unsure"), refused: count("refused"), rescued_with_archive: rescued },
    links: results,
    note:
      all.length > links.length
        ? `Only the first ${links.length} of ${all.length} links were checked; raise max_links (up to 40) to check more.`
        : "'unsure' means the site didn't give a clear answer to an automated check (it may block bots); its archived copy is listed in case it's needed.",
  };
}

// ---------------- 5. Find a book everywhere ----------------

const ISBN_RE = /^(97[89])?\d{9}[\dX]$/i;

export function normalizeIsbn(raw: string): string | null {
  const s = raw.replace(/[\s-]/g, "").toUpperCase();
  return ISBN_RE.test(s) ? s : null;
}

const howToRead = (e: LibraryResult): string => {
  if (e.read?.length) return `read the text here with ${e.read[0]!.tool}`;
  if (e.format === "audiobook") return "listen free on the library's site";
  if (e.read_online) return "read free online on the library's site";
  if (isFreeToRead(e.license)) return "free on the library's site";
  if (e.license.status === "borrow_only") return "borrow with a free account";
  return "catalog record only";
};

/** Score a copy for "best to read": free text an agent can read > free online > audiobook > borrow > catalog. */
function readScore(e: LibraryResult): number {
  let s = 100 - licenseRank(e.license) * 10;
  if (e.read?.length) s += 30;
  if (e.read_online) s += 10;
  if (e.format === "audiobook") s -= 15;
  if (e.source === "standardebooks") s += 8; // carefully proofread editions
  return s;
}

export async function findBook(library: Library, input: { title?: string; author?: string; isbn?: string }) {
  let title = cleanText(input.title, 200);
  let author = cleanText(input.author, 120);
  const isbn = input.isbn ? normalizeIsbn(input.isbn) : null;
  if (input.isbn && !isbn) throw new IAHttpError("That ISBN doesn't look right: use 10 or 13 digits (an X may end an ISBN-10)");
  if (isbn) {
    const hit = await library.openLibraryByIsbn(isbn);
    if (hit) {
      title ||= hit.title;
      author ||= hit.authors[0] ?? "";
    }
  }
  if (!title) throw new IAHttpError(isbn ? "No book with that ISBN was found in Open Library; try the title instead" : "Give a title or an ISBN");
  const surname = author ? (author.includes(",") ? author.split(",")[0]! : author.split(/\s+/).pop()!) : "";
  // Search by title only (LibriVox, for one, matches titles exactly); the author filters afterwards.
  const r = await library.search({ query: title, sources: [...library.readySources()], limit: 8, freeOnly: false, checkHathi: true });
  const key = titleKey(title);
  const sameWork = r.books.filter((b) => titleKey(b.title) === key || titleKey(b.title).startsWith(`${key} `));
  const copies = sameWork
    .flatMap((b) => b.editions)
    .filter((e) => !surname || !e.authors.length || e.authors.some((a) => a.toLowerCase().includes(surname.toLowerCase())))
    .sort((a, b) => readScore(b) - readScore(a));
  if (isbn) {
    try {
      const h = await library.hathiRights("isbn", isbn);
      if (h.found && h.best?.page_url) {
        copies.push({
          source: "hathitrust",
          id: h.best.htid,
          title: h.title || title,
          authors: [],
          year: Number(h.published.slice(0, 4)) || null,
          language: "",
          subjects: [],
          license: h.best.license,
          page_url: h.best.page_url,
          read: null,
          ids: { isbn: [isbn] },
          injection_flags: [],
        });
      }
    } catch {
      // the rights check is a bonus; the search result stands without it
    }
  }
  const best = copies[0] ?? null;
  const found = new Set(copies.map((c) => c.source));
  return {
    looked_for: { title, author: author || undefined, isbn: isbn ?? undefined },
    copies_found: copies.length,
    free_copies: copies.filter((c) => isFreeToRead(c.license)).length,
    best: best
      ? { library: TERMS[best.source].name, title: best.title, license: best.license.label, how: howToRead(best), page_url: best.page_url, read: best.read, citation: editionCitation(best) }
      : null,
    copies: copies.map((c) => ({
      library: TERMS[c.source].name,
      source: c.source,
      title: c.title,
      authors: c.authors,
      year: c.year,
      format: c.format ?? (c.source === "librivox" ? "audiobook" : "ebook"),
      license: c.license.label,
      how: howToRead(c),
      page_url: c.page_url,
      read: c.read,
      read_online: c.read_online,
      injection_flags: c.injection_flags,
    })),
    not_found_in: Object.entries(r.per_source)
      .filter(([s, v]) => s !== "hathitrust" && !v.skipped && !v.error && !found.has(s as SourceId))
      .map(([s]) => TERMS[s as SourceId].name),
    per_source: r.per_source,
  };
}
