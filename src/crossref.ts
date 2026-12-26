/**
 * Crossref: the registry where publishers record research papers and their DOIs. Free, no key,
 * metadata open to everyone (https://www.crossref.org/documentation/retrieve-metadata/rest-api/).
 * check_sources uses it to see whether a cited paper exists and matches how it is cited.
 */
import type { Config } from "./config.js";
import { IAClient, IAHttpError, type FetchLike } from "./http.js";
import { cleanText, looksLikeInjection } from "./sanitize.js";

export interface CrossrefWork {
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

function toWork(w: Record<string, unknown>): CrossrefWork | null {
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
    this.client = new IAClient(cfg, fetchImpl, { hostPolicy: { hosts: new Set(["api.crossref.org"]) }, ratePerSec: Math.max(1, cfg.ratePerSec) });
  }

  /** The record for a DOI, or null when Crossref has none (another agency may still have registered it). */
  async byDoi(doi: string): Promise<CrossrefWork | null> {
    try {
      const r = await this.client.getJson<{ message?: Record<string, unknown> }>(this.client.url("api.crossref.org", `/works/${encodeURIComponent(doi)}`), { retries: 1, timeoutMs: 15_000 });
      return r?.message ? toWork(r.message) : null;
    } catch (e) {
      if (e instanceof IAHttpError && e.status === 404) return null;
      throw e;
    }
  }

  /** Papers and books whose reference best matches some text (title, author). */
  async search(text: string, limit = 5): Promise<CrossrefWork[]> {
    const url = this.client.url("api.crossref.org", "/works", { "query.bibliographic": text.slice(0, 300), rows: limit, select: "DOI,title,subtitle,author,issued,container-title,type" });
    const r = await this.client.getJson<{ message?: { items?: Record<string, unknown>[] } }>(url, { retries: 1, timeoutMs: 20_000 });
    return list(r?.message?.items)
      .map((w) => toWork(w as Record<string, unknown>))
      .filter((w): w is CrossrefWork => w !== null);
  }
}
