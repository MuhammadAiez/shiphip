import path from "node:path";

export const VERSION = "1.0.0";
export const TOOL_NAME = "ia-agent-mcp";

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
}

export function loadConfig(): Config {
  const contact = safeHeaderValue(process.env.IA_CONTACT);
  const model = safeHeaderValue(process.env.IA_AGENT_MODEL, 60);
  const parts = [`${TOOL_NAME}/${VERSION}`, "(read-only MCP server for AI agents"];
  if (model) parts.push(`; model ${model}`);
  if (contact) parts.push(`; contact ${contact}`);
  const userAgent = parts.join(" ") + ")";

  const mts = (process.env.IA_DAILY_MEDIATYPES ?? "texts,data,software,audio,movies,image,web")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is MediaType => (MEDIATYPES as readonly string[]).includes(s));

  return {
    dataDir: path.resolve(process.env.IA_DATA_DIR ?? "./data"),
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
  };
}
