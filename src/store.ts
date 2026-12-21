import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { Assessment, DeepItem, ItemSummary } from "./quality.js";

export interface DigestEntry {
  item: ItemSummary | DeepItem;
  assessment: Assessment;
  deep_checked: boolean;
}

export interface Digest {
  date: string; // YYYY-MM-DD (UTC day covered)
  window: { from: string; to: string };
  generated_at: string;
  mediatypes: string[];
  total_new: number; // archive.org's count of new items in the window
  scanned: number;
  kept: number;
  stats: Record<string, number>;
  items: DigestEntry[];
}

export interface State {
  last_run_at?: string;
  last_window_to?: string;
  last_digest_date?: string;
  runs: number;
}

const DATE_FILE_RE = /^\d{4}-\d{2}-\d{2}\.json$/;

/** File-based store: one JSON digest per day, a small state file, and an append-only audit log. */
export class Store {
  readonly digestDir: string;
  private readonly statePath: string;
  private readonly auditPath: string;

  constructor(readonly dataDir: string) {
    this.digestDir = path.join(dataDir, "digests");
    this.statePath = path.join(dataDir, "state.json");
    this.auditPath = path.join(dataDir, "audit.log.jsonl");
    fs.mkdirSync(this.digestDir, { recursive: true, mode: 0o700 });
  }

  /** Write atomically (temp file + rename) so a crash never leaves half a digest. */
  private writeJson(file: string, data: unknown): void {
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  readState(): State {
    try {
      const s = JSON.parse(fs.readFileSync(this.statePath, "utf8")) as State;
      return { ...s, runs: typeof s.runs === "number" ? s.runs : 0 };
    } catch {
      return { runs: 0 };
    }
  }

  writeState(s: State): void {
    this.writeJson(this.statePath, s);
  }

  saveDigest(d: Digest): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) throw new Error("bad digest date");
    const file = path.join(this.digestDir, `${d.date}.json`);
    this.writeJson(file, d);
    return file;
  }

  listDigestDates(): string[] {
    try {
      return fs
        .readdirSync(this.digestDir)
        .filter((f) => DATE_FILE_RE.test(f))
        .map((f) => f.slice(0, 10))
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  loadDigest(date?: string): Digest | null {
    const d = date ?? this.listDigestDates()[0];
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    const file = path.join(this.digestDir, `${d}.json`);
    // path is built only from a validated date, so it can't escape digestDir
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")) as Digest;
    } catch {
      return null;
    }
  }

  /**
   * Hash-chained audit log of tool calls. Each line holds the hash of the previous
   * line, so edits or deletions are detectable. Arguments are stored as a hash, not
   * in clear, so the log never keeps what an agent searched for.
   */
  private lastHash: string | null = null;

  audit(event: { tool: string; args: unknown; ok: boolean; ms: number; bytes: number; error?: string }): void {
    try {
      if (this.lastHash === null) {
        this.lastHash = "genesis";
        if (fs.existsSync(this.auditPath)) {
          const lines = fs.readFileSync(this.auditPath, "utf8").trimEnd().split("\n");
          const last = lines[lines.length - 1];
          if (last) this.lastHash = (JSON.parse(last) as { hash: string }).hash ?? "genesis";
        }
      }
      const rec = {
        at: new Date().toISOString(),
        tool: event.tool,
        args_sha256: crypto.createHash("sha256").update(JSON.stringify(event.args ?? null)).digest("hex"),
        ok: event.ok,
        ms: event.ms,
        bytes: event.bytes,
        error: event.error?.slice(0, 200),
        prev: this.lastHash,
      };
      const hash = crypto.createHash("sha256").update(JSON.stringify(rec)).digest("hex");
      fs.appendFileSync(this.auditPath, JSON.stringify({ ...rec, hash }) + "\n", { mode: 0o600 });
      this.lastHash = hash;
    } catch {
      // auditing must never break a tool call
    }
  }

  verifyAudit(): { ok: boolean; lines: number; broken_at?: number } {
    if (!fs.existsSync(this.auditPath)) return { ok: true, lines: 0 };
    const lines = fs.readFileSync(this.auditPath, "utf8").trimEnd().split("\n").filter(Boolean);
    let prev = "genesis";
    for (let i = 0; i < lines.length; i++) {
      const { hash, ...rec } = JSON.parse(lines[i]!) as Record<string, unknown> & { hash: string; prev: string };
      if (rec.prev !== prev) return { ok: false, lines: lines.length, broken_at: i + 1 };
      const h = crypto.createHash("sha256").update(JSON.stringify(rec)).digest("hex");
      if (h !== hash) return { ok: false, lines: lines.length, broken_at: i + 1 };
      prev = hash;
    }
    return { ok: true, lines: lines.length };
  }
}
