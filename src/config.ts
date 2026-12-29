import os from "node:os";
import path from "node:path";

export const VERSION = "1.8.2";
export const TOOL_NAME = "shiphip";
export const REPO_URL = "https://github.com/MuhammadAiez/shiphip";

/**
 * Where digests, state and the audit log live when IA_DATA_DIR is not set.
 * MCP clients such as Claude Desktop start servers from an unpredictable working
 * folder (on Windows often C:\Windows\System32), so a relative ./data is not safe.
 */
/** SHIPHIP_READING_LISTS=on|read|off. Anything else means the default, "on". */
export function readingListsEnv(env: NodeJS.ProcessEnv = process.env): "on" | "read" | "off" {
  const v = env.SHIPHIP_READING_LISTS?.trim().toLowerCase();
  return v === "read" || v === "off" ? v : "on";
}

export function defaultDataDir(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  const p = platform === "win32" ? path.win32 : path.posix;
  if (platform === "win32") return p.join(env.LOCALAPPDATA || p.join(home, "AppData", "Local"), TOOL_NAME);
  if (platform === "darwin") return p.join(home, "Library", "Application Support", TOOL_NAME);
  return p.join(env.XDG_DATA_HOME || p.join(home, ".local", "share"), TOOL_NAME);
}

/** Media types archive.org uses. Anything else is rejected before a request is made. */
export const MEDIATYPES = [
  "texts",
  "data",
  "software",
  "audio",
  "movies",
  "image",
  "web",
  "etree",
  "collection",
] as const;
export type MediaType = (typeof MEDIATYPES)[number];

function intEnv(name: string, def: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return def;
  const n = Number(raw);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function numEnv(name: string, def: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return def;
  const n = Number(raw);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

/** Only printable, short values are allowed in the User-Agent, so the header can't be abused. */
function safeHeaderValue(raw: string | undefined, max = 120): string {
  if (!raw) return "";
  return raw.replace(/[^\x20-\x7E]/g, "").replace(/[()]/g, "").trim().slice(0, max);
}

export interface Config {
  dataDir: string;
  /** Reading lists: "on" (save and read), "read" (read saved lists only) or "off" (no list tools). */
  readingLists: "on" | "read" | "off";
  ratePerSec: number;
  maxConcurrency: number;
  userAgent: string;
  requestTimeoutMs: number;
  maxResponseBytes: number;
  maxToolOutputChars: number;
  cacheTtlMs: number;
  dailyHourUtc: number;
  dailyMediatypes: MediaType[];
  dailyDeepCheck: number;
  dailyMaxScan: number;
  maxCallsPerMin: number;
  breakerThreshold: number;
  breakerCooldownMs: number;
  /** Optional keys for libraries that need one. Read from the environment only, never logged. */
  libraryKeys: LibraryKeys;
}

export interface LibraryKeys {
  googleBooks?: string;
  dpla?: string;
  europeana?: string;
  /** A Standard Ebooks Patrons Circle email unlocks their full catalog feed. */
  standardEbooksEmail?: string;
}

/** A key from the environment, if it looks like one. Anything with spaces or control characters is ignored. */
function keyEnv(name: string, re: RegExp): string | undefined {
  const v = process.env[name]?.trim();
  return v && re.test(v) ? v : undefined;
}

export function loadConfig(): Config {
  const contact = safeHeaderValue(process.env.IA_CONTACT) || REPO_URL;
  const model = safeHeaderValue(process.env.IA_AGENT_MODEL, 60);
  const notes = ["read-only Internet Archive MCP server for AI agents"];
  if (model) notes.push(`model ${model}`);
  notes.push(`+${contact}`);
  const userAgent = `${TOOL_NAME}/${VERSION} (${notes.join("; ")})`;

  const mts = (process.env.IA_DAILY_MEDIATYPES ?? "texts,data,software,audio,movies,image,web")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is MediaType => (MEDIATYPES as readonly string[]).includes(s));

  return {
    dataDir: process.env.IA_DATA_DIR?.trim() ? path.resolve(process.env.IA_DATA_DIR.trim()) : defaultDataDir(),
    readingLists: readingListsEnv(),
    ratePerSec: numEnv("IA_RATE_PER_SEC", 1, 0.1, 5),
    maxConcurrency: intEnv("IA_MAX_CONCURRENCY", 2, 1, 4),
    userAgent,
    requestTimeoutMs: intEnv("IA_TIMEOUT_MS", 20000, 2000, 60000),
    maxResponseBytes: intEnv("IA_MAX_RESPONSE_BYTES", 8 * 1024 * 1024, 64 * 1024, 32 * 1024 * 1024),
    maxToolOutputChars: intEnv("IA_MAX_TOOL_OUTPUT_CHARS", 60000, 4000, 200000),
    cacheTtlMs: intEnv("IA_CACHE_TTL_SEC", 900, 0, 86400) * 1000,
    dailyHourUtc: intEnv("IA_DAILY_HOUR_UTC", 2, 0, 23),
    dailyMediatypes: mts.length ? mts : ["texts", "data", "software"],
    dailyDeepCheck: intEnv("IA_DAILY_DEEP_CHECK", 150, 0, 1000),
    dailyMaxScan: intEnv("IA_DAILY_MAX_SCAN", 60000, 100, 200000),
    maxCallsPerMin: intEnv("IA_MAX_CALLS_PER_MIN", 60, 5, 600),
    breakerThreshold: intEnv("IA_BREAKER_THRESHOLD", 5, 2, 50),
    breakerCooldownMs: intEnv("IA_BREAKER_COOLDOWN_SEC", 30, 5, 600) * 1000,
    libraryKeys: {
      googleBooks: keyEnv("SHIPHIP_GOOGLE_BOOKS_KEY", /^[A-Za-z0-9_-]{20,80}$/),
      dpla: keyEnv("SHIPHIP_DPLA_KEY", /^[A-Za-z0-9]{20,64}$/),
      europeana: keyEnv("SHIPHIP_EUROPEANA_KEY", /^[A-Za-z0-9_-]{4,64}$/),
      standardEbooksEmail: keyEnv("SHIPHIP_STANDARD_EBOOKS_EMAIL", /^[^\s@:]{1,64}@[^\s@:]{1,190}\.[a-z]{2,24}$/i),
    },
  };
}
