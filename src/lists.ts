/**
 * Reading lists: named lists of books, archive.org items and archived web pages, kept as small JSON
 * files in shiphip's own data folder on the user's machine. This is the only place where a tool call
 * writes a file, and it is fenced in: list names become safe file names, sizes are capped, writes are
 * atomic, and nothing here talks to the network.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { cleanText, looksLikeInjection } from "./sanitize.js";
import { citeUrlAllowed, formatCitation, type CiteSource } from "./cite.js";

export const LIST_LIMITS = { lists: 50, itemsPerList: 500, nameChars: 80, noteChars: 500, fileBytes: 1_000_000 } as const;

export type ListItemKind = "book" | "audiobook" | "textbook" | "item" | "web";

export interface ListItem {
  id: string;
  kind: ListItemKind;
  title: string;
  authors: string[];
  year: number | null;
  url: string;
  /** Library or site name, e.g. "Internet Archive" or "Project Gutenberg". */
  site: string;
  license: string;
  credit?: string;
  identifier?: string;
  note?: string;
  added_at: string;
}

export interface ReadingList {
  name: string;
  slug: string;
  created_at: string;
  updated_at: string;
  items: ListItem[];
}

export interface NewItem {
  kind: ListItemKind;
  title: string;
  authors?: string[];
  year?: number | null;
  url: string;
  site: string;
  license?: string;
  credit?: string;
  identifier?: string;
  note?: string;
}

export class ListError extends Error {}

/** "Climate Reading, 2027!" -> "climate-reading-2027". Only [a-z0-9-], so a name can never become a path. */
export function slugify(name: string): string {
  const slug = cleanText(name, LIST_LIMITS.nameChars)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  if (!slug) throw new ListError("Give the list a name with at least one letter or digit");
  return slug;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,59}\.json$/;

/** Only links shiphip itself hands out can be saved: archive.org, the Wayback Machine and the libraries' own pages. */
export function saveUrlAllowed(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  if (u.hostname === "archive.org" || u.hostname === "web.archive.org") return true;
  return citeUrlAllowed(url);
}

function itemId(url: string): string {
  return crypto.createHash("sha256").update(url).digest("hex").slice(0, 10);
}

export class ListStore {
  readonly dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "lists");
  }

  private file(slug: string): string {
    const f = `${slug}.json`;
    if (!SLUG_RE.test(f)) throw new ListError("Bad list name");
    return path.join(this.dir, f);
  }

  private write(l: ReadingList): void {
    const text = JSON.stringify(l, null, 2);
    if (Buffer.byteLength(text) > LIST_LIMITS.fileBytes) throw new ListError("This list is full (1 MB). Start another list.");
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const target = this.file(l.slug);
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, target);
  }

  /** Read one list. Anything malformed on disk is skipped rather than trusted. */
  get(name: string): ReadingList | null {
    const slug = slugify(name);
    let raw: unknown;
    try {
      const f = this.file(slug);
      if (fs.statSync(f).size > LIST_LIMITS.fileBytes) return null;
      raw = JSON.parse(fs.readFileSync(f, "utf8"));
    } catch {
      return null;
    }
    const r = raw as Partial<ReadingList>;
    if (!r || typeof r !== "object" || !Array.isArray(r.items)) return null;
    const items = r.items
      .filter((i): i is ListItem => !!i && typeof i === "object" && typeof (i as ListItem).url === "string" && saveUrlAllowed((i as ListItem).url))
      .slice(0, LIST_LIMITS.itemsPerList)
      .map((i) => ({
        id: itemId(i.url),
        kind: (["book", "audiobook", "textbook", "item", "web"] as const).includes(i.kind) ? i.kind : "item",
        title: cleanText(i.title, 400) || i.url,
        authors: (Array.isArray(i.authors) ? i.authors : []).map((a) => cleanText(a, 160)).filter(Boolean).slice(0, 25),
        year: typeof i.year === "number" && Number.isInteger(i.year) ? i.year : null,
        url: i.url,
        site: cleanText(i.site, 120) || new URL(i.url).hostname,
        license: cleanText(i.license, 300) || "Check the item's license on its page",
        credit: cleanText(i.credit, 300) || undefined,
        identifier: cleanText(i.identifier, 100) || undefined,
        note: cleanText(i.note, LIST_LIMITS.noteChars) || undefined,
        added_at: cleanText(i.added_at, 40),
      }));
    return { name: cleanText(r.name, LIST_LIMITS.nameChars) || slug, slug, created_at: cleanText(r.created_at, 40), updated_at: cleanText(r.updated_at, 40), items };
  }

  /** Every list, newest change first, without the items. */
  all(): { name: string; slug: string; items: number; updated_at: string }[] {
    let files: string[] = [];
    try {
      files = fs.readdirSync(this.dir).filter((f) => SLUG_RE.test(f));
    } catch {
      return [];
    }
    return files
      .map((f) => this.get(f.slice(0, -5)))
      .filter((l): l is ReadingList => !!l)
      .map((l) => ({ name: l.name, slug: l.slug, items: l.items.length, updated_at: l.updated_at }))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }

  /** Add an item, or update its note if the same link is already on the list. Creates the list if needed. */
  add(name: string, item: NewItem, now = new Date()): { list: ReadingList; item: ListItem; created_list: boolean; already_saved: boolean } {
    if (!saveUrlAllowed(item.url)) throw new ListError("Only links that shiphip returns can be saved: archive.org, the Wayback Machine, or a library's own page");
    const slug = slugify(name);
    const stamp = now.toISOString().replace(/\.\d{3}Z$/, "Z");
    let list = this.get(slug);
    const created = !list;
    if (!list) {
      if (this.all().length >= LIST_LIMITS.lists) throw new ListError(`You already have ${LIST_LIMITS.lists} lists. Delete one to start another.`);
      list = { name: cleanText(name, LIST_LIMITS.nameChars), slug, created_at: stamp, updated_at: stamp, items: [] };
    }
    const url = new URL(item.url).toString();
    const id = itemId(url);
    const note = cleanText(item.note, LIST_LIMITS.noteChars) || undefined;
    const existing = list.items.find((i) => i.id === id);
    if (existing) {
      if (note) existing.note = note;
    } else {
      if (list.items.length >= LIST_LIMITS.itemsPerList) throw new ListError(`This list already has ${LIST_LIMITS.itemsPerList} items. Start another list.`);
      list.items.push({
        id,
        kind: item.kind,
        title: cleanText(item.title, 400) || url,
        authors: (item.authors ?? []).map((a) => cleanText(a, 160)).filter(Boolean).slice(0, 25),
        year: item.year ?? null,
        url,
        site: cleanText(item.site, 120),
        license: cleanText(item.license, 300) || "Check the item's license on its page",
        credit: cleanText(item.credit, 300) || undefined,
        identifier: item.identifier,
        note,
        added_at: stamp,
      });
    }
    list.updated_at = stamp;
    this.write(list);
    return { list, item: existing ?? list.items[list.items.length - 1]!, created_list: created, already_saved: !!existing };
  }

  /** Remove items by id or by link. Returns how many were removed. */
  remove(name: string, refs: string[]): { list: ReadingList; removed: number } {
    const list = this.get(name);
    if (!list) throw new ListError(`No list called "${cleanText(name, 80)}"`);
    const ids = new Set(refs.map((r) => (/^[0-9a-f]{10}$/.test(r) ? r : saveUrlAllowed(r) ? itemId(new URL(r).toString()) : r)));
    const before = list.items.length;
    list.items = list.items.filter((i) => !ids.has(i.id));
    list.updated_at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    if (list.items.length !== before) this.write(list);
    return { list, removed: before - list.items.length };
  }

  /** Delete a whole list. The caller must repeat its name, so a stray call can't empty the wrong one. */
  delete(name: string, confirmName: string): boolean {
    const slug = slugify(name);
    if (slugify(confirmName) !== slug) throw new ListError("To delete a list, repeat its name in confirm_name");
    try {
      fs.unlinkSync(this.file(slug));
      return true;
    } catch {
      return false;
    }
  }
}

/** One citation per item, in the chosen style, formatted locally. */
export function exportList(list: ReadingList, format: "apa" | "mla" | "bibtex" | "markdown", accessed = new Date()) {
  const cite = (i: ListItem) => {
    const src: CiteSource = { title: i.title, authors: i.authors, year: i.year, site: i.site, url: i.url, kind: i.kind, license: i.license, credit: i.credit };
    return formatCitation(src, new Date(i.added_at || accessed.toISOString()));
  };
  if (format === "markdown") {
    const lines = [`# ${list.name}`, ""];
    for (const i of list.items) {
      const by = i.authors.length ? `, ${i.authors.join("; ")}` : "";
      lines.push(`- [${i.title.replace(/[[\]]/g, "")}](${i.url})${by}${i.year ? ` (${i.year})` : ""}. ${i.site}. License: ${i.license}.${i.note ? ` Note: ${i.note}` : ""}`);
    }
    return { format, text: lines.join("\n") };
  }
  const cites = list.items.map(cite);
  return { format, text: cites.map((c) => c[format]).join(format === "bibtex" ? "\n\n" : "\n") };
}

export function itemFlags(list: ReadingList): string[] {
  return list.items.flatMap((i) => [...looksLikeInjection(`${i.title} ${i.note ?? ""}`)].map((f) => `${i.id}: ${f}`));
}
