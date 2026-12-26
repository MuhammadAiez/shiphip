import http from "node:http";
import crypto from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { TOOL_NAME, VERSION, type Config } from "./config.js";
import { buildServer, createContext, type ServerContext } from "./server.js";
import type { FetchLike } from "./http.js";

export interface HttpOptions {
  host: string;
  port: number;
  /** Required when listening on anything other than loopback. */
  token?: string;
  /** Extra Origin values a browser-based client may send (exact match). */
  allowedOrigins?: string[];
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const MAX_BODY = 1024 * 1024;

function send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers });
  res.end(JSON.stringify(body));
}

function rpcError(res: http.ServerResponse, status: number, message: string, headers: Record<string, string> = {}) {
  send(res, status, { jsonrpc: "2.0", error: { code: -32000, message }, id: null }, headers);
}

/** "localhost:8787" -> "localhost", "[::1]:8787" -> "::1" */
function hostnameOf(hostHeader: string): string {
  try {
    return new URL(`http://${hostHeader}`).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    total += (chunk as Buffer).length;
    if (total > MAX_BODY) throw Object.assign(new Error("Request body too large"), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("Body is not valid JSON"), { status: 400 });
  }
}

/**
 * Stateless Streamable HTTP endpoint at POST /mcp (plus GET /healthz).
 *
 * Every request gets a fresh MCP server bound to one shared context, so rate limits,
 * cache, call budget and audit log are shared, but no per-client session state is kept.
 * This matches the direction of the MCP spec (stateless servers) and works behind any
 * load balancer.
 *
 * Safety: binds to 127.0.0.1 by default; refuses non-loopback binds without a bearer
 * token; checks Host and Origin against DNS-rebinding attacks; caps body size.
 */
export function createHttpHandler(ctx: ServerContext, opts: HttpOptions) {
  const openHost = !LOOPBACK.has(opts.host); // when exposed, Host is whatever the proxy sends; the token protects it
  const allowedOrigins = new Set(opts.allowedOrigins ?? []);

  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname === "/healthz" && req.method === "GET") {
        return send(res, 200, { ok: true, name: TOOL_NAME, version: VERSION, circuit_breaker: ctx.client.breaker().state });
      }
      if (url.pathname !== "/mcp") return send(res, 404, { error: "Not found. The MCP endpoint is POST /mcp" });

      // DNS-rebinding protection: a web page must not be able to drive a local server.
      if (!openHost && !LOOPBACK.has(hostnameOf(req.headers.host ?? ""))) return rpcError(res, 403, "Host not allowed");
      const origin = req.headers.origin;
      if (origin && !allowedOrigins.has(origin)) {
        let okLoopback = false;
        try {
          okLoopback = !openHost && LOOPBACK.has(new URL(origin).hostname.replace(/^\[|\]$/g, ""));
        } catch {
          okLoopback = false;
        }
        if (!okLoopback) return rpcError(res, 403, "Origin not allowed");
      }

      if (opts.token) {
        const auth = req.headers.authorization ?? "";
        const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        if (!given || !safeEqual(given, opts.token)) {
          return rpcError(res, 401, "Missing or wrong bearer token", { "www-authenticate": 'Bearer realm="shiphip"' });
        }
      }

      if (req.method !== "POST") {
        // Stateless server: no standalone SSE stream and no sessions to delete.
        return rpcError(res, 405, "Method not allowed. This server is stateless: use POST /mcp", { allow: "POST" });
      }

      const body = await readBody(req);
      const server = buildServer(ctx);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      const status = (err as { status?: number }).status ?? 500;
      if (!res.headersSent) rpcError(res, status, status === 500 ? "Internal server error" : (err as Error).message);
      else res.end();
    }
  };
}

export async function serveHttp(cfg: Config, opts: HttpOptions, deps: { fetchImpl?: FetchLike } = {}): Promise<http.Server> {
  if (!LOOPBACK.has(opts.host) && !opts.token) {
    throw new Error(
      `Refusing to listen on ${opts.host} without a token. Set IA_HTTP_TOKEN (or --token) to a long random secret, or keep the default host 127.0.0.1.`,
    );
  }
  if (opts.token && opts.token.length < 16) throw new Error("The HTTP token must be at least 16 characters");
  // Reached from beyond this machine, a server must not let callers write to its disk unless its owner says so.
  if (!LOOPBACK.has(opts.host) && !process.env.SHIPHIP_READING_LISTS?.trim() && cfg.readingLists === "on") cfg = { ...cfg, readingLists: "read" };
  const ctx = createContext(cfg, deps);
  const server = http.createServer(createHttpHandler(ctx, opts));
  server.requestTimeout = 120_000;
  server.headersTimeout = 30_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host, () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : opts.port;
  console.error(`[${TOOL_NAME}] ${VERSION} listening on http://${opts.host.includes(":") ? `[${opts.host}]` : opts.host}:${port}/mcp; data dir ${cfg.dataDir}`);
  const shutdown = () => server.close(() => process.exit(0));
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  return server;
}
