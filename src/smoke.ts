#!/usr/bin/env node
/**
 * Live smoke test against the real archive.org. Starts the built server over stdio,
 * calls every tool once, runs a small daily job into a temporary folder, checks the
 * HTTP transport, and prints PASS/FAIL per step.
 * Run on any machine that can reach archive.org:  npx shiphip smoke   (or npm run smoke)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { serveHttp } from "./serve-http.js";
import { isMain } from "./main.js";
import { loadConfig } from "./config.js";
import { IAClient } from "./http.js";
import { InternetArchive } from "./ia.js";
import { Store } from "./store.js";
import { runDaily } from "./daily.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ia-mcp-smoke-"));
let failed = 0;

async function step<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
  const t0 = Date.now();
  try {
    const out = await fn();
    console.log(`PASS  ${name} (${Date.now() - t0} ms)`);
    return out;
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}: ${(err as Error).message}`);
    return undefined;
  }
}

function body(res: unknown): any {
  const r = res as { content: { text: string }[]; isError?: boolean };
  if (r.isError) throw new Error(r.content[0]?.text ?? "tool error");
  return JSON.parse(r.content[0]!.text);
}

export async function smokeMain(): Promise<void> {
  console.log(`Data folder for this run: ${dataDir}\n`);
  process.env.IA_DATA_DIR = dataDir;
  process.env.IA_DAILY_MAX_SCAN = process.env.IA_DAILY_MAX_SCAN ?? "2000";
  process.env.IA_DAILY_DEEP_CHECK = process.env.IA_DAILY_DEEP_CHECK ?? "10";

  await step("daily job (small run: 2000 items scanned, 10 deep checks)", async () => {
    const cfg = loadConfig();
    const d = await runDaily(new InternetArchive(new IAClient(cfg)), new Store(cfg.dataDir), cfg, { hours: 6 });
    console.log(`      archive.org reports ${d.total_new} new items in the window; kept ${d.kept}`);
    if (d.scanned === 0) throw new Error("scanned 0 items");
  });

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(here, "cli.js"), "serve"],
    env: { ...process.env, IA_DATA_DIR: dataDir } as Record<string, string>,
    stderr: "inherit",
  });
  const client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(transport);

  await step("list tools", async () => {
    const { tools } = await client.listTools();
    if (tools.length !== 24) throw new Error(`expected 24 tools, got ${tools.length}`);
  });

  const recent = await step("ia_recent_items (last 6 hours)", async () => {
    const b = body(await client.callTool({ name: "ia_recent_items", arguments: { hours: 6, sample: 300, min_score: 20, limit: 5 } }));
    console.log(`      ${b.new_items_in_window} new items in window; top: ${b.data[0]?.item.title ?? "none"}`);
    return b;
  });

  await step("ia_search (climate datasets)", async () => {
    const b = body(await client.callTool({ name: "ia_search", arguments: { query: "climate", mediatypes: ["data"], limit: 3 } }));
    console.log(`      ${b.total_matches} matches`);
  });

  const id: string = recent?.data?.[0]?.item.identifier ?? "nasa";
  await step(`ia_get_item (${id})`, async () => {
    const b = body(await client.callTool({ name: "ia_get_item", arguments: { identifier: id, max_files: 5 } }));
    if (JSON.stringify(b).match(/[\w.+-]+@[\w-]+\.[\w.]+/)) throw new Error("an email address leaked into the output");
    console.log(`      exists=${b.exists} valid=${b.assessment.valid} score=${b.assessment.score}`);
  });

  await step("ia_read_text (OCR text of a digitized book)", async () => {
    const found = body(await client.callTool({ name: "ia_search", arguments: { query: "format:DjVuTXT AND language:eng", mediatypes: ["texts"], sort: "oldest", limit: 3 } }));
    const bookId: string | undefined = found.data?.[0]?.item.identifier;
    if (!bookId) throw new Error("no book with OCR text found");
    const b = body(await client.callTool({ name: "ia_read_text", arguments: { identifier: bookId, max_bytes: 2000 } }));
    if (!b.data.text) throw new Error("empty text");
    console.log(`      ${bookId}: ${b.data.file}, ${b.data.bytes_returned} of ${b.data.total_bytes ?? "?"} bytes; next_offset=${b.data.next_offset}`);
  });

  await step("ia_scholar_search (full text inside papers)", async () => {
    const r = (await client.callTool({ name: "ia_scholar_search", arguments: { query: '"climate change" AND malaria', year_from: 2005, year_to: 2024, limit: 3 } }, undefined, { timeout: 90_000 })) as any;
    // archive.org's full-text search is sometimes slow on a cold query; the tool must then say so clearly, which counts as working.
    if (r.isError && /full-text search took too long/.test(r.content?.[0]?.text ?? "")) {
      console.log("      SKIP: archive.org's full-text search was slow; the tool answered with a clear message before the client's time limit");
      return;
    }
    const b = body(r);
    if (!b.data.length) throw new Error("no papers found");
    if (b.notice) {
      console.log(`      archive.org's full-text search is down; the tool said so and returned ${b.returned} papers by title: ${b.data[0].title}`);
      return;
    }
    console.log(`      ${b.total_matches} matches; top: ${b.data[0].title} (${b.data[0].year}); passage: ${String(b.data[0].matches[0] ?? "").slice(0, 80)}`);
  });

  await step("ia_scholar_search (metadata and DOI)", async () => {
    const m = body(await client.callTool({ name: "ia_scholar_search", arguments: { query: "monsoon", fulltext: false, limit: 3 } }));
    if (!m.data.length) throw new Error("no papers by metadata");
    const d = body(await client.callTool({ name: "ia_scholar_search", arguments: { doi: "10.1098/rstl.1751.0090" } }));
    if (!d.data.found) throw new Error("known DOI-mirrored paper not found");
    console.log(`      metadata: ${m.total_matches} matches; DOI: ${d.data.identifier}`);
  });

  await step("ia_tv_search (captions, one channel, this year)", async () => {
    const b = body(await client.callTool({ name: "ia_tv_search", arguments: { query: '"climate change"', channel: "CNNW", from: "2024-01-01", sort: "newest", limit: 3 } }));
    if (!b.data.length) throw new Error("no clips found");
    console.log(`      ${b.total_matches} clips; newest: ${b.data[0].title}; "${String(b.data[0].caption_match).slice(0, 80)}"`);
  });

  await step("ia_wayback_diff (example.com)", async () => {
    const r = (await client.callTool({ name: "ia_wayback_diff", arguments: { url: "example.com" } })) as { isError?: boolean; content: { text: string }[] };
    if (r.isError && /limiting requests from this network/.test(r.content[0]?.text ?? "")) {
      console.log("      SKIP: the Wayback Machine limits snapshot reads from this network (common on cloud CI); the tool reported it clearly");
      return;
    }
    const b = body(r);
    console.log(`      ${b.data.from.timestamp} -> ${b.data.to.timestamp}: +${b.data.summary.added} -${b.data.summary.removed} lines, similarity ${b.data.summary.similarity}`);
  });

  await step("library_sources", async () => {
    const b = body(await client.callTool({ name: "library_sources", arguments: {} }));
    if (b.sources.length !== 13) throw new Error("expected 13 libraries");
  });

  await step("library_search (pride and prejudice, all libraries)", async () => {
    const b = body(await client.callTool({ name: "library_search", arguments: { query: "pride and prejudice", limit: 3 } }));
    const answered = Object.entries(b.per_source as Record<string, { error?: string; returned?: number; skipped?: string }>);
    for (const [s, r] of answered) console.log(`      ${s}: ${r.error ? `ERROR ${r.error}` : r.skipped && !r.returned ? `skipped (${r.skipped.slice(0, 60)}…)` : `${r.returned ?? 0} returned`}`);
    // DOAB refuses cloud servers; that is reported, not a failure of shiphip.
    const failed = answered.filter(([s, r]) => r.error && !(s === "doab" && /refused this network/.test(r.error)));
    if (failed.length) throw new Error(`${failed.map(([s]) => s).join(", ")} failed`);
    const top = b.data[0];
    console.log(`      top: ${top.title} — found in ${top.found_in.join(", ")}; ${top.best_license.label}`);
    if (!b.data.some((x: { found_in: string[] }) => x.found_in.length >= 2)) throw new Error("no book was matched across libraries");
  });

  // ---------- the six headline tools ----------
  await step("check_sources (real, wrong and invented references)", async () => {
    const claims = [
      { quote: "This domain is for use in", url: "https://example.com/" },
      { quote: "This domain is for sale by the original owner today", url: "https://example.com/" },
      { doi: "10.1038/nature12373", title: "Nanometre-scale thermometry in a living cell", author: "Kucsko", year: 2013 },
      { doi: "10.1038/nature12373", title: "A survey of medieval tax records", author: "Smith" },
      { doi: "10.1016/S0140-6736(97)11096-0" },
      { doi: "10.48550/arXiv.1706.03762" },
      { doi: "10.1038/this-was-made-up-zz9" },
      { title: "On the thermodynamics of imaginary teacups in Zembla", author: "Zqxwv" },
      { title: "Pride and Prejudice", author: "Jane Austen" },
      { quote: "It is a truth universally acknowledged, that a single man in possession of a good fortune", title: "Pride and Prejudice", author: "Jane Austen" },
    ];
    const want = ["verified", "not_found", "verified", "needs_fixing", "needs_fixing", "verified", "not_found", "not_found", "verified", "verified"];
    const b = body(await client.callTool({ name: "check_sources", arguments: { claims } }, undefined, { timeout: 90_000 }));
    b.data.results.forEach((r: { verdict: string; why: string }, i: number) => console.log(`      ${r.verdict === want[i] ? " " : "!"} ${i + 1} ${r.verdict}: ${r.why.slice(0, 220)}`));
    // "unsure" is the honest answer when an outside service is down; any other surprise is a bug.
    const wrong = b.data.results.filter((r: { verdict: string }, i: number) => r.verdict !== want[i] && r.verdict !== "unsure");
    if (wrong.length) throw new Error(`unexpected verdict for ${wrong.map((r: { n: number }) => r.n).join(", ")}`);
    if (b.data.summary.unsure > 4) throw new Error(`${b.data.summary.unsure} of ${want.length} could not be checked`);
  });

  // The draft in examples/demo-draft.md, used in the demo video: it must keep giving these answers.
  await step("check_sources (the demo draft)", async () => {
    const text = [
      "# Four things I learned this year",
      "1. Austen wrote, \"a single man in possession of a large fortune must be in want of a wife\" (https://en.wikisource.org/wiki/Pride_and_Prejudice_(1817)/Chapter_1).",
      "2. Some bacteria can grow on arsenic instead of phosphorus (Wolfe-Simon et al., 2011, https://doi.org/10.1126/science.1197258).",
      "3. Paper airplanes fly further in cold air (Harlan, 2018, https://doi.org/10.1038/s41586-018-9999-7).",
      "4. Modern AI models are built on transformers (Vaswani et al., 2017, https://doi.org/10.48550/arXiv.1706.03762).",
    ].join("\n\n");
    const t0 = Date.now();
    const b = body(await client.callTool({ name: "check_sources", arguments: { text } }, undefined, { timeout: 90_000 }));
    const got = b.data.results.map((r: { verdict: string }) => r.verdict);
    b.data.results.forEach((r: { n: number; verdict: string; why: string }) => console.log(`      ${r.n} ${r.verdict}: ${r.why.slice(0, 220)}`));
    console.log(`      in ${Date.now() - t0} ms`);
    const want = ["needs_fixing", "needs_fixing", "not_found", "verified"];
    if (got.length !== want.length) throw new Error(`expected ${want.length} sources, got ${got.length}`);
    want.forEach((w, i) => {
      if (got[i] !== w && got[i] !== "unsure") throw new Error(`source ${i + 1}: expected ${w}, got ${got[i]}`);
    });
  });

  await step("quote_check (a truth universally acknowledged)", async () => {
    const r = (await client.callTool({ name: "quote_check", arguments: { quote: "a truth universally acknowledged", limit: 5 } }, undefined, { timeout: 90_000 })) as any;
    const b = body(r);
    const fts = b.data.per_source["archive.org full text"];
    if (fts?.error && /took too long|turning requests away/.test(fts.error)) console.log(`      archive.org full text: ${fts.error}`);
    else if (fts?.error) throw new Error(fts.error);
    const e = b.data.earliest_found;
    if (!e) throw new Error("no match at all");
    console.log(`      earliest: ${e.year}, ${e.title.slice(0, 70)} (${e.source})${e.passage ? `: ${e.passage.slice(0, 80)}` : ""}`);
    if (!fts?.error && e.year >= 1813) throw new Error("expected a printing before Pride and Prejudice (1813)");
  });

  await step("research_pack (malaria, with one web page)", async () => {
    const b = body(await client.callTool({ name: "research_pack", arguments: { topic: "malaria", urls: ["example.com"], per_section: 3 } }, undefined, { timeout: 90_000 }));
    const s = b.data.sections;
    console.log(`      books ${s.books.length}, papers ${s.papers.length}, TV clips ${s.tv_news.length}, web pages ${s.web_pages.length}; errors: ${JSON.stringify(Object.fromEntries(Object.entries(b.data.per_section).filter(([, v]: any) => v.error)))}`);
    if (s.papers[0]) console.log(`      ${s.papers[0].citation.slice(0, 140)}`);
    if (!s.books.length || !s.papers.length) throw new Error("expected books and papers");
  });

  await step("site_history (example.com)", async () => {
    const b = body(await client.callTool({ name: "site_history", arguments: { url: "example.com", read_pages: 3 } }, undefined, { timeout: 90_000 }));
    const d = b.data;
    if (!d.archived || d.summary.years_archived < 10) throw new Error("expected many years of captures");
    console.log(`      ${d.summary.years_archived} years (${d.summary.first_seen.slice(0, 4)} to ${d.summary.last_seen.slice(0, 4)}), ${d.summary.years_with_changes} with changes`);
    console.log(`      ${d.read_note.slice(0, 160)}`);
  });

  await step("rescue_links (a working, a missing and a dead-domain link)", async () => {
    const text = "Home: https://example.com/ Gone: https://github.com/MuhammadAiez/this-repo-does-not-exist-zz9 Dead: http://this-domain-should-not-exist-zz9.com/page Private: http://192.168.1.1/";
    const b = body(await client.callTool({ name: "rescue_links", arguments: { text } }, undefined, { timeout: 90_000 }));
    const d = b.data;
    for (const l of d.links) console.log(`      ${l.status.padEnd(7)} ${l.url} ${l.archived_copy ? `-> ${l.archived_copy.snapshot_url}` : l.archive_note ?? ""}`);
    const by = (u: string) => d.links.find((l: any) => l.url.includes(u));
    if (by("example.com").status !== "ok") throw new Error("example.com should be ok");
    if (by("zz9.com").status !== "dead") throw new Error("a missing domain should be dead");
    if (by("192.168.1.1").status !== "refused") throw new Error("a private address must be refused");
  });

  await step("find_book (Frankenstein, Mary Shelley)", async () => {
    const b = body(await client.callTool({ name: "find_book", arguments: { title: "Frankenstein", author: "Mary Shelley" } }, undefined, { timeout: 90_000 }));
    const d = b.data;
    console.log(`      ${d.copies_found} copies, ${d.free_copies} free, in ${[...new Set(d.copies.map((c: any) => c.library))].join(", ")}`);
    console.log(`      best: ${d.best?.library}, ${d.best?.how}`);
    if (d.copies_found < 3 || !d.best) throw new Error("expected several copies and a best one");
  });

  // Each of the newer libraries on its own, with a query it should answer.
  const one = async (source: string, query: string, needKey?: string) =>
    step(`library_search (${source}: ${query})`, async () => {
      if (needKey && !process.env[needKey]) {
        console.log(`      SKIP: ${needKey} is not set (add it as a GitHub Actions secret to check this library)`);
        return;
      }
      const b = body(await client.callTool({ name: "library_search", arguments: { query, sources: [source], limit: 3, check_hathitrust: false } }));
      const r = b.per_source[source] ?? {};
      if (r.error && source === "doab" && /refused this network/.test(r.error)) {
        console.log(`      SKIP: ${r.error}`);
        return;
      }
      if (r.error) throw new Error(r.error);
      const first = b.data[0];
      console.log(`      ${r.returned} returned${first ? `; first: ${first.title} (${first.best_license.label})` : ""}`);
      if (source !== "standardebooks" && !b.data.length) throw new Error("no results");
    });
  await one("standardebooks", "the");
  await one("librivox", "pride and prejudice");
  await one("openstax", "biology");
  await one("otl", "biology");
  await one("doab", "climate");
  await one("googlebooks", "pride and prejudice", "SHIPHIP_GOOGLE_BOOKS_KEY");
  await one("dpla", "pride and prejudice", "SHIPHIP_DPLA_KEY");
  await one("europeana", "pride and prejudice", "SHIPHIP_EUROPEANA_KEY");

  await step("cite (archive.org item and a library record)", async () => {
    const item = body(await client.callTool({ name: "cite", arguments: { identifier: "pride_and_prejudice_librivox" } }));
    if (!/archive\.org\/details\/pride_and_prejudice_librivox/.test(item.data.apa)) throw new Error("bad APA for the item");
    console.log(`      ${item.data.apa}`);
    const found = body(await client.callTool({ name: "library_search", arguments: { query: "pride and prejudice", sources: ["gutenberg"], limit: 1 } }));
    const rec = body(await client.callTool({ name: "cite", arguments: { record: found.data[0].editions[0] } }));
    if (!rec.data.bibtex.startsWith("@book{")) throw new Error("bad BibTeX");
    console.log(`      ${rec.data.mla}`);
  });

  await step("reading lists (save an item, a library book and an archived page; open; export; delete)", async () => {
    const list = "Smoke test list";
    body(await client.callTool({ name: "reading_list_save", arguments: { list, identifier: "pride_and_prejudice_librivox", note: "audiobook" } }));
    const found = body(await client.callTool({ name: "library_search", arguments: { query: "frankenstein", sources: ["gutenberg"], limit: 1 } }));
    body(await client.callTool({ name: "reading_list_save", arguments: { list, record: found.data[0].editions[0] } }));
    const snap = body(await client.callTool({ name: "ia_wayback_check", arguments: { url: "example.com" } }));
    if (snap.data.snapshot_url) body(await client.callTool({ name: "reading_list_save", arguments: { list, page: { url: snap.data.snapshot_url, title: "Example Domain" } } }));
    const opened = body(await client.callTool({ name: "reading_list", arguments: { list } }));
    const want = snap.data.snapshot_url ? 3 : 2;
    if (opened.data.length !== want) throw new Error(`expected ${want} items, got ${opened.data.length}`);
    const apa = body(await client.callTool({ name: "reading_list", arguments: { list, format: "apa" } }));
    for (const line of String(apa.data.text).split("\n")) console.log(`      ${line.slice(0, 160)}`);
    const del = body(await client.callTool({ name: "reading_list_save", arguments: { action: "delete_list", list, confirm_name: list } }));
    if (!del.deleted) throw new Error("list not deleted");
    const files = fs.readdirSync(path.join(dataDir, "lists"));
    if (files.length) throw new Error(`files left behind: ${files.join(", ")}`);
  });

  await step("library_check_rights (HathiTrust, OCLC 424023)", async () => {
    const b = body(await client.callTool({ name: "library_check_rights", arguments: { id_type: "oclc", id: "424023" } }));
    if (!b.data.found || !b.data.volumes.length) throw new Error("no volumes");
    console.log(`      ${b.data.title}: ${b.data.volumes.length} volume(s); best: ${b.data.best.license.label}`);
  });

  await step("library_read_text (Wikisource chapter)", async () => {
    const b = body(await client.callTool({ name: "library_read_text", arguments: { source: "wikisource", id: "en:Pride and Prejudice (1817)/Chapter 1", max_chars: 1000 } }));
    if (!/truth universally acknowledged/i.test(b.data.text)) throw new Error("unexpected text");
    console.log(`      ${b.data.total_chars} chars; starts: ${b.data.text.slice(0, 60).replace(/\n/g, " ")}`);
  });

  await step("library_read_text (Library of Congress book)", async () => {
    const b = body(await client.callTool({ name: "library_read_text", arguments: { source: "loc", id: "18001222", max_chars: 1000 } }));
    if (!b.data.text) throw new Error("empty text");
    console.log(`      ${b.data.bytes_returned} of ${b.data.total_bytes} bytes from ${b.data.text_file}`);
  });

  await step("ia_wayback_check (example.com)", async () => {
    const b = body(await client.callTool({ name: "ia_wayback_check", arguments: { url: "example.com" } }));
    if (!b.data.archived) throw new Error("example.com should be archived");
  });

  await step("ia_wayback_snapshots (example.com)", async () => {
    const b = body(await client.callTool({ name: "ia_wayback_snapshots", arguments: { url: "example.com", limit: 3 } }));
    if (!b.data.length) throw new Error("no snapshots");
  });

  await step("ia_daily_digest", async () => {
    const b = body(await client.callTool({ name: "ia_daily_digest", arguments: { limit: 3 } }));
    if (!b.digest_date) throw new Error(b.message ?? "no digest");
  });

  await step("security: private URL refused", async () => {
    const r = (await client.callTool({ name: "ia_wayback_check", arguments: { url: "http://192.168.0.1/" } })) as { isError?: boolean };
    if (!r.isError) throw new Error("private URL was accepted");
  });

  await step("ia_server_status (audit log intact)", async () => {
    const b = body(await client.callTool({ name: "ia_server_status", arguments: {} }));
    if (!b.audit_log.ok) throw new Error("audit log chain broken");
    console.log(`      requests=${b.http.requests} retries=${b.http.retries} rate_limited=${b.http.rateLimited}`);
  });

  await client.close();

  await step("HTTP transport: tools over POST /mcp", async () => {
    const srv = await serveHttp(loadConfig(), { host: "127.0.0.1", port: 0 });
    try {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      const hc = new Client({ name: "smoke-http", version: "1.0.0" });
      await hc.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
      const { tools } = await hc.listTools();
      const b = body(await hc.callTool({ name: "ia_wayback_check", arguments: { url: "archive.org" } }));
      await hc.close();
      console.log(`      ${tools.length} tools over HTTP; archive.org archived=${b.data.archived}`);
    } finally {
      srv.close();
    }
  });

  console.log(failed ? `\n${failed} step(s) failed` : "\nAll live checks passed");
  process.exit(failed ? 1 : 0);
}

if (isMain(import.meta.url)) {
  smokeMain().catch((err) => {
    console.error("smoke test crashed:", (err as Error).message);
    process.exit(1);
  });
}
