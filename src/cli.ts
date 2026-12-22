#!/usr/bin/env node
/**
 * shiphip command line.
 *
 *   shiphip                      MCP server over stdio (what MCP clients launch)
 *   shiphip serve --http         MCP server over Streamable HTTP on 127.0.0.1:8787/mcp
 *   shiphip daily [...]          build today's digest (see --help)
 *   shiphip smoke                live end-to-end check against archive.org
 *   shiphip audit-verify         check the hash chain of the audit log
 *   shiphip where                print the data folder
 */
import { loadConfig, TOOL_NAME, VERSION } from "./config.js";

const HELP = `${TOOL_NAME} ${VERSION}: secure, read-only Internet Archive MCP server for AI agents

Usage:
  ${TOOL_NAME} [serve]                     Run the MCP server over stdio (default)
  ${TOOL_NAME} serve --http [options]      Run over Streamable HTTP at /mcp
      --port <n>                         Port (default 8787, or IA_HTTP_PORT)
      --host <addr>                      Bind address (default 127.0.0.1, or IA_HTTP_HOST)
      --token <secret>                   Require "Authorization: Bearer <secret>"
                                         (or IA_HTTP_TOKEN; required off loopback)
      --allow-origin <origin>            Allow a browser Origin (repeatable)
  ${TOOL_NAME} daily [options]             Build the daily digest of new items
      --date YYYY-MM-DD                  Rebuild one whole UTC day
      --hours <n>                        Look-back on the first run (default 24, max 72)
      --min-score <n>                    Keep items scoring at least n (default 30)
      --loop [--now]                     Stay running; run daily at IA_DAILY_HOUR_UTC
  ${TOOL_NAME} smoke                       Live check of every tool against archive.org
  ${TOOL_NAME} audit-verify                Verify the tamper-evident audit log
  ${TOOL_NAME} where                       Print the data folder in use
  ${TOOL_NAME} --version | --help

Settings come from environment variables (IA_DATA_DIR, IA_CONTACT, IA_RATE_PER_SEC, ...).
Docs: https://github.com/MuhammadAiez/shiphip
`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function flags(args: string[], name: string): string[] {
  const out: string[] = [];
  args.forEach((a, i) => {
    if (a === name && args[i + 1]) out.push(args[i + 1]!);
  });
  return out;
}

async function main(argv: string[]): Promise<void> {
  let cmd = argv[0] ?? "serve";
  let rest = argv.slice(1);
  // "shiphip --http --port 9000" is the same as "shiphip serve --http --port 9000".
  if (cmd === "--http") {
    cmd = "serve";
    rest = argv;
  }

  if (cmd === "--version" || cmd === "-v" || cmd === "version") {
    console.log(VERSION);
    return;
  }
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(HELP);
    return;
  }

  switch (cmd) {
    case "serve": {
      const args = rest;
      const cfg = loadConfig();
      if (args.includes("--http")) {
        const { serveHttp } = await import("./serve-http.js");
        const port = Number(flag(args, "--port") ?? process.env.IA_HTTP_PORT ?? 8787);
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port must be 0-65535");
        await serveHttp(cfg, {
          host: flag(args, "--host") ?? process.env.IA_HTTP_HOST ?? "127.0.0.1",
          port,
          token: flag(args, "--token") ?? process.env.IA_HTTP_TOKEN ?? undefined,
          allowedOrigins: [...flags(args, "--allow-origin"), ...(process.env.IA_HTTP_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean)],
        });
      } else {
        const { serveStdio } = await import("./server.js");
        await serveStdio(cfg);
      }
      return;
    }
    case "daily": {
      const { dailyMain } = await import("./daily.js");
      await dailyMain(rest);
      return;
    }
    case "smoke": {
      const { smokeMain } = await import("./smoke.js");
      await smokeMain();
      return;
    }
    case "audit-verify": {
      const { Store } = await import("./store.js");
      const result = new Store(loadConfig().dataDir).verifyAudit();
      console.log(JSON.stringify(result));
      if (!result.ok) process.exitCode = 1;
      return;
    }
    case "where": {
      console.log(loadConfig().dataDir);
      return;
    }
    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.error(HELP);
      process.exitCode = 2;
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`[${TOOL_NAME}] ${(err as Error).message}`);
  process.exit(1);
});
