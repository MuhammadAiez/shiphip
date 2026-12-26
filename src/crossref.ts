/**
 * The two registries of research papers and their DOIs. Both are free, need no key, and open
 * their metadata to everyone:
 *  - Crossref: journals, books, conferences and retraction notices
 *    (https://www.crossref.org/documentation/retrieve-metadata/rest-api/)
 *  - DataCite: arXiv preprints, Zenodo, datasets (https://support.datacite.org/docs/api)
 * check_sources uses them to see whether a cited paper exists and matches how it is cited.
 */
import type { Config } from "./config.js";
import { IAClient, IAHttpError, type FetchLike } from "./http.js";
import { cleanText, looksLikeInjection } from "./sanitize.js";

export interface PaperRecord {
  registry: "Crossref" | "DataCite";
  doi: string;
  title: string;
  authors: string[];
  year: number | null;
  journal: string;
  type: string;
  url: string;
  retracted: boolean;
  injection_flags: string[];
}

const DOI_RE = /^10\.\d{4,9}\/[^\s"<>]{1,200}$/;

/** "https://doi.org/10.1/X.", "doi:10.1/x" and "10.1/x" all become "10.1/x"; null when it isn't a DOI. */
export function normalizeDoi(raw: string): string | null {
  let s = raw.trim().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, "");
  if (/%2f/i.test(s)) {
    try {
      s = decodeURIComponent(s);
    } catch {
      return null;
    }
  }
  s = s.replace(/[.,;:'"\]}>]+$/, "");
  // Keep a closing parenthesis only when it closes one in the DOI, as in 10.1016/S0140-6736(97)11096-0.
  while (s.endsWith(")") && (s.match(/\(/g)?.length ?? 0) < (s.match(/\)/g)?.length ?? 0)) s = s.slice(0, -1);
  return DOI_RE.test(s) ? s.toLowerCase() : null;
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function toWork(w: Record<string, unknown>): PaperRecord | null {
  const doi = normalizeDoi(String(w.DOI ?? ""));
  const main = cleanText(list(w.title)[0], 400);
  if (!doi || !main) return null;
  const sub = cleanText(list(w.subtitle)[0], 200);
  const marked = /^\W*(retracted|withdrawn|retraction)\b[^:]{0,20}:\s*/i;
  const plain = main.replace(marked, "");
  const title = sub && !plain.toLowerCase().includes(sub.toLowerCase()) ? `${plain}: ${sub}` : plain;
  const authors = list(w.author)
    .slice(0, 20)
    .map((a) => {
      const o = (a ?? {}) as Record<string, unknown>;
      return cleanText(o.family ? `${o.family}${o.given ? `, ${o.given}` : ""}` : o.name, 120);
    })
    .filter(Boolean);
  const year = Number(list(list((w.issued as Record<string, unknown> | undefined)?.["date-parts"])[0])[0]);
  const retracted = marked.test(main) || list(w["updated-by"]).some((u) => /retraction|withdrawal|removal/i.test(String((u as Record<string, unknown>)?.type ?? "")));
  return {
    registry: "Crossref",
    doi,
    title,
    authors,
    year: year > 1000 && year < 2200 ? year : null,
    journal: cleanText(list(w["container-title"])[0], 200),
    type: cleanText(w.type, 40),
    url: `https://doi.org/${encodeURI(doi)}`,
    retracted,
    injection_flags: looksLikeInjection(title),
  };
}

export class Crossref {
  private readonly client: IAClient;

  constructor(cfg: Config, fetchImpl?: FetchLike) {
    // Crossref allows one request at a time without an email address.
    this.client = new IAClient({ ...cfg, maxConcurrency: 1 }, fetchImpl, { hostPolicy: { hosts: new Set(["api.crossref.org"]) }, ratePerSec: Math.max(1, cfg.ratePerSec) });
  }

  /** The record for a DOI, or null when Crossref has none (another agency may still have registered it). */
  async byDoi(doi: string): Promise<PaperRecord | null> {
    try {
      const r = await this.client.getJson<{ message?: Record<string, unknown> }>(this.client.url("api.crossref.org", `/works/${encodeURIComponent(doi)}`), { retries: 3, timeoutMs: 15_000 });
      return r?.message ? toWork(r.message) : null;
    } catch (e) {
      if (e instanceof IAHttpError && e.status === 404) return null;
      throw e;
    }
  }

  /** Papers and books whose reference best matches some text (title, author). */
  async search(text: string, limit = 5): Promise<PaperRecord[]> {
    const url = this.client.url("api.crossref.org", "/works", { "query.bibliographic": text.slice(0, 300), rows: limit, select: "DOI,title,subtitle,author,issued,container-title,type" });
    const r = await this.client.getJson<{ message?: { items?: Record<string, unknown>[] } }>(url, { retries: 3, timeoutMs: 20_000 });
    return list(r?.message?.items)
      .map((w) => toWork(w as Record<string, unknown>))
      .filter((w): w is PaperRecord => w !== null);
  }
}

function fromDataCite(d: unknown): PaperRecord | null {
  const a = ((d as Record<string, unknown>)?.attributes ?? {}) as Record<string, unknown>;
  const doi = normalizeDoi(String(a.doi ?? ""));
  const title = cleanText((list(a.titles)[0] as Record<string, unknown> | undefined)?.title, 400);
  if (!doi || !title) return null;
  const pub = a.publisher as unknown;
  return {
    registry: "DataCite",
    doi,
    title,
    authors: list(a.creators)
      .slice(0, 20)
      .map((c) => cleanText((c as Record<string, unknown>)?.name, 120))
      .filter(Boolean),
    year: typeof a.publicationYear === "number" ? a.publicationYear : null,
    journal: cleanText(typeof pub === "string" ? pub : (pub as Record<string, unknown> | null)?.name, 200),
    type: cleanText((a.types as Record<string, unknown> | undefined)?.resourceTypeGeneral, 40),
    url: `https://doi.org/${encodeURI(doi)}`,
    retracted: /^\W*(retracted|withdrawn)\b/i.test(title),
    injection_flags: looksLikeInjection(title),
  };
}

export class DataCite {
  private readonly client: IAClient;

  constructor(cfg: Config, fetchImpl?: FetchLike) {
    this.client = new IAClient(cfg, fetchImpl, { hostPolicy: { hosts: new Set(["api.datacite.org"]) }, ratePerSec: Math.max(1, cfg.ratePerSec) });
  }

  async byDoi(doi: string): Promise<PaperRecord | null> {
    try {
      const r = await this.client.getJson<{ data?: unknown }>(this.client.url("api.datacite.org", `/dois/${encodeURIComponent(doi)}`), { retries: 1, timeoutMs: 15_000 });
      return fromDataCite(r?.data);
    } catch (e) {
      if (e instanceof IAHttpError && e.status === 404) return null;
      throw e;
    }
  }

  /** With a surname the search finds the paper itself, not the many titles that riff on it (checked live 2026-12-26). */
  async search(title: string, surname = "", limit = 20): Promise<PaperRecord[]> {
    const by = surname.replace(/[^\p{L}\p{N}]/gu, "");
    const words = title.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 250);
    const url = this.client.url("api.datacite.org", "/dois", { query: `titles.title:"${words}"${by ? ` AND creators.name:${by}` : ""}`, "page[size]": limit });
    const r = await this.client.getJson<{ data?: unknown }>(url, { retries: 1, timeoutMs: 20_000 });
    const found = list(r?.data)
      .map(fromDataCite)
      .filter((w): w is PaperRecord => w !== null);
    // Nobody by that name: search again by title, to say who did write it.
    return found.length || !by ? found : this.search(title, "", limit);
  }
}
