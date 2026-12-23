/**
 * The rules shiphip follows for each library. They are enforced in code (hosts, rate
 * limits, what is fetched) and returned to agents by library_sources, so an agent can
 * tell a user exactly how each result may be used. Checked against each site's own
 * pages on 2026-12-23.
 */
export type SourceId =
  | "gutenberg"
  | "openlibrary"
  | "wikisource"
  | "hathitrust"
  | "loc"
  | "standardebooks"
  | "librivox"
  | "openstax"
  | "otl"
  | "doab"
  | "googlebooks"
  | "dpla"
  | "europeana";

export const SOURCE_IDS: readonly SourceId[] = [
  "gutenberg",
  "openlibrary",
  "wikisource",
  "hathitrust",
  "loc",
  "standardebooks",
  "librivox",
  "openstax",
  "otl",
  "doab",
  "googlebooks",
  "dpla",
  "europeana",
];

/** A free key that a library asks for. shiphip reads it from this environment variable only. */
export interface KeyInfo {
  env: string;
  required: boolean;
  how_to_get: string;
}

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
  /** "none", or the key it needs (or can use) and where to get one. */
  api_key: "none" | KeyInfo;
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
  standardebooks: {
    id: "standardebooks",
    name: "Standard Ebooks",
    what: "Carefully produced, proofread public-domain ebooks",
    home: "https://standardebooks.org",
    terms_url: "https://standardebooks.org/feeds",
    access:
      "The New Releases Atom feed, which Standard Ebooks opens to everyone (the 15 newest books), searched locally. Their full catalog feed is a Patrons Circle benefit, so shiphip only uses it with a member's own email. shiphip never downloads book files.",
    rate_per_sec: 0.5,
    rate_note: "1 request every 2 seconds; the public feed is cached",
    searchable: true,
    can_read_text: false,
    license_default: "Public domain in the USA; Standard Ebooks' own work on each book is dedicated to the public domain (CC0).",
    attribution: "Ebook from Standard Ebooks (standardebooks.org)",
    api_key: {
      env: "SHIPHIP_STANDARD_EBOOKS_EMAIL",
      required: false,
      how_to_get: "Optional. Join the Patrons Circle at https://standardebooks.org/donate and set your member email to search the whole catalog; without it shiphip searches the 15 newest releases.",
    },
  },
  librivox: {
    id: "librivox",
    name: "LibriVox",
    what: "Free public-domain audiobooks read by volunteers",
    home: "https://librivox.org",
    terms_url: "https://librivox.org/api/info",
    access:
      "The LibriVox audiobook API, matching titles that start with the query. Results link to the audiobook page and its Internet Archive copy; shiphip doesn't download audio. LibriVox's robots.txt allows search use and forbids AI training, and shiphip trains nothing.",
    rate_per_sec: 0.5,
    rate_note: "1 request every 2 seconds, as LibriVox asks for a delay between requests",
    searchable: true,
    can_read_text: false,
    license_default: "LibriVox recordings are in the public domain.",
    attribution: "Audiobook from LibriVox (librivox.org), read by volunteers",
    api_key: "none",
  },
  openstax: {
    id: "openstax",
    name: "OpenStax",
    what: "Free, peer-reviewed college and school textbooks from Rice University",
    home: "https://openstax.org",
    terms_url: "https://openstax.org/license",
    access: "One request a day for OpenStax's public list of books (about 130), searched locally. Results link to the book online.",
    rate_per_sec: 0.5,
    rate_note: "One request a day",
    searchable: true,
    can_read_text: false,
    license_default: "Creative Commons, set per book: new and updated books are CC BY-NC-SA, some older ones CC BY.",
    attribution: "Textbook from OpenStax (openstax.org), Rice University. Credit the authors and OpenStax as the book's license requires.",
    api_key: "none",
  },
  otl: {
    id: "otl",
    name: "Open Textbook Library",
    what: "About 2,000 openly licensed textbooks reviewed by faculty, run by the University of Minnesota",
    home: "https://open.umn.edu/opentextbooks",
    terms_url: "https://open.umn.edu/opentextbooks/",
    access: "The library's public JSON search (textbooks.json). Faculty reviews are left out of results.",
    rate_per_sec: 1,
    rate_note: "1 request per second",
    searchable: true,
    can_read_text: false,
    license_default: "Creative Commons or another open license, set per book.",
    attribution: "Listed in the Open Textbook Library (open.umn.edu/opentextbooks). Credit each book's authors as its license requires.",
    api_key: "none",
  },
  doab: {
    id: "doab",
    name: "Directory of Open Access Books",
    what: "About 90,000 peer-reviewed open access academic books",
    home: "https://www.doabooks.org",
    terms_url: "https://www.doabooks.org/en/doab/metadata-harvesting-and-content-dissemination",
    access: "DOAB's documented REST search API. DOAB doesn't allow every network to use it (it refuses cloud servers such as GitHub's), so it may only work from home or office connections.",
    rate_per_sec: 1,
    rate_note: "1 request per second",
    searchable: true,
    can_read_text: false,
    license_default: "Open access; each book's own license (usually Creative Commons) is on its record. DOAB's metadata is CC0.",
    attribution: "Listed in the Directory of Open Access Books (doabooks.org)",
    api_key: "none",
  },
  googlebooks: {
    id: "googlebooks",
    name: "Google Books",
    what: "Google's catalog of millions of books, with full view for public-domain scans and previews for others",
    home: "https://books.google.com",
    terms_url: "https://developers.google.com/books/terms",
    access:
      "The Books API volumes search, with your own API key sent in a header. Google asks apps to show Google attribution next to results and link each one to its Google Books page; shiphip returns both, and apps that display results should also show Google's logo.",
    rate_per_sec: 1,
    rate_note: "1 request per second, within your key's daily quota",
    searchable: true,
    can_read_text: false,
    license_default: "Set per volume: public-domain full view, a partial preview, or no preview.",
    attribution: "Powered by Google Books",
    api_key: {
      env: "SHIPHIP_GOOGLE_BOOKS_KEY",
      required: true,
      how_to_get: "Free: create an API key in Google Cloud Console (APIs & Services, Credentials) and enable the Books API for that project.",
    },
  },
  dpla: {
    id: "dpla",
    name: "Digital Public Library of America",
    what: "Over 40 million items from American libraries, archives and museums",
    home: "https://dp.la",
    terms_url: "https://pro.dp.la/developers/policies",
    access: "The DPLA items API with your own API key. Results link to the item on dp.la; the full item is on the contributing library's site.",
    rate_per_sec: 1,
    rate_note: "1 request per second (DPLA sets no fixed limit but asks users not to degrade the service)",
    searchable: true,
    can_read_text: false,
    license_default: "Each item's own rights statement, set by the contributing institution. DPLA's metadata is CC0.",
    attribution: "Via the Digital Public Library of America (dp.la) and the contributing institution",
    api_key: {
      env: "SHIPHIP_DPLA_KEY",
      required: true,
      how_to_get: "Free: send an HTTP POST to https://api.dp.la/v2/api_key/YOUR_EMAIL and DPLA emails you a key.",
    },
  },
  europeana: {
    id: "europeana",
    name: "Europeana",
    what: "Tens of millions of digitized items from European libraries, archives and museums",
    home: "https://www.europeana.eu",
    terms_url: "https://www.europeana.eu/rights",
    access: "The Europeana Search API for text items, with your own API key sent in a header. Results link to the item on europeana.eu.",
    rate_per_sec: 1,
    rate_note: "1 request per second, well inside the hourly limit Europeana reports",
    searchable: true,
    can_read_text: false,
    license_default: "Each item's own rights statement; Europeana's metadata is CC0.",
    attribution: "Via Europeana (europeana.eu) and the providing institution",
    api_key: {
      env: "SHIPHIP_EUROPEANA_KEY",
      required: true,
      how_to_get: "Free: make a Europeana account, then request a key at https://www.europeana.eu/account/api-keys",
    },
  },
};

/** Libraries from the same family that shiphip leaves out on purpose, and why. */
export const NOT_INCLUDED = [
  {
    name: "National Academies Press",
    reason: "Its robots.txt asks AI agents (including Claude and GPTBot) to stay off the site and blocks automated search, so shiphip respects that.",
  },
  { name: "ManyBooks", reason: "No public data feed or API." },
  { name: "InfoBooks", reason: "No public data feed or API." },
  { name: "Smashwords", reason: "No public data feed or API." },
  { name: "Libby / OverDrive", reason: "Needs a personal library card, and its API is for partner apps." },
  { name: "Hoopla", reason: "Needs a personal library card, and has no public API." },
];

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

/**
 * A license from a rights URL (Creative Commons or RightsStatements.org), as DPLA, Europeana
 * and DOAB give them. Unknown URLs are "check".
 */
export function rightsUrlLicense(raw: string): License {
  const u = raw.trim().toLowerCase().replace(/^http:/, "https:");
  if (/creativecommons\.org\/publicdomain\/(zero|mark)\//.test(u)) return { status: "public_domain", label: u.includes("zero") ? "Public domain (CC0)" : "Public domain (Public Domain Mark)" };
  if (/rightsstatements\.org\/vocab\/noc-us\//.test(u)) return { status: "public_domain", label: "No copyright in the United States" };
  const cc = /creativecommons\.org\/licenses\/([a-z-]+)\/(\d\.\d)/.exec(u);
  if (cc) return { status: "open_license", label: `Creative Commons ${cc[1]!.toUpperCase()} ${cc[2]}` };
  if (/rightsstatements\.org\/vocab\/noc-(nc|oklr|cr)\//.test(u)) return { status: "check", label: "No copyright, with other restrictions on use" };
  if (/rightsstatements\.org\/vocab\/inc/.test(u)) return { status: "check", label: "In copyright; viewable at the provider, reuse needs permission" };
  return { status: "check", label: "Check the item's rights statement" };
}

/** Licenses written as names, as OpenStax and the Open Textbook Library give them. */
export function licenseFromName(name: string): License {
  const n = name.trim();
  if (!n) return { status: "check", label: "Check the book's license" };
  if (/public domain|cc0/i.test(n)) return { status: "public_domain", label: n };
  if (/attribution|creative commons|cc[ -]by|free documentation|gfdl/i.test(n)) return { status: "open_license", label: /creative commons/i.test(n) ? n : `Creative Commons ${n}` };
  return { status: "free_to_read", label: n };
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
