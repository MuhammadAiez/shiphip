#!/usr/bin/env node
/**
 * Live smoke test against the real archive.org. Starts the built server over stdio,
 * calls every tool once, runs a small daily job into a temporary folder, and prints
 * PASS/FAIL per step. Run on any machine that can reach archive.org:  npm run smoke
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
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

async function main() {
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
    args: [path.join(here, "server.js")],
    env: { ...process.env, IA_DATA_DIR: dataDir } as Record<string, string>,
    stderr: "inherit",
  });
  const client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(transport);

  await step("list tools", async () => {
    const { tools } = await client.listTools();
    if (tools.length !== 9) throw new Error(`expected 9 tools, got ${tools.length}`);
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
  await step(`ia_validate_item (${id})`, async () => {
    const b = body(await client.callTool({ name: "ia_validate_item", arguments: { identifier: id } }));
    console.log(`      valid=${b.data.valid} score=${b.data.score} files=${b.data.files_count}`);
  });

  await step(`ia_get_item (${id})`, async () => {
    const b = body(await client.callTool({ name: "ia_get_item", arguments: { identifier: id, max_files: 5 } }));
    if (JSON.stringify(b).match(/[\w.+-]+@[\w-]+\.[\w.]+/)) throw new Error("an email address leaked into the output");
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
  console.log(failed ? `\n${failed} step(s) failed` : "\nAll live checks passed");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("smoke test crashed:", (err as Error).message);
  process.exit(1);
});
