# Changelog

## 1.3.0 (2026-12-23)

### Added
- Free libraries: `library_search` searches Project Gutenberg, Open Library, Wikisource and the Library of Congress at once, checks HathiTrust rights, groups results by book and labels each with its license.
- `library_read_text` (Wikisource texts with chapter lists, Library of Congress digitized books by byte range), `library_check_rights` (HathiTrust rights by OCLC, ISBN, LCCN or HathiTrust ID) and `library_sources` (each library's terms, rate limit, license and credit line).
- Each library's published rules are enforced in code: own host allowlist, own rate limit (Library of Congress at 15 requests a minute, under its limit of 20), Project Gutenberg used only through its weekly catalog file.
- Live smoke test covers the library tools.

### Changed
- HTTP errors name the host that failed.

## 1.2.0 (2026-12-22)

### Added
- `ia_wayback_diff`: what changed on a page between two Wayback snapshots, as added and removed lines with a similarity score. Defaults to the two newest captures whose content differs. Reads only archived copies, only text.
- `ia_scholar_search`: search the research papers the Internet Archive holds (PubMed Central, arXiv, DOI-mirrored journals and more). Full-text mode returns passages from inside the papers; metadata mode ranks by relevance; `doi` finds one paper's archived copy; `scope=all_texts` searches every digitized text, books included.
- `ia_tv_search`: search TV News Archive closed captions with channel, date and sort filters; each clip links to the exact moment on archive.org.
- Live smoke test covers the three new tools.

### Changed
- Clearer error when the Wayback Machine rate-limits a network (429).
- Prompts mention the new tools.
- License holder is MuhammadAiez.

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
