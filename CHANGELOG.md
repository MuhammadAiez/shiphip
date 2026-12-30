# Changelog

## Unreleased

- **Fixed the install command for Windows PowerShell.** It drops a bare `--`, so `claude mcp add` failed with `unknown option '-y'`. The instructions now quote it, and add shiphip for every folder instead of only the current one. Tested in Windows PowerShell 5.1, PowerShell 7, Command Prompt and Git Bash.

## 1.8.2 (2026-12-29)

- **Fixed: `check_sources` blaming a quote for words it never claimed.** A misquote that starts in the middle of a sentence could also be told that the words before it "were left out". Only the words that really differ are listed now.
- `examples/demo-draft.md`: a short draft with a misquote, a retracted paper, an invented DOI and a real source to try it on.

## 1.8.1 (2026-12-26)

- **Fixed: `ia_scholar_search` failing when archive.org's full-text search is down.** That service has spells when it turns new queries away. shiphip now tries up to 3 more times, then searches titles and metadata instead and says so in a `notice`. `quote_check` and `check_sources` retry too, and say the search is busy instead of blaming the query.
- The MCP Registry listing now says what shiphip is for: checking sources.

- **Claude plugin** in `plugin-full/`: a `check-sources` skill and the server, pinned to a published version with every dependency locked by hash. Install it with `/plugin install shiphip --marketplace MuhammadAiez/shiphip`.
- **Skill-only plugin** in `plugin/` for Claude's directory, which takes local servers only from Verified organizations. The skill checks sources with Claude's own web tools, and uses the server when it is connected.
- [Privacy policy](docs/PRIVACY.md): what is looked up where, and what stays on your computer.

## 1.8.0 (2026-12-26)

- **`check_sources`: are the sources in a draft real?** Paste a draft, or pass references one by one, and each quote, link, paper and book comes back as `verified`, `needs_fixing` (with what to change), `not_found` or `unsure`. 24 tools.
  - Quotes are looked for on the cited page, then in its archived copy, or in a free scan of the named book. A quote that is nearly right shows which words differ.
  - Papers and preprints are checked with Crossref and DataCite, two new sources that need no key: title, authors, year, and whether the paper was retracted. Books are checked with Open Library, and an ISBN's check digit is tested.
  - Anything that couldn't be checked is `unsure`, never wrong.
- **Fixed: working links called dead** when the computer itself can't look up host names (offline, or behind some proxies). `rescue_links` now says `unsure`.

## 1.7.1 (2026-12-26)

- **Fixed: archived pages reported as not archived.** When the Wayback Machine is busy, its availability API answers "no snapshot" even for pages with thousands. `ia_wayback_check` and `rescue_links` now confirm that answer with the capture index, and say they couldn't confirm it if the index is unreachable too.
- Releases publish through npm trusted publishing, so the repository holds no npm token.

## 1.7.0 (2026-12-26)

- **Reading lists.** `reading_list_save` saves a book (from `library_search` or `find_book`), an archive.org item or an archived web page to a named list with your note, removes items, or deletes a list. `reading_list` shows your lists, one list's items, or exports a list as APA, MLA, BibTeX or Markdown. 23 tools.
- Lists are JSON files in a `lists` folder inside shiphip's data folder. Names become safe file names, only links shiphip returns can be saved, sizes are capped, and files are written atomically. See docs/SECURITY-DESIGN.md.
- `reading_list_save` is the only tool not marked read-only. It is marked destructive and local, so clients that ask before such tools will ask.
- `SHIPHIP_READING_LISTS`: `on` (default), `read` (open lists only) or `off`. An HTTP server open beyond this machine defaults to `read`.

## 1.6.0 (2026-12-24)

### Added
Five tools that each do a whole job in one call, listed first so agents find them:
- `quote_check`: paste a quote and see the earliest book, paper or periodical it appears in, with the passage, the scan page and a citation. Searches the full text of every digitized text on archive.org (oldest first), Wikisource, and Google Books with a key. Catalog years before 1500 are flagged as doubtful and skipped, and the result says plainly that it is the earliest match found, not proof of who said it first.
- `research_pack`: free books, research papers, TV news clips and archived web pages on a topic, each with an APA citation.
- `site_history`: how a website changed year by year: the first Wayback capture of every year, which years changed, and the title and headline for a few years across its life. Only archived copies are read.
- `rescue_links`: paste a README or article, or give a page address, and get each link's state (ok, dead, unsure) and an archived copy for the broken ones.
- `find_book`: every free copy of a book across the libraries by title or ISBN, with its license and how to read it, and the best one to read.

### Changed
- In a combined library search (`library_search`, `research_pack`, `find_book`), a library that takes more than 35 seconds is left out and named in `per_source`, so the answer arrives inside a client's usual 60-second limit.
- `ia_validate_item` is now part of `ia_get_item` (its `assessment`; set `max_files` to 0 for just the check), and `ia_list_digests` is part of `ia_daily_digest` (`available_dates`, `last_run`). 21 tools.

### Security
- `rescue_links` is the first tool that contacts sites outside shiphip's libraries, so it has its own fenced link checker: http and https on ports 80 and 443 only, private and internal addresses refused before and after DNS, the connection pinned to the checked address, every redirect re-checked, `HEAD` requests only, 8-second timeouts and small limits. [docs/SECURITY-DESIGN.md](docs/SECURITY-DESIGN.md) describes it and its limits.

## 1.5.0 (2026-12-24)

### Added
- `cite`: APA 7, MLA 9 and BibTeX citations for an archive.org item (by identifier) or for any edition `library_search` returns, with its license and the credit line the library asks for. Formatting is local; a record from a search makes no request.
- [docs/SECURITY-DESIGN.md](docs/SECURITY-DESIGN.md): how shiphip stays read-only, follows each library's rules and handles untrusted text, with the code behind each claim and a list of what it doesn't protect against.
- Live smoke test covers `cite`.

### Changed
- The provenance note now says fields come from archive.org uploaders and library catalogers.
- Full-text paper search tries once and stops at 55 seconds, so a slow first query gets a clear answer before a client's usual 60-second limit instead of a timeout.

## 1.4.0 (2026-12-23)

### Added
- Eight more libraries in `library_search`: Standard Ebooks, LibriVox (audiobooks), OpenStax and the Open Textbook Library (textbooks), the Directory of Open Access Books, and, with free keys, Google Books, the Digital Public Library of America and Europeana. 13 libraries in all.
- Optional keys read from the environment only: `SHIPHIP_GOOGLE_BOOKS_KEY`, `SHIPHIP_DPLA_KEY`, `SHIPHIP_EUROPEANA_KEY`, and `SHIPHIP_STANDARD_EBOOKS_EMAIL` for Standard Ebooks' full catalog. Without a key a library is skipped, and `per_source` says how to get one.
- `library_sources` says whether each key is set (never the key) and lists the libraries left out on purpose, with the reason.
- Results say what they are (`format`: ebook, audiobook, textbook or item), where to read them online, and who holds them.
- Licenses from Creative Commons and RightsStatements.org URLs and from license names.

### Changed
- Volumes of one work ("Part 1", "Vol. II") are grouped as one book.
- Search credit lists only the libraries that returned something.

### Security
- Google Books and Europeana keys are sent in headers, never in URLs. Europeana's own links (which carry the key) are never passed on. Any extra header is dropped if a redirect leaves the library's host.
- The National Academies Press is left out because its robots.txt asks AI agents not to use the site. Standard Ebooks' members-only feed is used only with a member's own email.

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
