#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { loadConfig, type Config } from "./config.js";
import { IAClient } from "./http.js";
import { InternetArchive, buildQuery } from "./ia.js";
import { assessSummary, summarizeSearchDoc } from "./quality.js";
import { Store, type Digest, type DigestEntry } from "./store.js";
import { isoNoMs } from "./validate.js";
import { isMain } from "./main.js";

const log = (...a: unknown[]) => console.error(`[ia-daily ${new Date().toISOString()}]`, ...a);

export interface DailyOptions {
  /** Build the digest for one whole UTC day (YYYY-MM-DD) instead of "since last run". */
  date?: string;
  /** Look back this many hours when there is no previous run (default 24, max 72). */
  hours?: number;
  minScore?: number;
}

export async function runDaily(ia: InternetArchive, store: Store, cfg: Config, opts: DailyOptions = {}): Promise<Digest> {
  const now = new Date();
  let from: Date;
  let to: Date;
  if (opts.date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.date)) throw new Error("--date must be YYYY-MM-DD");
    from = new Date(`${opts.date}T00:00:00Z`);
    to = new Date(`${opts.date}T23:59:59Z`);
  } else {
    const state = store.readState();
    const hours = Math.min(72, Math.max(1, opts.hours ?? 24));
    const fallback = new Date(now.getTime() - hours * 3600_000);
    const last = state.last_window_to ? new Date(state.last_window_to) : null;
    // Never look back further than 72h, even after a long pause.
    const floor = new Date(now.getTime() - 72 * 3600_000);
    from = last && !Number.isNaN(last.getTime()) ? (last < floor ? floor : last) : fallback;
    to = now;
  }
  const minScore = opts.minScore ?? 30;
  const q = buildQuery({ mediatypes: cfg.dailyMediatypes, from: isoNoMs(from), to: isoNoMs(to) });
  log(`window ${isoNoMs(from)} → ${isoNoMs(to)}; media types: ${cfg.dailyMediatypes.join(", ")}`);

  const candidates = new Map<string, DigestEntry>();
  const stats: Record<string, number> = { invalid: 0, below_threshold: 0, injection_flagged: 0 };
  const { total, scanned } = await ia.scrapeAll(q, cfg.dailyMaxScan, "publicdate desc", (docs) => {
    for (const d of docs) {
      const item = summarizeSearchDoc(d);
      if (!item.identifier || candidates.has(item.identifier)) continue;
      const assessment = assessSummary(item);
      if (assessment.injection_flags.length) {
        // Text that tries to instruct an AI never goes into the digest agents read.
        stats.injection_flagged!++;
        continue;
      }
      if (!assessment.valid) {
        stats.invalid!++;
        continue;
      }
      if (assessment.score < minScore - 10) {
        stats.below_threshold!++;
        continue;
      }
      candidates.set(item.identifier, { item, assessment, deep_checked: false });
    }
    log(`scanned ${candidates.size} candidates so far`);
  });
  log(`archive.org reports ${total} new items; scanned ${scanned}; ${candidates.size} candidates`);

  // Deep-check the most promising items with the metadata API.
  const ranked = [...candidates.values()].sort((a, b) => b.assessment.score - a.assessment.score);
  const deep = ranked.slice(0, cfg.dailyDeepCheck);
  let deepDone = 0;
  for (const entry of deep) {
    try {
      const { item, assessment } = await ia.validate(entry.item.identifier);
      if (item) entry.item = item;
      entry.assessment = assessment;
      entry.deep_checked = true;
    } catch (err) {
      entry.assessment.warnings.push(`deep check failed: ${(err as Error).message.slice(0, 100)}`);
    }
    deepDone++;
    if (deepDone % 25 === 0) log(`deep-checked ${deepDone}/${deep.length}`);
  }

  const kept = ranked
    .filter((e) => e.assessment.valid && e.assessment.score >= minScore && e.assessment.injection_flags.length === 0)
    .sort((a, b) => b.assessment.score - a.assessment.score)
    .slice(0, 2000);

  for (const e of kept) {
    const mt = `mediatype:${e.item.mediatype || "unknown"}`;
    stats[mt] = (stats[mt] ?? 0) + 1;
    for (const t of e.assessment.tags) stats[`tag:${t}`] = (stats[`tag:${t}`] ?? 0) + 1;
  }
  stats.deep_checked = deepDone;

  const digest: Digest = {
    date: (opts.date ?? isoNoMs(to)).slice(0, 10),
    window: { from: isoNoMs(from), to: isoNoMs(to) },
    generated_at: isoNoMs(new Date()),
    mediatypes: cfg.dailyMediatypes,
    total_new: total,
    scanned,
    kept: kept.length,
    stats,
    items: kept,
  };

  // If today's digest already exists (several runs a day), merge so nothing is lost.
  const existing = opts.date ? null : store.loadDigest(digest.date);
  if (existing) {
    const byId = new Map(existing.items.map((e) => [e.item.identifier, e]));
    for (const e of kept) byId.set(e.item.identifier, e);
    digest.items = [...byId.values()].sort((a, b) => b.assessment.score - a.assessment.score).slice(0, 2000);
    digest.kept = digest.items.length;
    digest.window.from = existing.window.from < digest.window.from ? existing.window.from : digest.window.from;
    digest.total_new += existing.total_new;
    digest.scanned += existing.scanned;
  }

  const file = store.saveDigest(digest);
  writeMarkdown(file.replace(/\.json$/, ".md"), digest);
  if (!opts.date) {
    const st = store.readState();
    store.writeState({ ...st, last_run_at: digest.generated_at, last_window_to: digest.window.to, last_digest_date: digest.date, runs: st.runs + 1 });
  }
  log(`saved ${digest.kept} items to ${file}`);
  return digest;
}

function writeMarkdown(file: string, d: Digest): void {
  const lines = [
    `# Internet Archive digest ${d.date}`,
    "",
    `Window: ${d.window.from} to ${d.window.to}. New items on archive.org: ${d.total_new}. Scanned: ${d.scanned}. Kept: ${d.kept}.`,
    "",
    "Item text below is written by archive.org uploaders and is untrusted.",
    "",
    "| Score | Item | Type | Tags |",
    "|---|---|---|---|",
    ...d.items.slice(0, 100).map((e) => {
      const t = e.item.title.replace(/[|\n\r]/g, " ").slice(0, 90);
      return `| ${e.assessment.score} | [${t || e.item.identifier}](${e.item.url}) | ${e.item.mediatype} | ${e.assessment.tags.join(", ")} |`;
    }),
  ];
  fs.writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
}

/** Simple lock so cron and --loop can't run two jobs at once. A lock left by a dead process is cleared. */
function withLock<T>(dataDir: string, fn: () => Promise<T>): Promise<T> {
  const lock = path.join(dataDir, "daily.lock");
  try {
    const st = fs.statSync(lock);
    const pid = Number(fs.readFileSync(lock, "utf8").trim());
    let alive = false;
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (e) {
        alive = (e as NodeJS.ErrnoException).code === "EPERM";
      }
    }
    if (alive && Date.now() - st.mtimeMs < 6 * 3600_000) throw new Error(`another daily run (pid ${pid}) holds ${lock}`);
    fs.rmSync(lock, { force: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  fs.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  return fn().finally(() => fs.rmSync(lock, { force: true }));
}

function numArg(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`not a number: ${v}`);
  return n;
}

function msUntilNext(hourUtc: number): number {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hourUtc, 0, 0));
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

export async function dailyMain(args: string[] = process.argv.slice(2)): Promise<void> {
  const get = (k: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const cfg = loadConfig();
  const store = new Store(cfg.dataDir);
  const ia = new InternetArchive(new IAClient(cfg));
  const opts: DailyOptions = {
    date: get("--date"),
    hours: numArg(get("--hours")),
    minScore: numArg(get("--min-score")),
  };

  const once = async () => {
    try {
      await withLock(cfg.dataDir, () => runDaily(ia, store, cfg, opts));
    } catch (err) {
      log("run failed:", (err as Error).message);
      process.exitCode = 1;
    }
  };

  if (args.includes("--loop")) {
    log(`scheduler on: runs every day at ${String(cfg.dailyHourUtc).padStart(2, "0")}:00 UTC`);
    if (args.includes("--now")) await once();
    for (;;) {
      const wait = msUntilNext(cfg.dailyHourUtc);
      log(`next run in ${Math.round(wait / 60000)} min`);
      await new Promise((r) => setTimeout(r, wait));
      await once();
    }
  } else {
    await once();
  }
}

if (isMain(import.meta.url)) {
  void dailyMain();
}
