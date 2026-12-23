import type { Config } from "./config.js";

/**
 * The only hosts this server ever sends a request to. Every URL is built by this code from
 * validated parts; a URL that doesn't resolve to one of these hosts over HTTPS is refused.
 */
export const ALLOWED_HOSTS = new Set(["archive.org", "web.archive.org"]);

/** Who a client may talk to: exact host names and, optionally, a pattern (e.g. language wikis). */
export interface HostPolicy {
  hosts: Set<string>;
  pattern?: RegExp;
}

export interface ClientOptions {
  /** Hosts this client may reach (default: archive.org and web.archive.org). */
  hostPolicy?: HostPolicy;
  /** Requests per second for this client (default: IA_RATE_PER_SEC). */
  ratePerSec?: number;
}

/**
 * archive.org serves file downloads from numbered storage nodes (for example
 * ia800300.us.archive.org or dn720004.ca.archive.org). A download may only be *redirected*
 * there by archive.org itself; the server never builds a URL for these hosts.
 */
export const DOWNLOAD_NODE_RE = /^(ia|dn)\d{3,7}\.[a-z]{2}\.archive\.org$/;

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

interface RawResponse {
  status: number;
  text: string;
  headers: Headers;
  finalUrl: string;
}

export interface ArchivedPage {
  text: string;
  contentType: string;
  finalUrl: string;
}

export interface TextSlice {
  text: string;
  total?: number;
  partial: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Polite, hardened HTTP client for archive.org:
 * - HTTPS + host allowlist, no redirects to other hosts
 * - token-bucket rate limit and a concurrency cap
 * - timeout and a hard cap on response size
 * - exponential backoff with jitter that honours 429 / 503 and Retry-After
 * - LRU cache with a TTL, and identical requests in flight are shared (one network call)
 * - a circuit breaker: after repeated failures it fails fast for a cool-down, instead of
 *   piling retries onto a struggling archive.org
 */
export class IAClient {
  private tokens: number;
  private lastRefill = Date.now();
  private active = 0;
  private queue: Array<() => void> = [];
  private cache = new Map<string, CacheEntry>();
  private inflight = new Map<string, Promise<unknown>>();
  private consecutiveFailures = 0;
  private openUntil = 0;
  public stats = { requests: 0, cacheHits: 0, coalesced: 0, retries: 0, errors: 0, rateLimited: 0, breakerTrips: 0 };

  private readonly policy: HostPolicy;
  private readonly rate: number;

  constructor(
    private readonly cfg: Config,
    private readonly fetchImpl: FetchLike = (u, i) => fetch(u, i),
    opts: ClientOptions = {},
  ) {
    this.policy = opts.hostPolicy ?? { hosts: ALLOWED_HOSTS };
    this.rate = opts.ratePerSec ?? cfg.ratePerSec;
    this.tokens = 1;
  }

  /** Build a URL for one of this client's hosts from validated parts. */
  url(host: string, pathname: string, params: Record<string, string | number | boolean | undefined> = {}): string {
    if (!this.hostAllowed(host)) throw new IAHttpError(`Host not allowed: ${host}`);
    const u = new URL(`https://${host}`);
    u.pathname = pathname;
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined) continue;
      u.searchParams.set(k, String(v));
    }
    return u.toString();
  }

  private hostAllowed(host: string): boolean {
    return this.policy.hosts.has(host) || (this.policy.pattern?.test(host) ?? false);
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

  /** Circuit-breaker state, for the status tool. */
  breaker(): { state: "closed" | "open"; consecutive_failures: number; retry_after_sec?: number } {
    const now = Date.now();
    return now < this.openUntil
      ? { state: "open", consecutive_failures: this.consecutiveFailures, retry_after_sec: Math.ceil((this.openUntil - now) / 1000) }
      : { state: "closed", consecutive_failures: this.consecutiveFailures };
  }

  private assertAllowed(url: string, allowDownloadNodes = false): URL {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new IAHttpError("Invalid URL");
    }
    if (u.protocol !== "https:") throw new IAHttpError("Only HTTPS is allowed");
    const okHost = this.hostAllowed(u.hostname) || (allowDownloadNodes && DOWNLOAD_NODE_RE.test(u.hostname));
    if (!okHost) throw new IAHttpError(`Host not allowed: ${u.hostname}`);
    if (u.username || u.password) throw new IAHttpError("Credentials in URL are not allowed");
    if (u.port) throw new IAHttpError("Custom ports are not allowed");
    return u;
  }

  private async takeToken(): Promise<void> {
    for (;;) {
      const now = Date.now();
      const elapsed = (now - this.lastRefill) / 1000;
      this.lastRefill = now;
      const burst = Math.max(1, Math.ceil(this.rate));
      this.tokens = Math.min(burst, this.tokens + elapsed * this.rate);
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      await sleep(Math.ceil(((1 - this.tokens) / this.rate) * 1000));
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

  private async readCapped(res: Response, cap: number): Promise<string> {
    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > cap) {
      await res.body?.cancel().catch(() => undefined);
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
      if (total > cap) {
        await reader.cancel();
        throw new IAHttpError(`Response exceeded ${cap} bytes`);
      }
      chunks.push(value);
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(Buffer.concat(chunks));
  }

  private cacheGet(key: string): unknown | undefined {
    if (this.cfg.cacheTtlMs <= 0) return undefined;
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at >= this.cfg.cacheTtlMs) {
      this.cache.delete(key);
      return undefined;
    }
    // LRU: move to the end so the least recently used entry is evicted first.
    this.cache.delete(key);
    this.cache.set(key, hit);
    this.stats.cacheHits++;
    return hit.value;
  }

  private cacheSet(key: string, value: unknown): void {
    if (this.cfg.cacheTtlMs <= 0) return;
    this.cache.set(key, { at: Date.now(), value });
    while (this.cache.size > 2000) {
      const first = this.cache.keys().next().value;
      if (first === undefined) break;
      this.cache.delete(first);
    }
  }

  /**
   * Fetch with retries, redirects (allowlist only), size cap and the circuit breaker.
   * Returns the decoded body; callers parse it.
   */
  private async fetchRaw(
    url: string,
    opts: {
      retries?: number;
      accept: string;
      range?: string;
      maxBytes?: number;
      allowDownloadNodes?: boolean;
      timeoutMs?: number;
      allowErrorJson?: boolean;
      largeFile?: boolean;
      /** Extra headers, such as an API key. Dropped if a redirect leaves the first host. */
      headers?: Record<string, string>;
    },
  ): Promise<RawResponse> {
    const firstHost = new URL(url).hostname;
    this.assertAllowed(url);
    if (Date.now() < this.openUntil) {
      throw new IAHttpError(
        `${new URL(url).hostname} looks unavailable right now, so requests are paused for ${Math.ceil((this.openUntil - Date.now()) / 1000)} s. Try again shortly.`,
        undefined,
        true,
      );
    }
    const maxRetries = opts.retries ?? 3;
    // largeFile is only used for whole catalog files (Project Gutenberg's weekly CSV, about 21 MB).
    const cap = opts.largeFile ? Math.min(opts.maxBytes ?? 48 * 1024 * 1024, 48 * 1024 * 1024) : Math.min(opts.maxBytes ?? this.cfg.maxResponseBytes, this.cfg.maxResponseBytes);
    let attempt = 0;
    let redirects = 0;
    let lastErr: unknown;
    while (attempt <= maxRetries) {
      await this.acquire();
      try {
        await this.takeToken();
        this.stats.requests++;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? this.cfg.requestTimeoutMs);
        let res: Response;
        let text: string | undefined;
        const headers: Record<string, string> = { "User-Agent": this.cfg.userAgent, Accept: opts.accept };
        if (opts.range) headers.Range = opts.range;
        if (opts.headers && new URL(url).hostname === firstHost) Object.assign(headers, opts.headers);
        try {
          res = await this.fetchImpl(url, { method: "GET", headers, redirect: "manual", signal: ctrl.signal });
          // Some archive.org APIs explain a bad query in a JSON body on a 400; let callers read it.
          if (res.ok || res.status === 206 || (opts.allowErrorJson && res.status === 400)) text = await this.readCapped(res, cap);
        } finally {
          clearTimeout(timer);
        }

        if (res.status >= 300 && res.status < 400) {
          // Follow a redirect only if it stays on an allowlisted HTTPS host.
          await res.body?.cancel().catch(() => undefined);
          const loc = res.headers.get("location");
          if (!loc) throw new IAHttpError(`Redirect without location (${res.status})`, res.status);
          if (++redirects > 5) throw new IAHttpError("Too many redirects");
          const next = new URL(loc, url).toString();
          this.assertAllowed(next, opts.allowDownloadNodes);
          url = next;
          continue;
        }

        if ([429, 500, 502, 503, 504].includes(res.status)) {
          await res.body?.cancel().catch(() => undefined);
          if (res.status === 429) this.stats.rateLimited++;
          const ra = Number(res.headers.get("retry-after"));
          const wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 120) * 1000 : 1000 * 2 ** attempt;
          const msg =
            res.status === 429 && new URL(url).hostname === "web.archive.org"
              ? "The Wayback Machine is limiting requests from this network (429). This is common on cloud servers; try again later or from another network."
              : `${new URL(url).hostname} returned ${res.status}`;
          throw Object.assign(new IAHttpError(msg, res.status, true), { wait });
        }
        if (text === undefined) {
          await res.body?.cancel().catch(() => undefined);
          const host = new URL(url).hostname;
          const msg = res.status === 404 ? `Not found on ${host}` : res.status === 416 ? "Offset is past the end of the file" : `${host} returned ${res.status}`;
          throw new IAHttpError(msg, res.status, false);
        }
        this.consecutiveFailures = 0;
        return { status: res.status, text, headers: res.headers, finalUrl: url };
      } catch (err) {
        lastErr = err;
        const isAbort = err instanceof Error && err.name === "AbortError";
        const retryable = isAbort || (err instanceof IAHttpError && err.retryable) || err instanceof TypeError;
        if (!retryable || attempt >= maxRetries) {
          this.stats.errors++;
          if (retryable) this.noteFailure();
          const host = new URL(url).hostname;
          if (isAbort) throw new IAHttpError(`${host} request timed out`, undefined, true);
          if (err instanceof TypeError) throw new IAHttpError(`Could not reach ${host} (network error). Check the internet connection or proxy.`, undefined, true);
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

  private noteFailure(): void {
    this.consecutiveFailures++;
    if (this.consecutiveFailures >= this.cfg.breakerThreshold) {
      this.openUntil = Date.now() + this.cfg.breakerCooldownMs;
      this.stats.breakerTrips++;
      this.consecutiveFailures = 0;
    }
  }

  /** Run fn once per key at a time; concurrent callers with the same key share the result. */
  private coalesce<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const running = this.inflight.get(key);
    if (running) {
      this.stats.coalesced++;
      return running as Promise<T>;
    }
    const p = fn().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  /** GET a JSON document from an allowlisted archive.org URL. */
  async getJson<T = unknown>(
    url: string,
    opts: { cache?: boolean; retries?: number; timeoutMs?: number; allowErrorJson?: boolean; headers?: Record<string, string> } = {},
  ): Promise<T> {
    this.assertAllowed(url);
    const useCache = opts.cache !== false;
    if (useCache) {
      const hit = this.cacheGet(url);
      if (hit !== undefined) return hit as T;
    }
    return this.coalesce(`json ${url}`, async () => {
      const res = await this.fetchRaw(url, { retries: opts.retries, accept: "application/json", timeoutMs: opts.timeoutMs, allowErrorJson: opts.allowErrorJson, headers: opts.headers });
      let parsed: unknown;
      try {
        parsed = JSON.parse(res.text);
      } catch {
        throw new IAHttpError(`${new URL(url).hostname} returned a response that is not JSON (it may be busy or showing a check page)`, res.status, false);
      }
      if (useCache && res.status < 400) this.cacheSet(url, parsed);
      return parsed as T;
    });
  }

  /**
   * GET part of a text file from archive.org's download service. Downloads redirect to a
   * storage node, which is the only case where those hosts are allowed.
   * Asks for a byte range, so a 50 MB book costs only the slice an agent reads.
   */
  async getTextRange(url: string, offset: number, length: number): Promise<TextSlice> {
    const u = this.assertAllowed(url);
    if (u.hostname !== "archive.org" || !u.pathname.startsWith("/download/")) throw new IAHttpError("Only archive.org downloads can be read");
    const key = `text ${url} ${offset} ${length}`;
    const hit = this.cacheGet(key);
    if (hit !== undefined) return hit as TextSlice;
    return this.coalesce(key, async () => {
      const res = await this.fetchRaw(url, {
        accept: "text/plain, */*;q=0.1",
        range: `bytes=${offset}-${offset + length - 1}`,
        // A server that ignores Range sends the whole file; allow some slack, then slice.
        maxBytes: Math.max(length * 4, 2 * 1024 * 1024),
        allowDownloadNodes: true,
      });
      let text = res.text;
      let total: number | undefined;
      const m = /\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "");
      if (m) total = Number(m[1]);
      if (res.status === 200) {
        // Range ignored: we got the file from byte 0.
        const buf = Buffer.from(text, "utf8");
        total = buf.byteLength;
        text = new TextDecoder("utf-8", { fatal: false }).decode(buf.subarray(offset, offset + length));
      }
      const out: TextSlice = { text, total, partial: res.status === 206 };
      this.cacheSet(key, out);
      return out;
    });
  }

  /**
   * GET an archived copy of a page from the Wayback Machine (raw "id_" replay, no toolbar).
   * Only web.archive.org/web/ URLs are allowed, redirects must stay there, and only text
   * content types are accepted. The live site is never contacted.
   */
  async getWaybackPage(url: string, maxBytes = 3 * 1024 * 1024): Promise<ArchivedPage> {
    const u = this.assertAllowed(url);
    if (u.hostname !== "web.archive.org" || !u.pathname.startsWith("/web/")) throw new IAHttpError("Only Wayback Machine snapshots can be read");
    const key = `wb ${url}`;
    const hit = this.cacheGet(key);
    if (hit !== undefined) return hit as ArchivedPage;
    return this.coalesce(key, async () => {
      const res = await this.fetchRaw(url, { accept: "text/html, text/plain;q=0.9, */*;q=0.1", maxBytes, retries: 2 });
      const fu = new URL(res.finalUrl);
      if (fu.hostname !== "web.archive.org" || !fu.pathname.startsWith("/web/")) throw new IAHttpError("Snapshot redirected outside the Wayback Machine");
      const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
      if (contentType && !/^(text\/|application\/(xhtml\+xml|xml|json))/.test(contentType)) {
        throw new IAHttpError(`This snapshot is not a text page (${contentType.split(";")[0]})`);
      }
      const out: ArchivedPage = { text: res.text, contentType, finalUrl: res.finalUrl };
      this.cacheSet(key, out);
      return out;
    });
  }

  /** GET a plain-text resource (a catalog file or a text derivative) from an allowed host. */
  async getText(
    url: string,
    opts: { range?: { offset: number; length: number }; largeFile?: boolean; maxBytes?: number; timeoutMs?: number; accept?: string; headers?: Record<string, string> } = {},
  ): Promise<TextSlice> {
    this.assertAllowed(url);
    const key = `txt ${url} ${opts.range ? `${opts.range.offset}+${opts.range.length}` : "all"}`;
    const hit = opts.largeFile ? undefined : this.cacheGet(key);
    if (hit !== undefined) return hit as TextSlice;
    return this.coalesce(key, async () => {
      const r = opts.range;
      const res = await this.fetchRaw(url, {
        accept: opts.accept ?? "text/plain, text/csv, */*;q=0.1",
        headers: opts.headers,
        range: r ? `bytes=${r.offset}-${r.offset + r.length - 1}` : undefined,
        largeFile: opts.largeFile,
        maxBytes: opts.maxBytes ?? (r ? Math.max(r.length * 4, 2 * 1024 * 1024) : undefined),
        timeoutMs: opts.timeoutMs,
      });
      let text = res.text;
      let total: number | undefined;
      const m = /\/(\d+)\s*$/.exec(res.headers.get("content-range") ?? "");
      if (m) total = Number(m[1]);
      if (r && res.status === 200) {
        const buf = Buffer.from(text, "utf8");
        total = buf.byteLength;
        text = new TextDecoder("utf-8", { fatal: false }).decode(buf.subarray(r.offset, r.offset + r.length));
      }
      const out: TextSlice = { text, total, partial: res.status === 206 };
      if (!opts.largeFile) this.cacheSet(key, out);
      return out;
    });
  }
}
