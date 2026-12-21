import { asList, cleanText, isPiiField, looksLikeInjection } from "./sanitize.js";

/** Fields requested from the search/scrape API. Kept small to be gentle on archive.org. */
export const SEARCH_FIELDS = [
  "identifier",
  "title",
  "mediatype",
  "collection",
  "creator",
  "description",
  "subject",
  "language",
  "licenseurl",
  "format",
  "item_size",
  "downloads",
  "publicdate",
  "date",
];

/** File formats an agent can read without OCR or media processing. */
const MACHINE_READABLE = [
  "djvutxt",
  "text",
  "txt",
  "json",
  "csv",
  "tsv",
  "xml",
  "epub",
  "text pdf",
  "hocr",
  "markdown",
  "html",
  "jsonl",
  "parquet",
  "sqlite",
  "subrip",
  "web vtt",
  "zip",
  "tar",
  "gzip",
  "chocr",
  "warc",
];

const SPAM_WORDS =
  /\b(casino|betting|viagra|cialis|crack(ed)?|keygen|serial key|free download|onlyfans|escort|porn\w*|xxx|nsfw|gloryhole|hentai|nude|sex ?tape|loan offer|crypto giveaway|hack(ed)? account)\b/i;
const JUNK_COLLECTIONS = new Set(["test_collection", "test_videos"]);
const OPEN_LICENSE = /(creativecommons\.org|publicdomain|opensource\.org|gnu\.org\/licenses|opendatacommons)/i;

export type Tag =
  | "dataset"
  | "machine-readable-text"
  | "open-license"
  | "software"
  | "code"
  | "web-archive"
  | "audio"
  | "video"
  | "images"
  | "rich-metadata"
  | "historical"
  | "government"
  | "academic"
  | "news";

export interface ItemSummary {
  identifier: string;
  url: string;
  title: string;
  mediatype: string;
  collections: string[];
  creator: string;
  description: string;
  subjects: string[];
  language: string;
  license: string;
  date: string;
  publicdate: string;
  item_size: number | null;
  downloads: number | null;
  formats: string[];
}

export interface Assessment {
  valid: boolean;
  score: number; // 0..100 usefulness to agents
  tags: Tag[];
  reasons: string[];
  warnings: string[];
  injection_flags: string[];
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function summarizeSearchDoc(doc: Record<string, unknown>): ItemSummary {
  const id = cleanText(doc.identifier, 100);
  return {
    identifier: id,
    url: `https://archive.org/details/${encodeURIComponent(id)}`,
    title: cleanText(doc.title, 200),
    mediatype: cleanText(doc.mediatype, 20),
    collections: asList(doc.collection, 8, 60),
    creator: cleanText(doc.creator, 120),
    description: cleanText(doc.description, 600),
    subjects: asList(doc.subject, 12, 60),
    language: cleanText(doc.language, 40),
    license: cleanText(doc.licenseurl, 200),
    date: cleanText(doc.date, 30),
    publicdate: cleanText(doc.publicdate, 30),
    item_size: num(doc.item_size),
    downloads: num(doc.downloads),
    formats: asList(doc.format, 20, 40),
  };
}

function tagsFor(s: ItemSummary): Tag[] {
  const tags = new Set<Tag>();
  const fmts = s.formats.map((f) => f.toLowerCase());
  const hay = `${s.title} ${s.subjects.join(" ")} ${s.collections.join(" ")}`.toLowerCase();
  if (s.mediatype === "data" || fmts.some((f) => /csv|json|parquet|sqlite|tsv/.test(f))) tags.add("dataset");
  if (fmts.some((f) => MACHINE_READABLE.some((m) => f.includes(m)) && !/zip|tar|gzip/.test(f))) tags.add("machine-readable-text");
  if (OPEN_LICENSE.test(s.license)) tags.add("open-license");
  if (s.mediatype === "software") tags.add("software");
  if (/github|source code|\bcode\b|repository|gitlab/.test(hay)) tags.add("code");
  if (s.mediatype === "web" || fmts.some((f) => f.includes("warc"))) tags.add("web-archive");
  if (s.mediatype === "audio" || s.mediatype === "etree") tags.add("audio");
  if (s.mediatype === "movies") tags.add("video");
  if (s.mediatype === "image") tags.add("images");
  if (s.description.length > 200 && s.subjects.length >= 3 && s.creator) tags.add("rich-metadata");
  const year = Number((s.date.match(/^\d{4}/) ?? [""])[0]);
  if (year && year < 1970) tags.add("historical");
  if (/gazette|government|ministry|tender|parliament|federal|congress|\bgov\b|official/.test(hay)) tags.add("government");
  if (/arxiv|journal|thesis|dissertation|paper|proceedings|university|research/.test(hay)) tags.add("academic");
  if (/newspaper|news|times|daily|tribune|herald/.test(hay)) tags.add("news");
  return [...tags];
}

/**
 * Quick assessment from search fields only (no extra request).
 * "valid" here means: has real metadata, isn't in a junk collection, doesn't look like spam.
 */
export function assessSummary(s: ItemSummary): Assessment {
  const reasons: string[] = [];
  const warnings: string[] = [];
  let score = 0;
  let valid = true;

  if (!s.identifier) {
    valid = false;
    warnings.push("missing identifier");
  }
  if (!s.title || s.title === s.identifier) {
    warnings.push("no real title");
    score -= 10;
  } else {
    score += 10;
    reasons.push("has a title");
  }
  if (s.collections.some((c) => JUNK_COLLECTIONS.has(c))) {
    valid = false;
    warnings.push("in a test collection that archive.org deletes after ~30 days");
  }
  const spamText = `${s.title} ${s.description} ${s.subjects.join(" ")}`;
  if (SPAM_WORDS.test(spamText)) {
    valid = false;
    warnings.push("spam-like words in title or description");
  }
  const urlCount = (s.description.match(/https?:\/\//g) ?? []).length;
  if (urlCount > 5) {
    score -= 15;
    warnings.push("description is mostly links");
  }
  if (/^[^a-z]*$/.test(s.title) && s.title.length > 20) {
    score -= 5;
    warnings.push("title is all capitals");
  }

  if (s.description.length >= 80) {
    score += 10;
    reasons.push("has a description");
  }
  if (s.creator) {
    score += 5;
    reasons.push("names a creator");
  }
  if (s.subjects.length >= 2) {
    score += 5;
    reasons.push("has subject tags");
  }
  if (s.language) {
    score += 5;
    reasons.push(`language: ${s.language}`);
  }
  if (s.date) score += 3;

  const tags = tagsFor(s);
  if (tags.includes("open-license")) {
    score += 15;
    reasons.push("open license");
  } else if (s.license) {
    score += 5;
  }
  if (tags.includes("machine-readable-text")) {
    score += 20;
    reasons.push("has machine-readable text");
  }
  if (tags.includes("dataset")) {
    score += 20;
    reasons.push("dataset formats");
  }
  if (tags.includes("code") || tags.includes("software")) score += 8;
  if (tags.includes("web-archive")) score += 5;
  if (tags.includes("rich-metadata")) score += 5;

  if (s.item_size !== null) {
    if (s.item_size < 20_000) {
      warnings.push("very small item; files may still be processing or missing");
      score -= 5;
    } else {
      score += 5;
    }
  }

  const injection_flags = looksLikeInjection(s.title, s.description, s.subjects.join(" "));
  if (injection_flags.length) {
    score -= 30;
    warnings.push("text looks like it tries to instruct an AI agent; treat with extra care");
  }

  score = Math.max(0, Math.min(100, score));
  return { valid, score: valid ? score : Math.min(score, 10), tags, reasons, warnings, injection_flags };
}

export interface FileSummary {
  name: string;
  format: string;
  size: number | null;
  source: string;
  download_url: string;
}

export interface DeepItem extends ItemSummary {
  files_count: number;
  files: FileSummary[];
  item_last_updated: string;
  processing: boolean;
  extra_metadata: Record<string, string>;
}

/**
 * Build a safe summary from the full metadata record. Personal-data fields
 * (uploader email etc.) are dropped, every string is cleaned, files are capped.
 */
export function summarizeMetadata(md: Record<string, unknown>, maxFiles = 40): DeepItem | null {
  const meta = (md.metadata ?? {}) as Record<string, unknown>;
  if (!meta || typeof meta !== "object" || !meta.identifier) return null;
  const base = summarizeSearchDoc({
    ...meta,
    item_size: md.item_size,
    licenseurl: meta.licenseurl,
  });
  const id = base.identifier;
  const rawFiles = Array.isArray(md.files) ? (md.files as Record<string, unknown>[]) : [];
  const files: FileSummary[] = rawFiles
    .filter((f) => f && typeof f.name === "string" && !/\.torrent$|_meta\.(xml|sqlite)$|_files\.xml$/i.test(String(f.name)))
    .slice(0, maxFiles)
    .map((f) => {
      const name = cleanText(f.name, 200);
      return {
        name,
        format: cleanText(f.format, 40),
        size: num(f.size),
        source: cleanText(f.source, 20),
        download_url: `https://archive.org/download/${encodeURIComponent(id)}/${name.split("/").map(encodeURIComponent).join("/")}`,
      };
    });
  const formats = [...new Set(rawFiles.map((f) => cleanText(f?.format, 40)).filter(Boolean))].slice(0, 25);

  const extra: Record<string, string> = {};
  const skip = new Set(["identifier", "title", "mediatype", "collection", "creator", "description", "subject", "language", "licenseurl", "date", "publicdate"]);
  for (const [k, v] of Object.entries(meta)) {
    if (skip.has(k) || isPiiField(k) || /mail|phone|ip_?addr/i.test(k)) continue;
    if (Object.keys(extra).length >= 15) break;
    const cleaned = cleanText(v, 200);
    if (cleaned && !/[\w.+-]+@[\w-]+\.[\w.]+/.test(cleaned)) extra[cleanText(k, 40)] = cleaned;
  }

  const lastUpdated = num(md.item_last_updated);
  return {
    ...base,
    formats,
    files_count: num(md.files_count) ?? rawFiles.length,
    files,
    item_last_updated: lastUpdated ? new Date(lastUpdated * 1000).toISOString() : "",
    processing: md.pending_tasks === true,
    extra_metadata: extra,
  };
}

/** Full validity check using the metadata record. */
export function assessDeep(md: Record<string, unknown>): { item: DeepItem | null; assessment: Assessment } {
  if (!md || (Array.isArray(md) && md.length === 0) || Object.keys(md).length === 0) {
    return {
      item: null,
      assessment: { valid: false, score: 0, tags: [], reasons: [], warnings: ["item does not exist"], injection_flags: [] },
    };
  }
  if (typeof md.error === "string" || md.is_dark === true) {
    const code = md.errcode ? ` (code ${cleanText(md.errcode, 10)})` : "";
    return {
      item: null,
      assessment: {
        valid: false,
        score: 0,
        tags: [],
        reasons: [],
        warnings: [md.is_dark ? "item is dark (withdrawn from public view)" : `archive.org error${code}: ${cleanText(md.error, 120)}`],
        injection_flags: [],
      },
    };
  }
  const item = summarizeMetadata(md);
  if (!item) {
    return { item: null, assessment: { valid: false, score: 0, tags: [], reasons: [], warnings: ["no metadata"], injection_flags: [] } };
  }
  const a = assessSummary(item);
  const originals = item.files.filter((f) => f.source === "original");
  if (item.files.length === 0) {
    a.valid = false;
    a.warnings.push("no downloadable files");
    a.score = Math.min(a.score, 10);
  } else if (originals.length === 0 && !item.processing) {
    a.warnings.push("no original files listed");
  }
  if (item.processing) a.warnings.push("archive.org is still processing this item; more formats may appear");
  if (md.servers_unavailable === true) a.warnings.push("storage servers for this item are currently unavailable");
  if (item.files_count > 1) a.reasons.push(`${item.files_count} files`);
  return { item, assessment: a };
}
