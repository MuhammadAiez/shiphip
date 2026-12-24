/**
 * Ready-made citations (APA 7, MLA 9, BibTeX) for anything shiphip finds, with the license
 * stated next to it. Formatting is done locally; nothing here talks to the network.
 */
import { cleanText, looksLikeInjection } from "./sanitize.js";

export interface CiteSource {
  title: string;
  authors: string[];
  year: number | null;
  /** Publisher, or the institution that holds the item. */
  publisher?: string;
  /** Name of the library or site, e.g. "Internet Archive" or "Project Gutenberg". */
  site: string;
  url: string;
  kind: "book" | "audiobook" | "textbook" | "item" | "web";
  license: string;
  credit?: string;
}

export interface Citation {
  apa: string;
  mla: string;
  bibtex: string;
  license: string;
  credit?: string;
  url: string;
  accessed: string;
  notes: string[];
  injection_flags: string[];
}

const MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];

interface Name {
  last: string;
  given: string[];
  /** Organizations and one-word names are kept whole. */
  whole: boolean;
}

/** "Austen, Jane", "Jane Austen" and "Austen, Jane, 1775-1817" all become { last: Austen, given: [Jane] }. */
export function parseName(raw: string): Name {
  const s = cleanText(raw, 160)
    .replace(/,?\s*\(?\b(\d{3,4})\??\s*-\s*(\d{3,4})?\??\)?\.?\s*$/, "") // life dates
    .replace(/\s*\[[^\]]*\]\s*$/, "") // [Editor] and similar
    .replace(/[.,;]\s*$/, "")
    .trim();
  if (!s) return { last: "", given: [], whole: true };
  if (/^the\s/i.test(s) || /\b(university|press|library|society|institute|association|department|committee|museum|archive|college|council|office|agency|lab|laboratory|center|centre|foundation|project|team|group|times|news|journal|research|review|international|national|global|network|organi[sz]ation|company|corporation|service|ministry|government|bureau|commission|board|trust|fund|inc|ltd|llc)\b/i.test(s) || s.split(/\s+/).length >= 5) {
    return { last: s, given: [], whole: true };
  }
  if (s.includes(",")) {
    const [last, ...rest] = s.split(",");
    const given = rest.join(" ").trim().split(/\s+/).filter(Boolean);
    return { last: last!.trim(), given, whole: given.length === 0 };
  }
  const parts = s.split(/\s+/);
  if (parts.length === 1) return { last: s, given: [], whole: true };
  // Keep particles with the surname: "Ludwig van Beethoven" -> "van Beethoven".
  let i = parts.length - 1;
  while (i > 1 && /^(van|von|de|der|da|di|du|del|la|le|ibn|bin|al)$/i.test(parts[i - 1]!)) i--;
  return { last: parts.slice(i).join(" "), given: parts.slice(0, i), whole: false };
}

const initials = (given: string[]) =>
  given
    .map((g) =>
      g
        .split("-")
        .map((p) => (p.replace(/[^\p{L}]/gu, "") ? `${p.replace(/[^\p{L}]/gu, "")[0]!.toUpperCase()}.` : ""))
        .filter(Boolean)
        .join("-"),
    )
    .filter(Boolean)
    .join(" ");

function apaAuthors(names: Name[]): string {
  const f = names.map((n) => (n.whole || !n.given.length ? n.last : `${n.last}, ${initials(n.given)}`));
  if (f.length === 1) return f[0]!;
  if (f.length <= 20) return `${f.slice(0, -1).join(", ")}, & ${f[f.length - 1]}`;
  return `${f.slice(0, 19).join(", ")}, . . . ${f[f.length - 1]}`;
}

function mlaAuthors(names: Name[]): string {
  const first = names[0]!;
  const lead = first.whole || !first.given.length ? first.last : `${first.last}, ${first.given.join(" ")}`;
  if (names.length === 1) return lead;
  if (names.length === 2) {
    const b = names[1]!;
    return `${lead}, and ${b.whole ? b.last : [...b.given, b.last].join(" ")}`;
  }
  return `${lead}, et al`;
}

const end = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);

/** Escape text for BibTeX so a title can't open a LaTeX command or break the entry. */
export function bibEscape(s: string): string {
  const map: Record<string, string> = { "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}" };
  // One pass, so the braces added for \textbackslash{} are not escaped again.
  return s.replace(/[\\{}&%$#_~^]/g, (c) => map[c] ?? `\\${c}`);
}

function bibKey(names: Name[], year: number | null, title: string): string {
  const ascii = (x: string) =>
    x
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^A-Za-z0-9]/g, "");
  const who = ascii(names[0]?.last.split(/\s+/).pop() ?? "") || "anon";
  const word = title
    .split(/\s+/)
    .map(ascii)
    .find((w) => w.length > 3 && !/^(the|and|with|from|that|this)$/i.test(w)) ?? "item";
  return `${who.toLowerCase()}${year ?? "nd"}${word.toLowerCase()}`.slice(0, 60);
}

export function formatCitation(src: CiteSource, accessed: Date): Citation {
  const title = cleanText(src.title, 400).replace(/[.\s]+$/, "") || "Untitled";
  const names = src.authors.map(parseName).filter((n) => n.last).slice(0, 25);
  const site = cleanText(src.site, 120);
  const publisher = cleanText(src.publisher, 160);
  const year = src.year && src.year > 0 ? src.year : null;
  const notes: string[] = [];
  const desc = src.kind === "audiobook" ? " [Audiobook]" : "";

  // APA 7: Author, A. A. (Year). Title [Description]. Publisher. URL
  const apaWho = names.length ? apaAuthors(names) : "";
  const apaYear = `(${year ?? "n.d."})`;
  const apaPub = publisher && publisher !== site ? `${end(publisher)} ${end(site)}` : end(site);
  const apa = apaWho ? `${end(apaWho)} ${apaYear}. ${end(title + desc)} ${apaPub} ${src.url}` : `${end(title + desc)} ${apaYear}. ${apaPub} ${src.url}`;

  // MLA 9: Last, First. Title. Publisher, Year. Site, URL. Accessed D Mon. YYYY.
  const acc = `${accessed.getUTCDate()} ${MONTHS[accessed.getUTCMonth()]} ${accessed.getUTCFullYear()}`;
  const mlaParts = [names.length ? end(mlaAuthors(names)) : "", end(title)];
  const pubYear = [publisher && publisher !== site ? publisher : "", year ? String(year) : ""].filter(Boolean).join(", ");
  if (pubYear) mlaParts.push(end(pubYear));
  mlaParts.push(`${site}, ${src.url.replace(/^https:\/\//, "")}.`, `Accessed ${acc}.`);
  const mla = mlaParts.filter(Boolean).join(" ");

  // BibTeX
  const type = src.kind === "book" || src.kind === "textbook" ? "book" : "misc";
  const fields: [string, string][] = [["title", `{${bibEscape(title)}}`]];
  if (names.length) fields.push(["author", names.map((n) => bibEscape(n.whole ? `{${n.last}}` : `${n.last}, ${n.given.join(" ")}`)).join(" and ")]);
  if (year) fields.push(["year", String(year)]);
  if (publisher) fields.push([type === "book" ? "publisher" : "organization", bibEscape(publisher)]);
  fields.push(["howpublished", bibEscape(site)], ["url", src.url], ["urldate", accessed.toISOString().slice(0, 10)], ["note", bibEscape(`License: ${cleanText(src.license, 200)}`)]);
  const bibtex = `@${type}{${bibKey(names, year, title)},\n${fields.map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;

  if (!names.length) notes.push("No author was given, so the citation starts with the title.");
  if (!year) notes.push("No date was given, so APA uses (n.d.).");
  notes.push("Italicize the title when you paste the APA or MLA citation.");
  return {
    apa,
    mla,
    bibtex,
    license: cleanText(src.license, 300),
    credit: src.credit ? cleanText(src.credit, 300) : undefined,
    url: src.url,
    accessed: accessed.toISOString().slice(0, 10),
    notes,
    injection_flags: looksLikeInjection(title, ...src.authors, publisher),
  };
}

/** Hosts whose pages shiphip links to. A citation URL must be on one of them. */
const CITE_HOST_RE =
  /^(archive\.org|web\.archive\.org|www\.gutenberg\.org|openlibrary\.org|[a-z]{2,3}(-[a-z]{2,4})?\.wikisource\.org|babel\.hathitrust\.org|catalog\.hathitrust\.org|www\.loc\.gov|standardebooks\.org|librivox\.org|openstax\.org|open\.umn\.edu|directory\.doabooks\.org|books\.google\.com|dp\.la|www\.europeana\.eu)$/;

export function citeUrlAllowed(u: string): boolean {
  try {
    const p = new URL(u);
    return p.protocol === "https:" && !p.username && !p.password && CITE_HOST_RE.test(p.hostname);
  } catch {
    return false;
  }
}
