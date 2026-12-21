import type { Config } from "./config.js";

/**
 * The only hosts this server ever talks to. Every URL is built by this code from
 * validated parts; a URL that doesn't resolve to one of these hosts over HTTPS is refused.
 */
export const ALLOWED_HOSTS = new Set(["archive.org", "web.archive.org"]);

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class IAHttpError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = "IAHttpError";
  }
}

interface CacheEntry {
  at: number;
  value: unknown;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Polite, hardened HTTP client for archive.org:
 * - HTTPS + host allowlist, no redirects to other hosts
 * - token-bucket rate limit and a concurrency cap
 * - timeout and a hard cap on response size
 * - exponential backoff that honours 429 / 503 and Retry-After
 * - small in-memory cache so repeated agent calls don't re-hit archive.org
 */
export class IAClient {
  private tokens: number;
  private lastRefill = Date.now();
  private active = 0;
  private queue: Array<() => void> = [];
  private cache = new Map<string, CacheEntry>();
  public stats = { requests: 0, cacheHits: 0, retries: 0, errors: 0, rateLimited: 0 };

  constructor(
    private readonly cfg: Config,
    private readonly fetchImpl: FetchLike = (u, i) => fetch(u, i),
  ) {
    this.tokens = Math.max(1, cfg.ratePerSec);
  }

  static buildUrl(host: string, pathname: string, params: Record<string, string | number | boolean | undefined>): string {
    if (!ALLOWED_HOSTS.has(host)) throw new IAHttpError(`Host not allowed: ${host}`);
    const u = new URL(`https://${host}`);
    u.pathname = pathname;
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined) continue;
      u.searchParams.set(k, String(v));
    }
    return u.toString();
  }

  private assertAllowed(url: string): void {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new IAHttpError("Invalid URL");
    }
    if (u.protocol !== "https:") throw new IAHttpError("Only HTTPS is allowed");
    if (!ALLOWED_HOSTS.has(u.hostname)) throw new IAHttpError(`Host not allowed: ${u.hostname}`);
    if (u.username || u.password) throw new IAHttpError("Credentials in URL are not allowed");
  }

  private async takeToken(): Promise<void> {
    for (;;) {
      const now = Date.now();
      const elapsed = (now - this.lastRefill) / 1000;
      this.lastRefill = now;
      const burst = Math.max(1, Math.ceil(this.cfg.ratePerSec));
      this.tokens = Math.min(burst, this.tokens + elapsed * this.cfg.ratePerSec);
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      await sleep(Math.ceil(((1 - this.tokens) / this.cfg.ratePerSec) * 1000));
    }
  }

  private async acquire(): Promise<void> {
    if (this.active < this.cfg.maxConcurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
  }

  private release(): void {
    this.active--;
    const next = this.queue.shift();
    if (next) next();
  }

  private async readCapped(res: Response): Promise<string> {
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > this.cfg.maxResponseBytes) {
      throw new IAHttpError(`Response too large (${declared} bytes)`);
    }
    if (!res.body) return await res.text();
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > this.cfg.maxResponseBytes) {
        await reader.cancel();
        throw new IAHttpError(`Response exceeded ${this.cfg.maxResponseBytes} bytes`);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  /** GET a JSON document from an allowlisted archive.org URL. */
  async getJson<T = unknown>(url: string, opts: { cache?: boolean; retries?: number } = {}): Promise<T> {
    this.assertAllowed(url);
    const useCache = opts.cache !== false && this.cfg.cacheTtlMs > 0;
    if (useCache) {
      const hit = this.cache.get(url);
      if (hit && Date.now() - hit.at < this.cfg.cacheTtlMs) {
        this.stats.cacheHits++;
        return hit.value as T;
      }
    }

    const maxRetries = opts.retries ?? 3;
    let attempt = 0;
    let lastErr: unknown;
    while (attempt <= maxRetries) {
      await this.acquire();
      try {
        await this.takeToken();
        this.stats.requests++;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), this.cfg.requestTimeoutMs);
        let res: Response;
        try {
          res = await this.fetchImpl(url, {
            method: "GET",
            headers: { "User-Agent": this.cfg.userAgent, Accept: "application/json" },
            redirect: "manual",
            signal: ctrl.signal,
          });
        } finally {
          clearTimeout(timer);
        }

        if (res.status >= 300 && res.status < 400) {
          // Follow a redirect only if it stays on an allowlisted HTTPS host.
          const loc = res.headers.get("location");
          if (!loc) throw new IAHttpError(`Redirect without location (${res.status})`, res.status);
          const next = new URL(loc, url).toString();
          this.assertAllowed(next);
          url = next;
          attempt++;
          continue;
        }

        if (res.status === 429 || res.status === 503 || res.status === 502 || res.status === 504) {
          if (res.status === 429) this.stats.rateLimited++;
          const ra = Number(res.headers.get("retry-after"));
          const wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 120) * 1000 : 1000 * 2 ** attempt;
          throw Object.assign(new IAHttpError(`archive.org returned ${res.status}`, res.status, true), { wait });
        }
        if (!res.ok) throw new IAHttpError(`archive.org returned ${res.status}`, res.status, false);

        const text = await this.readCapped(res);
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new IAHttpError("archive.org returned a response that is not JSON", res.status, false);
        }
        if (useCache) {
          this.cache.set(url, { at: Date.now(), value: parsed });
          if (this.cache.size > 2000) {
            const first = this.cache.keys().next().value;
            if (first !== undefined) this.cache.delete(first);
          }
        }
        return parsed as T;
      } catch (err) {
        lastErr = err;
        const isAbort = err instanceof Error && err.name === "AbortError";
        const retryable = isAbort || (err instanceof IAHttpError && err.retryable) || err instanceof TypeError;
        if (!retryable || attempt >= maxRetries) {
          this.stats.errors++;
          if (isAbort) throw new IAHttpError("archive.org request timed out", undefined, true);
          throw err;
        }
        this.stats.retries++;
        const wait = (err as { wait?: number }).wait ?? 1000 * 2 ** attempt;
        await sleep(wait + Math.floor(Math.random() * 250));
        attempt++;
      } finally {
        this.release();
      }
    }
    throw lastErr instanceof Error ? lastErr : new IAHttpError("Request failed");
  }
}
