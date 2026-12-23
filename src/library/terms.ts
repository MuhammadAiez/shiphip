/**
 * The rules shiphip follows for each library. They are enforced in code (hosts, rate
 * limits, what is fetched) and returned to agents by library_sources, so an agent can
 * tell a user exactly how each result may be used. Checked against each site's own
 * pages on 2026-12-23.
 */
export type SourceId = "gutenberg" | "openlibrary" | "wikisource" | "hathitrust" | "loc";

export const SOURCE_IDS: readonly SourceId[] = ["gutenberg", "openlibrary", "wikisource", "hathitrust", "loc"];

export interface SourceTerms {
  id: SourceId;
  name: string;
  what: string;
  home: string;
  terms_url: string;
  /** What shiphip uses, and nothing else. */
  access: string;
  /** Requests per second shiphip allows itself to this source. */
  rate_per_sec: number;
  rate_note: string;
  searchable: boolean;
  can_read_text: boolean;
  license_default: string;
  attribution: string;
  api_key: "none";
}

export const TERMS: Record<SourceId, SourceTerms> = {
  gutenberg: {
    id: "gutenberg",
    name: "Project Gutenberg",
    what: "About 78,000 free ebooks, almost all public domain in the USA",
    home: "https://www.gutenberg.org",
    terms_url: "https://www.gutenberg.org/policy/robot_access",
    access:
      "Only the weekly public-domain catalog file (pg_catalog.csv), downloaded at most once a week and searched locally. Project Gutenberg's site is for people, so shiphip never crawls it or fetches books from it; results link to the book page for a person to open.",
    rate_per_sec: 0.5,
    rate_note: "One catalog download per week, at most one request every 2 seconds",
    searchable: true,
    can_read_text: false,
    license_default: "Public domain in the USA. Check the copyright laws of your country before using it elsewhere.",
    attribution: "Project Gutenberg's license and trademark terms apply to their files: https://www.gutenberg.org/policy/license",
    api_key: "none",
  },
  openlibrary: {
    id: "openlibrary",
    name: "Open Library",
    what: "A catalog of millions of books from the Internet Archive, with free scans of public-domain editions",
    home: "https://openlibrary.org",
    terms_url: "https://openlibrary.org/developers/api",
    access: "The search API (search.json) and work records, with an identifying User-Agent. No bulk downloads.",
    rate_per_sec: 1,
    rate_note: "1 request per second (Open Library allows up to 3 for identified apps)",
    searchable: true,
    can_read_text: true,
    license_default: "Depends on the edition: 'public' scans are free to read; 'borrowable' ones need an archive.org loan; others are catalog records only.",
    attribution: "Data from Open Library (openlibrary.org), an Internet Archive project",
    api_key: "none",
  },
  wikisource: {
    id: "wikisource",
    name: "Wikisource",
    what: "Volunteer-transcribed public-domain and freely licensed texts, in many languages",
    home: "https://wikisource.org",
    terms_url: "https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use",
    access: "The MediaWiki API of each language's Wikisource, with a descriptive User-Agent as the Wikimedia User-Agent policy asks, and maxlag set so the wiki can slow us down.",
    rate_per_sec: 1,
    rate_note: "1 request per second, serial, maxlag=5",
    searchable: true,
    can_read_text: true,
    license_default: "The texts are public domain or freely licensed; Wikisource's own pages are CC BY-SA 4.0.",
    attribution: "From Wikisource (wikisource.org), CC BY-SA 4.0. Credit Wikisource and link to the page.",
    api_key: "none",
  },
  hathitrust: {
    id: "hathitrust",
    name: "HathiTrust",
    what: "17+ million digitized volumes from research libraries, with copyright determinations for each",
    home: "https://www.hathitrust.org",
    terms_url: "https://www.hathitrust.org/bib_api",
    access: "The Bibliographic API, for small numbers of lookups by OCLC, ISBN, LCCN or HathiTrust ID. It is not a search API, so shiphip uses it to check rights for books found elsewhere.",
    rate_per_sec: 1,
    rate_note: "1 request per second, a few lookups per search",
    searchable: false,
    can_read_text: false,
    license_default: "Set per volume by HathiTrust's rights code: 'Full view' volumes are free to read; 'Limited (search-only)' are not.",
    attribution: "Rights data from HathiTrust (hathitrust.org)",
    api_key: "none",
  },
  loc: {
    id: "loc",
    name: "Library of Congress",
    what: "Digitized books and collections from the U.S. national library",
    home: "https://www.loc.gov",
    terms_url: "https://www.loc.gov/apis/json-and-yaml/working-within-limits/",
    access: "The loc.gov JSON API for search and items, and the public text files it links on tile.loc.gov.",
    rate_per_sec: 0.25,
    rate_note: "1 request every 4 seconds (15 a minute), under the published limit of 20 a minute; shiphip pauses on 429 or a CAPTCHA page",
    searchable: true,
    can_read_text: true,
    license_default: "Many digitized books have no known restrictions, but each item has its own rights statement on loc.gov; check it before reuse.",
    attribution: "Library of Congress (loc.gov)",
    api_key: "none",
  },
};

/** How free a result is to use, from most to least open. */
export type LicenseStatus = "public_domain" | "open_license" | "free_to_read" | "borrow_only" | "metadata_only" | "check";

export interface License {
  status: LicenseStatus;
  label: string;
  details?: string;
}

const RANK: Record<LicenseStatus, number> = { public_domain: 0, open_license: 1, free_to_read: 2, check: 3, borrow_only: 4, metadata_only: 5 };

export function licenseRank(l: License): number {
  return RANK[l.status];
}

export function isFreeToRead(l: License): boolean {
  return l.status === "public_domain" || l.status === "open_license" || l.status === "free_to_read";
}

/** HathiTrust rights codes, as documented by HathiTrust. */
export function hathiLicense(rightsCode: string, usRights: string): License {
  const code = rightsCode.toLowerCase();
  if (code === "pd") return { status: "public_domain", label: "Public domain (HathiTrust full view)" };
  if (code === "pdus") return { status: "public_domain", label: "Public domain in the USA only (HathiTrust full view in the USA)" };
  if (code.startsWith("cc")) return { status: "open_license", label: `Creative Commons (${code.toUpperCase()}), HathiTrust full view` };
  if (/full view/i.test(usRights)) return { status: "free_to_read", label: "HathiTrust full view" };
  return { status: "metadata_only", label: `HathiTrust: ${usRights || code || "limited"}`, details: "Search only: the full text can't be read" };
}
