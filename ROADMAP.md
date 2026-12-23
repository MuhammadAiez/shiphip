# Roadmap

This file is the MVP gap plan written on 2026-12-22 after auditing v1.0.0 against the MCP
specification, the official TypeScript SDK (1.32), well-regarded public MCP servers and
archive.org's APIs. **Done** items shipped in v1.1.0.

## 1. Compatibility

| Gap in v1.0.0 | Why it matters | Status |
|---|---|---|
| stdio only | Remote and web clients (and hosted directories) need HTTP | **Done:** stateless Streamable HTTP at `POST /mcp`, loopback by default, token off loopback |
| Data folder defaulted to `./data` | Claude Desktop starts servers in an arbitrary folder (on Windows often `System32`), so digests went missing or failed to write | **Done:** per-user folder on Windows, macOS and Linux; `shiphip where` |
| Two entry scripts, package name `ia-agent-mcp`, no `files` list | `npx shiphip` is the one-line install every directory expects | **Done:** one `shiphip` command with `serve`, `daily`, `smoke`, `audit-verify`, `where`; clean 37 kB npm tarball |
| Main-module check compared paths exactly | Windows drive-letter casing could stop the server from starting | **Done:** case-insensitive on Windows, CLI entry needs no check |
| No output schemas | Clients that read `structuredContent` (2025-06-18 spec onward) had to parse text | **Done:** every tool declares an output schema and returns structured content |
| Only tools | Prompts appear as slash commands; resource templates let clients attach items | **Done:** 3 prompts, `ia://digest/{date}` and `ia://item/{identifier}` |
| Untested on Windows | Zing and many users run Windows | **Done:** CI runs Ubuntu (Node 22, 24) and Windows (Node 22), plus a tarball install test |
| MCP 2026-07-28 stateless protocol | New clients will speak it; the SDK doesn't yet | Next: adopt when the TypeScript SDK ships it. The HTTP transport is already stateless, so the change should be small |

## 2. Efficiency

| Gap | Status |
|---|---|
| Concurrent identical requests each hit archive.org | **Done:** in-flight requests are shared |
| Cache evicted oldest-inserted, not least-used | **Done:** true LRU with TTL |
| `ia_recent_items` and deep checks ran one request at a time | **Done:** run together; the rate limiter still keeps 1 request/s |
| An outage turned every call into 4 slow retries | **Done:** circuit breaker (5 failures, 30 s pause), visible in `ia_server_status` and `/healthz` |
| Network errors surfaced as "fetch failed" | **Done:** clear message |
| Stale daily lock blocked runs for 6 hours after a crash | **Done:** a lock left by a dead process is cleared |
| Persistent HTTP cache across restarts | Later: only worth it once usage shows repeated cold starts |

## 3. Effectiveness for agents

| Gap | Status |
|---|---|
| Agents could find items but not read them | **Done:** `ia_read_text` reads OCR text, subtitles, CSV and similar by byte range, with paging |
| Tool descriptions didn't say when to use which tool | **Done:** descriptions and server instructions name the first call for each job |
| Full-text search inside books | **Done (1.2.0):** `ia_scholar_search` with `scope=all_texts` |
| Research papers and TV news | **Done (1.2.0):** `ia_scholar_search` (passages from inside papers, DOI lookup) and `ia_tv_search` (caption matches with links to the moment) |
| What changed on a page | **Done (1.2.0):** `ia_wayback_diff` |
| Collection browsing (top items of a collection) | Next: `ia_collection` tool on the scrape API with `collection:` and sort by downloads |
| Digest diffing (what's new since my last look) | Later: per-client cursor passed as a tool argument (the spec's stateless pattern) |

## 4. Security

| Gap | Status |
|---|---|
| New HTTP surface | **Done:** Host and Origin checks (DNS rebinding), bearer token required off loopback, 1 MB body cap, constant-time token check, no sessions |
| Download redirects | **Done:** only archive.org storage nodes, only for file downloads, only files listed in the item's metadata |
| Supply chain | **Done:** Dependabot, `npm audit` in CI, npm publish with provenance from CI |
| Disclosure process | **Done:** SECURITY.md with private reporting |
| Audit log grows forever | Next: size-based rotation that keeps the hash chain (new file anchored to the last hash) |
| Container | **Done:** non-root Alpine image, health check, data volume |

## 5. Public attention

| Gap | Status |
|---|---|
| README written for the builder, not a newcomer | **Done:** one-line install, configs for Claude Code, Claude Desktop, Cursor, Windsurf, VS Code, Codex and HTTP, comparison table, badges |
| No CI badge, no live proof | **Done:** CI and a weekly live smoke test against archive.org, both with badges |
| Not on npm or any registry | Ready: `server.json` for the official MCP Registry and `mcpName` in package.json. Publishing waits for the owner's go-ahead (see docs/LAUNCH.md) |
| No contributor path | **Done:** CONTRIBUTING.md, issue and PR templates, CHANGELOG.md |
| No demo | Next: record a 30-second terminal or Claude Desktop clip from a real run and put it at the top of the README |
| Discoverability | Ready: draft listing texts in docs/LAUNCH.md (MCP Registry, awesome-mcp-servers, Glama, Smithery, PulseMCP, Show HN, Reddit) |

## 6. Free libraries (1.3.0 and next)

Plan agreed on 2026-12-23: one server that searches many free libraries, follows each one's terms in code, and labels every result with its license.

| Step | Status |
|---|---|
| Project Gutenberg, Open Library, Wikisource, HathiTrust rights, Library of Congress | **Done (1.3.0)** |
| Read Gutenberg books without touching gutenberg.org: through their Internet Archive copies (identifiers ending in `gut`) | Next |
| DPLA and Europeana (free API keys, so they're opt-in through `IA_DPLA_KEY` and `IA_EUROPEANA_KEY`) | Next |
| Standard Ebooks (OPDS feed), LibriVox (audiobooks API), OpenStax, Open Textbook Library, DOAB, National Academies Press | Next, after reading each site's terms |
| Google Books (free key, preview links only) | Later |
| Libby/OverDrive, Hoopla | Not planned: they need a personal library card and are for personal use |
| ManyBooks, InfoBooks, Smashwords | Not planned: no public data feed |
