/**
 * Checking whether a link still works means contacting an address a user gave. That is the
 * only place shiphip talks to hosts outside its allowlists, so it is fenced in:
 *  - http and https only, ports 80 and 443 only, no credentials in the URL;
 *  - host names are resolved first and refused if any address is private, loopback,
 *    link-local, carrier-grade NAT, multicast or reserved; the connection is then made to the
 *    address that was checked (no second DNS lookup, so DNS rebinding can't swap it);
 *  - every redirect hop is checked the same way, at most 4 hops;
 *  - HEAD first, GET only if HEAD isn't supported, and the body is never read (except for
 *    the one page the user asks to scan, capped at 1 MB of text);
 *  - an 8 second timeout, at most 3 checks at once, and at most 2 at a time per host.
 */
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

export type LinkStatus = "ok" | "dead" | "unsure" | "refused";

export interface LinkCheck {
  url: string;
  status: LinkStatus;
  http_status?: number;
  final_url?: string;
  reason: string;
}

export interface PageFetch {
  url: string;
  text: string;
  contentType: string;
}

export interface LinkFetcher {
  check(url: string): Promise<LinkCheck>;
  page(url: string): Promise<PageFetch>;
}

const PRIVATE_NAME_RE = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|.*\.home|.*\.corp|.*\.intranet|.*\.arpa)$/i;

/** True for any address a public link should never point at. */
export function isPrivateAddress(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number, number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return /^(fc|fd|fe[89ab]|ff)/.test(s) || s.startsWith("64:ff9b:") || s.startsWith("100::") || s.startsWith("2001:db8");
  }
  return true;
}

/** Why a URL may not be contacted, or null if it may. Checks the text of the URL only. */
export function urlProblem(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "not a valid URL";
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "only http and https links are checked";
  if (u.username || u.password) return "links with a user name or password are not checked";
  if (u.port && u.port !== "80" && u.port !== "443") return "only ports 80 and 443 are checked";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return isPrivateAddress(host) ? "private or internal address" : null;
  if (!host.includes(".") || PRIVATE_NAME_RE.test(host)) return "private or internal host name";
  return null;
}

type Resolver = (host: string) => Promise<string[]>;

const defaultResolver: Resolver = async (host) => (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address);

interface RawResult {
  status: number;
  location?: string;
  contentType: string;
  body?: string;
}

/**
 * The real link checker. `resolve` and `request` can be replaced in tests; everything else
 * (URL rules, address rules, redirects, limits) is the code that runs in production.
 */
export class SafeLinkFetcher implements LinkFetcher {
  private active = 0;
  private queue: (() => void)[] = [];
  private perHost = new Map<string, number>();

  constructor(
    private readonly userAgent: string,
    private readonly resolve: Resolver = defaultResolver,
    private readonly timeoutMs = 8000,
  ) {}

  private async slot<T>(host: string, fn: () => Promise<T>): Promise<T> {
    while (this.active >= 3 || (this.perHost.get(host) ?? 0) >= 2) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    this.perHost.set(host, (this.perHost.get(host) ?? 0) + 1);
    try {
      return await fn();
    } finally {
      this.active--;
      this.perHost.set(host, (this.perHost.get(host) ?? 1) - 1);
      this.queue.splice(0).forEach((r) => r());
    }
  }

  /** Resolve a host and return one checked public address, or throw a refusal. */
  private async address(u: URL): Promise<string> {
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host)) return host;
    let addrs: string[];
    try {
      addrs = await this.resolve(host);
    } catch (e) {
      // Offline, or behind a proxy that hides DNS, every name fails. Only call a site dead if other names still resolve.
      const code = (e as { code?: string }).code;
      const working = (code === "ENOTFOUND" || code === "ENODATA") && (await this.resolve("archive.org").then((a) => a.length > 0).catch(() => false));
      if (!working) throw new Error("this computer can't look up host names right now");
      throw Object.assign(new Error("the host name doesn't exist"), { dead: true });
    }
    if (!addrs.length) throw Object.assign(new Error("the host name doesn't exist"), { dead: true });
    if (addrs.some(isPrivateAddress)) throw Object.assign(new Error("the host name points to a private or internal address"), { refused: true });
    return addrs[0]!;
  }

  private once(u: URL, addr: string, method: "HEAD" | "GET", readBody: boolean): Promise<RawResult> {
    const mod = u.protocol === "https:" ? https : http;
    return new Promise((resolve, reject) => {
      const req = mod.request(
        {
          protocol: u.protocol,
          hostname: u.hostname.replace(/^\[|\]$/g, ""),
          port: Number(u.port) || (u.protocol === "https:" ? 443 : 80),
          path: `${u.pathname}${u.search}`,
          method,
          headers: { "User-Agent": this.userAgent, Accept: readBody ? "text/html, text/plain, text/markdown;q=0.9" : "*/*", ...(readBody || method === "HEAD" ? {} : { Range: "bytes=0-0" }) },
          // Connect to the address that was checked, not to whatever a second lookup returns.
          lookup: ((_h: string, opts: { all?: boolean }, cb: (err: Error | null, a: unknown, f?: number) => void) =>
            opts?.all ? cb(null, [{ address: addr, family: net.isIP(addr) }]) : cb(null, addr, net.isIP(addr))) as unknown as net.LookupFunction,
          timeout: this.timeoutMs,
        },
        (res) => {
          const out: RawResult = {
            status: res.statusCode ?? 0,
            location: typeof res.headers.location === "string" ? res.headers.location : undefined,
            contentType: String(res.headers["content-type"] ?? "").toLowerCase(),
          };
          if (!readBody || out.status >= 300) {
            res.destroy();
            return resolve(out);
          }
          if (!/^(text\/(html|plain|markdown|x-markdown)|application\/xhtml\+xml)/.test(out.contentType)) {
            res.destroy();
            return reject(new Error(`the page is not text (${out.contentType.split(";")[0] || "unknown type"})`));
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (c: Buffer) => {
            size += c.length;
            if (size > 1024 * 1024) {
              res.destroy();
              reject(new Error("the page is larger than 1 MB"));
            } else chunks.push(c);
          });
          res.on("end", () => resolve({ ...out, body: Buffer.concat(chunks).toString("utf8") }));
          res.on("error", reject);
        },
      );
      const timer = setTimeout(() => req.destroy(Object.assign(new Error("timed out"), { timeout: true })), this.timeoutMs + 500);
      req.on("timeout", () => req.destroy(Object.assign(new Error("timed out"), { timeout: true })));
      req.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      req.on("close", () => clearTimeout(timer));
      req.end();
    });
  }

  /** Follow up to 4 redirects, checking every hop. */
  private async follow(start: string, method: "HEAD" | "GET", readBody: boolean): Promise<{ res: RawResult; finalUrl: string }> {
    let url = start;
    for (let hop = 0; hop <= 4; hop++) {
      const problem = urlProblem(url);
      if (problem) throw Object.assign(new Error(hop ? `it redirects to a link that isn't checked (${problem})` : problem), { refused: true });
      const u = new URL(url);
      const addr = await this.address(u);
      const res = await this.slot(u.hostname, () => this.once(u, addr, method, readBody));
      if ([301, 302, 303, 307, 308].includes(res.status) && res.location) {
        url = new URL(res.location, url).toString();
        continue;
      }
      return { res, finalUrl: url };
    }
    throw new Error("too many redirects");
  }

  async check(url: string): Promise<LinkCheck> {
    try {
      let { res, finalUrl } = await this.follow(url, "HEAD", false);
      // Many servers don't answer HEAD properly; ask for one byte instead.
      if ([400, 403, 405, 501].includes(res.status)) ({ res, finalUrl } = await this.follow(url, "GET", false));
      const s = res.status;
      const base = { url, http_status: s, final_url: finalUrl !== url ? finalUrl : undefined };
      if (s >= 200 && s < 300) return { ...base, status: "ok", reason: "the page answers" };
      if (s === 404 || s === 410) return { ...base, status: "dead", reason: s === 404 ? "page not found (404)" : "page gone (410)" };
      if (s === 401 || s === 403 || s === 429) return { ...base, status: "unsure", reason: `the site refused an automated check (${s}); it may work in a browser` };
      if (s >= 500) return { ...base, status: "unsure", reason: `the site had an error (${s})` };
      return { ...base, status: "unsure", reason: `unexpected answer (${s})` };
    } catch (err) {
      const e = err as Error & { refused?: boolean; dead?: boolean; timeout?: boolean; code?: string };
      if (e.refused) return { url, status: "refused", reason: e.message };
      if (e.dead || e.code === "ENOTFOUND") return { url, status: "dead", reason: "the host name doesn't exist" };
      if (e.code === "ECONNREFUSED") return { url, status: "dead", reason: "the server refused the connection" };
      if (e.timeout) return { url, status: "unsure", reason: "no answer within 8 seconds" };
      if (/CERT|SSL|TLS/i.test(e.code ?? e.message)) return { url, status: "unsure", reason: "the site's HTTPS certificate isn't valid" };
      return { url, status: "unsure", reason: `couldn't connect (${(e.code ?? e.message).slice(0, 60)})` };
    }
  }

  async page(url: string): Promise<PageFetch> {
    const { res, finalUrl } = await this.follow(url, "GET", true);
    if (res.status >= 400) throw new Error(`the page answered ${res.status}`);
    if (res.body === undefined) throw new Error("the page could not be read");
    return { url: finalUrl, text: res.body, contentType: res.contentType };
  }
}

/** Links in pasted text, Markdown or HTML: absolute http(s) URLs only, without trailing punctuation, deduplicated. */
export function extractLinks(text: string, base?: string): string[] {
  const out = new Set<string>();
  const add = (raw: string) => {
    let s = raw.trim().replace(/&amp;/g, "&");
    // Drop trailing punctuation, but keep a closing parenthesis that closes one in the link (Wikipedia style).
    s = s.replace(/[)\]}>.,;:!?'"]+$/, (m) => (m.startsWith(")") && (s.match(/\(/g)?.length ?? 0) >= (s.match(/\)/g)?.length ?? 0) ? ")" : ""));
    try {
      const u = new URL(s, base);
      if (u.protocol === "http:" || u.protocol === "https:") {
        u.hash = "";
        out.add(u.toString());
      }
    } catch {
      // not a link
    }
  };
  for (const m of text.matchAll(/\bhref\s*=\s*["']([^"'#][^"']{0,2000})["']/gi)) add(m[1]!);
  for (const m of text.matchAll(/\]\((https?:\/\/[^\s)]{1,2000}(?:\([^\s)]*\)[^\s)]*)?)\)/g)) add(m[1]!);
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`\]]{3,2000}/g)) add(m[0]!);
  return [...out];
}
