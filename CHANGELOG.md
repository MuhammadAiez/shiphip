# Changelog

## 1.1.0 (2026-12-22)

### Added
- `ia_read_text`: read a slice of an item's text (OCR, subtitles, CSV, README) by byte range, with `next_offset` paging.
- Streamable HTTP transport: `shiphip serve --http` (stateless, loopback by default, bearer token, Host and Origin checks, `/healthz`).
- One `shiphip` command: `serve`, `serve --http`, `daily`, `smoke`, `audit-verify`, `where`, `--version`, `--help`.
- Output schemas and structured content on every tool.
- Prompts: `whats_new_for_agents`, `research_in_archive`, `page_history`.
- Resource templates: `ia://digest/{date}`, `ia://item/{identifier}`.
- Circuit breaker, shared in-flight requests, LRU cache.
- Dockerfile, GitHub Actions CI (Ubuntu and Windows), weekly live smoke test, npm release workflow with provenance, Dependabot.
- `server.json` for the official MCP Registry.

### Changed
- Package renamed from `ia-agent-mcp` to `shiphip`; MCP server name is now `shiphip`.
- Default data folder is now per user (`%LOCALAPPDATA%\shiphip`, `~/Library/Application Support/shiphip`, `~/.local/share/shiphip`) instead of `./data`. Set `IA_DATA_DIR` to keep the old location.
- User-Agent is now `shiphip/<version> (...; +<contact>)` and defaults the contact to the repository URL.
- `ia_recent_items` samples 400 items by default (was 500) and fetches slices together.
- 500 responses are retried like 502, 503 and 504.
- A daily lock left by a crashed run is cleared at once.

## 1.0.0 (2026-12-20)

- First version: 9 read-only tools, daily digest job, sanitizer, scoring, audit log, 21 offline tests.
