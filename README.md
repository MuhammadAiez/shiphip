# shiphip

**The Internet Archive and a dozen free libraries, made safe and useful for AI agents.**

shiphip is an [MCP](https://modelcontextprotocol.io) server that only reads from the web. It gives AI agents the Internet Archive, the Wayback Machine and a dozen free libraries, with every source's rules built in and every result labeled with its license.

**Six tools that do a whole job in one call:**

| Tool | Ask it | What comes back (real output from the live check, Dec 24, 2026) |
|---|---|---|
| `check_sources` | *"Are the sources in this draft real?"* | Every quote, link, paper and book in the draft marked verified, needs fixing, not found or unsure, with the passage and an archived copy as proof. It catches misquotes, dead links, DOIs that belong to another paper, retracted papers and references that don't exist |
| `quote_check` | *"Where does 'a truth universally acknowledged' first appear?"* | The earliest printing in archive.org's full text, oldest first: Thomas Collier's *The body of divinity*, 1674, scan page and passage, 139 years before *Pride and Prejudice*. Plus Wikisource and Google Books matches, each with a citation |
| `research_pack` | *"Give me sources on malaria."* | Free books, research papers, TV news clips with what was said, and archived copies of the web pages you name, each with an APA citation |
| `site_history` | *"How has example.com changed?"* | 24 years of captures (2002 to 2026) and the 7 years it changed. Where the Wayback Machine lets it read the pages (it refuses GitHub's servers), the title and headline across the years too |
| `rescue_links` | *"Which links in this README are broken?"* | Each link as ok, dead or unsure, with an archived Wayback copy for the broken ones. Private and internal addresses are refused |
| `find_book` | *"Find me a free Frankenstein."* | 25 copies across Wikisource, Open Library, Project Gutenberg, LibriVox and the Library of Congress, 21 of them free, and the best one: Wikisource, which the agent can read right away |

Underneath, shiphip scans the roughly 50,000 items that go public on archive.org every day, throws out spam, test uploads and prompt-injection bait, and ranks the rest for agents. Agents can also search the whole archive, read the text of books and newspapers, search inside research papers and TV news captions, compare two versions of a web page, and cite anything they find.

**One search across free libraries.** `library_search` searches Project Gutenberg, Open Library, Wikisource, the Library of Congress, Standard Ebooks, LibriVox audiobooks, OpenStax and Open Textbook Library textbooks, and the Directory of Open Access Books at once, checks HathiTrust for rights, groups the results by book, and labels every one with its license. Add free keys and it searches Google Books, the Digital Public Library of America and Europeana too.

**Reading lists.** An agent can save what it finds to a named list, such as "Climate essay sources", and reopen it next week or export it as APA, MLA or BibTeX. Lists are small files in shiphip's own folder on your computer.

No API key needed. No account. Nothing is ever written to archive.org or any library.

[![CI](https://github.com/MuhammadAiez/shiphip/actions/workflows/ci.yml/badge.svg)](https://github.com/MuhammadAiez/shiphip/actions/workflows/ci.yml)
[![Live smoke test](https://github.com/MuhammadAiez/shiphip/actions/workflows/live-smoke.yml/badge.svg)](https://github.com/MuhammadAiez/shiphip/actions/workflows/live-smoke.yml)
[![npm](https://img.shields.io/npm/v/shiphip)](https://www.npmjs.com/package/shiphip)
![Node 22+](https://img.shields.io/badge/node-%E2%89%A522.9-339933)
![MCP](https://img.shields.io/badge/MCP-stdio%20%7C%20Streamable%20HTTP-6f42c1)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

```bash
claude mcp add --scope user shiphip "--" npx -y shiphip
```

Then ask:
- *"Check the sources in this draft before I send it."*
- *"Where does the quote 'the medium is the message' first appear in print?"*
- *"Make me a research pack on the 1918 flu, with citations."*
- *"Check the links in this README and find archived copies of the dead ones."*
- *"What useful new datasets landed on the Internet Archive today?"*
- *"Find papers on climate change and malaria and quote the key passages."*
- *"What did TV news say about this week's winter storms? Link the clips."*
- *"What changed on example.com between its last two Wayback snapshots?"*
- *"Find a free copy of Frankenstein and read me the first chapter."*
- *"Cite that edition in APA and BibTeX, with its license."*
- *"Save that to my 'Climate essay' list."* Then next week: *"Open my Climate essay list and give me the bibliography in APA."*

## Why shiphip

| | shiphip | Calling the raw archive.org APIs |
|---|---|---|
| What's new today, already vetted | Daily digest: spam, test uploads and injection attempts removed, ranked for agents | Page through 50,000 raw items |
| Read the actual content | `ia_read_text` reads OCR text, subtitles and CSVs by byte range | Download whole files |
| Research and news | Passages from inside papers, TV caption matches with a link to the exact moment | Separate APIs with undocumented JSON |
| Page history | `ia_wayback_diff` shows the lines added and removed between two snapshots | Download and compare two pages yourself |
| Untrusted text | Cleaned, length-capped, injection-flagged, wrapped in a provenance envelope | Goes straight into the model |
| Being a good citizen | 1 request/s, Retry-After, backoff, cache, shared in-flight requests, circuit breaker, descriptive User-Agent | Easy to get rate-limited or blocked |
| Your network | Host allowlists; private and internal URLs refused; the Wayback tools never fetch the live site, and the link checker refuses private addresses even after DNS | Up to you |
| Free books from many libraries | One search over up to 12 libraries, merged by book, with a license on every result and each library's terms enforced | A different API, key and rulebook per library |
| Accountability | Hash-chained audit log of every tool call (arguments stored only as a hash) | None |

## Tools

| Tool | What it does | Network |
|---|---|---|
| `check_sources` | Checks a draft's quotes against the page or book they cite, its links, and its papers and books (title, author, year, retractions). Up to 20 a call. What it can't check is `unsure`, never wrong | the cited pages (fenced, see Security), archive.org, crossref.org, datacite.org, openlibrary.org, wikisource.org, doi.org |
| `quote_check` | Earliest printing of a quote in archive.org's full text (oldest first), Wikisource and Google Books (key), with passages, scan pages and citations. Says plainly it is the earliest match found, not proof of origin | archive.org, wikisource.org |
| `research_pack` | Books, papers, TV clips and archived web pages on a topic, all cited | the libraries, archive.org |
| `site_history` | A website year by year: first capture of each year, which years changed, titles and headlines for a few years | web.archive.org |
| `rescue_links` | Link state and archived copies for broken links, from pasted text or one page | the linked sites (fenced, see Security), archive.org |
| `find_book` | Every copy of a book by title or ISBN, with license and how to read it, and the best one | the libraries |
| `ia_daily_digest` | Today's vetted new items, plus the saved dates and the last run. Filters: score, media type, tag, deep-checked only | none (local file) |
| `ia_recent_items` | Live new items from the last 1 to 72 hours, sampled across the window, scored and filtered | archive.org |
| `ia_search` | Search with archive.org query syntax plus media type, collection and date filters | archive.org |
| `ia_get_item` | Cleaned metadata and file list with direct download links, and a check that it's real, public and not spam (score, reasons, warnings) | archive.org |
| `ia_read_text` | Read a slice of an item's text (OCR, subtitles, CSV, README), paging with `next_offset` | archive.org |
| `ia_scholar_search` | Search the research papers archive.org holds (PubMed Central, arXiv, DOI-mirrored journals): passages from inside papers, metadata search, or one paper by DOI. `scope=all_texts` searches every digitized book too | archive.org |
| `ia_tv_search` | Search TV news closed captions (2009 to today): matching caption text, channel, date and a link to the exact moment. Filter by channel and dates | archive.org |
| `ia_wayback_check` | Closest Wayback snapshot of a URL | archive.org |
| `ia_wayback_snapshots` | Captures of a URL from the CDX index, duplicates collapsed | web.archive.org |
| `ia_wayback_diff` | What changed on a page: lines added and removed between two snapshots (default: the two newest different ones), with a similarity score | web.archive.org |
| `library_search` | One search across up to 12 free libraries (ebooks, audiobooks, textbooks, open access books, library collections), with HathiTrust rights checks. Grouped by book, a license on every result, `free_to_read_only` filter | the libraries |
| `library_read_text` | Read a Wikisource text (with its chapter list) or a Library of Congress digitized book, paging with `next_offset` | wikisource.org, loc.gov |
| `library_check_rights` | Is this book free to read? HathiTrust rights for every digitized volume, by OCLC, ISBN, LCCN or HathiTrust ID | hathitrust.org |
| `reading_list_save` | Save a book, archive.org item or archived web page to a named list, with your note; remove items or delete a list. The only tool that writes, and only to shiphip's own folder | none (archive.org for an item's details) |
| `reading_list` | Show your saved lists, one list's items, or export a list as APA, MLA, BibTeX or Markdown | none (local files) |
| `cite` | APA, MLA and BibTeX for an archive.org item or any `library_search` edition, with its license and the library's credit line | archive.org (items only) |
| `library_sources` | Each library's holdings, what shiphip uses, its rate limit, default license, how to credit it and whether its key is set; plus the libraries left out and why | none |
| `ia_server_status` | Requests, cache, retries, circuit breaker, limits, audit-log integrity | none |

Every tool declares an output schema and returns structured content as well as text. Every tool is marked read-only except `reading_list_save`, which is marked as one that changes things, so clients that ask before such tools will ask you first.

**Prompts** (slash commands in Claude and other clients): `whats_new_for_agents`, `research_in_archive`, `page_history`.

**Resources:** `ia://digest/latest`, `ia://digest/{date}`, `ia://item/{identifier}`.

## Install

Needs [Node.js](https://nodejs.org) 22.9 or newer. Every client below runs the same command: `npx -y shiphip`.

<details open>
<summary><b>Claude Code</b></summary>

```bash
claude mcp add --scope user shiphip "--" npx -y shiphip
```

Keep the quotes around the dashes: PowerShell drops them otherwise and you get `unknown option '-y'`. `--scope user` makes shiphip available in every folder. Check it with `claude mcp list`. The first start downloads shiphip and can time out on a slow connection; if it says "Failed to connect", run the check again.

Or install the [plugin](plugin-full), which adds a `/shiphip:check-sources` command (use one or the other, not both):

```
/plugin install shiphip --marketplace MuhammadAiez/shiphip
```
</details>

<details>
<summary><b>Claude Desktop</b></summary>

Settings → Developer → Edit Config, then add:

```json
{
  "mcpServers": {
    "shiphip": { "command": "npx", "args": ["-y", "shiphip"] }
  }
}
```

On Windows, if Claude Desktop can't find `npx`, use `"command": "cmd", "args": ["/c", "npx", "-y", "shiphip"]`.
</details>

<details>
<summary><b>Cursor</b> (<code>~/.cursor/mcp.json</code>) and <b>Windsurf</b> (<code>mcp_config.json</code>)</summary>

```json
{
  "mcpServers": {
    "shiphip": { "command": "npx", "args": ["-y", "shiphip"] }
  }
}
```
</details>

<details>
<summary><b>VS Code</b> (<code>.vscode/mcp.json</code>)</summary>

```json
{
  "servers": {
    "shiphip": { "type": "stdio", "command": "npx", "args": ["-y", "shiphip"] }
  }
}
```
</details>

<details>
<summary><b>OpenAI Codex CLI</b> (<code>~/.codex/config.toml</code>)</summary>

```toml
[mcp_servers.shiphip]
command = "npx"
args = ["-y", "shiphip"]
```
</details>

<details>
<summary><b>Any client over HTTP</b></summary>

```bash
npx -y shiphip serve --http            # http://127.0.0.1:8787/mcp
```

The HTTP transport is stateless Streamable HTTP. It listens on 127.0.0.1 by default and checks `Host` and `Origin` against DNS rebinding. To expose it, set a token: `IA_HTTP_TOKEN=<long random secret> npx -y shiphip serve --http --host 0.0.0.0`; clients then send `Authorization: Bearer <secret>`. An exposed server lets callers open saved reading lists but not change them; set `SHIPHIP_READING_LISTS=on` if you want them to.

With Docker: `docker build -t shiphip . && docker run -e IA_HTTP_TOKEN=<secret> -p 8787:8787 -v shiphip-data:/data shiphip`
</details>

<details>
<summary><b>From source</b></summary>

```bash
git clone https://github.com/MuhammadAiez/shiphip.git
cd shiphip
npm ci
npm test                 # offline test suite, no network needed
npm run smoke            # live check of every tool against archive.org (1 to 2 minutes)
node dist/cli.js         # the server, over stdio
```

Point your client at `node /absolute/path/to/shiphip/dist/cli.js`.
</details>

Try the tools by hand with the MCP Inspector: `npm run inspect`. A minimal programmatic client is in [`examples/client.mjs`](examples/client.mjs).

## The daily digest

`ia_daily_digest` reads what the daily job saved. Run the job once to fill it, then schedule it:

```bash
npx -y shiphip daily                     # everything since the last run (first run: last 24 hours)
npx -y shiphip daily --date 2026-12-19   # rebuild one whole UTC day
npx -y shiphip daily --loop --now        # stay running: run now, then every day at IA_DAILY_HOUR_UTC
```

A full day takes about 3 to 4 minutes: around 50 search requests plus up to 150 metadata checks, at 1 request per second. The job remembers where it stopped, never looks back more than 72 hours, merges several runs on the same day, and uses a lock file so two runs can't overlap.

Scheduling examples are in [`deploy/`](deploy): Windows Task Scheduler, cron, and a hardened systemd unit.

Digests are saved as JSON (what the tools read) and Markdown (the top 100, for people) in the data folder:

| OS | Default data folder |
|---|---|
| Windows | `%LOCALAPPDATA%\shiphip` |
| macOS | `~/Library/Application Support/shiphip` |
| Linux | `$XDG_DATA_HOME/shiphip` or `~/.local/share/shiphip` |

`npx shiphip where` prints the folder in use. Set `IA_DATA_DIR` to change it, and use the same value for the server and the daily job.

### How "useful to agents" is scored (0 to 100)

Points for machine-readable text (DjVuTXT, text PDF, EPUB, HTML, hOCR), dataset formats (CSV, JSON, Parquet, SQLite), open licenses (Creative Commons, public domain, OSI), a real title, description, creator, subjects and language, code or software, and web archives (WARC).

Marked invalid and never kept: spam words, adult spam, link-farm descriptions, `test_collection` uploads (archive.org deletes them after about 30 days), dark or deleted items, and items with no downloadable files.

Every item gets tags such as `dataset`, `machine-readable-text`, `open-license`, `code`, `web-archive`, `government`, `academic`, `news` and `historical`, so an agent can ask for exactly what it needs.

## The free libraries and their terms

shiphip follows each library's published rules in code, and `library_sources` returns them to the agent so it can tell a user how a result may be used.

| Library | What shiphip uses | Speed it keeps | Default license |
|---|---|---|---|
| [Project Gutenberg](https://www.gutenberg.org/policy/robot_access) | Only the weekly public-domain catalog file, downloaded at most once a week and searched locally. Its website is for people, so shiphip never crawls it or fetches books from it | 1 request per 2 s | Public domain in the USA |
| [Open Library](https://openlibrary.org/developers/api) | The search API with an identifying User-Agent; no bulk downloads. Free scans are read through `ia_read_text` | 1 request/s | Per edition: free scan, borrow, or catalog only |
| [Wikisource](https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use) | The MediaWiki API of each language's Wikisource, with a descriptive User-Agent and `maxlag=5` | 1 request/s | Public-domain texts; pages CC BY-SA 4.0, credit Wikisource |
| [HathiTrust](https://www.hathitrust.org/bib_api) | The Bibliographic API, for a few lookups by ID (it is not a search API) | 1 request/s | Per volume, from HathiTrust's rights code |
| [Library of Congress](https://www.loc.gov/apis/json-and-yaml/working-within-limits/) | The loc.gov JSON API and the public text files it links | 1 request per 4 s (limit is 20 a minute) | Per item; check its rights statement |
| [Standard Ebooks](https://standardebooks.org/feeds) | The New Releases feed, which is open to everyone (the 15 newest books). The full catalog feed is for Patrons Circle members, so shiphip uses it only with a member's email. Never downloads book files | 1 request per 2 s, feed cached | Public domain in the USA; their own work CC0 |
| [LibriVox](https://librivox.org/api/info) | The audiobook API (titles that start with the query, or an author's last name). Links to the audiobook; never downloads audio | 1 request per 2 s, as LibriVox asks | Public domain recordings |
| [OpenStax](https://openstax.org/license) | Its public list of about 130 textbooks, fetched once a day and searched locally | One request a day | Creative Commons, per book |
| [Open Textbook Library](https://open.umn.edu/opentextbooks/) | Its public JSON search. Faculty reviewers' names are left out | 1 request/s | Open license, per book |
| [DOAB](https://www.doabooks.org/en/doab/metadata-harvesting-and-content-dissemination) | Its documented REST search. DOAB refuses some networks, including cloud servers like GitHub's, so it may only work from home or office connections | 1 request/s | Open access; each book's license; metadata CC0 |
| [Google Books](https://developers.google.com/books/terms) (key) | The Books API, with your key sent in a header. Results carry "Powered by Google Books" and a link to each Google Books page, as Google asks; apps that display them should also show Google's logo | 1 request/s, within your key's quota | Per volume: public domain, preview, or none |
| [DPLA](https://pro.dp.la/developers/policies) (key) | The items API with your key. Links go to the item on dp.la | 1 request/s | Each item's rights statement; metadata CC0 |
| [Europeana](https://www.europeana.eu/rights) (key) | The Search API for text items, with your key sent in a header. Europeana's own links carry the key, so shiphip builds clean ones | 1 request/s | Each item's rights statement; metadata CC0 |

Left out on purpose: the National Academies Press (its robots.txt asks AI agents to stay off the site), ManyBooks, InfoBooks and Smashwords (no public data feed), and Libby/OverDrive and Hoopla (they need a personal library card). `library_sources` lists these too.

### Free keys for Google Books, DPLA and Europeana

These three libraries ask for a free key. shiphip works without them and says in `per_source` which ones were skipped. To add them:

| Library | Environment variable | How to get the key |
|---|---|---|
| Google Books | `SHIPHIP_GOOGLE_BOOKS_KEY` | In Google Cloud Console, create an API key (APIs & Services > Credentials) and enable the Books API for that project |
| DPLA | `SHIPHIP_DPLA_KEY` | `curl -X POST https://api.dp.la/v2/api_key/you@example.com`, and the key arrives by email |
| Europeana | `SHIPHIP_EUROPEANA_KEY` | Make a free Europeana account, then request a key at https://www.europeana.eu/account/api-keys |
| Standard Ebooks (optional) | `SHIPHIP_STANDARD_EBOOKS_EMAIL` | Your Patrons Circle email, to search the whole catalog instead of the newest releases |

Put them where your MCP client starts shiphip (the `env` block of its config), or in a `.env` file next to the project for the npm scripts (`.env` is in `.gitignore`; copy `.env.example`). For the repository's live check, add them as GitHub Actions secrets with the same names (Settings > Secrets and variables > Actions). Keys are read only from the environment. They are never logged, never returned by a tool, and Google's and Europeana's are sent in headers rather than in URLs. DPLA only accepts its key in the URL, so shiphip keeps that URL out of every error and log.

Each library gets its own HTTP client with its own host allowlist and rate limiter, so a slow library never slows the others, and a failing one shows up in `per_source` without breaking the search. Public domain in the USA may not be public domain in your country.

## Security design

| Risk | What shiphip does |
|---|---|
| Server used to reach other hosts (SSRF) | Requests go only to `https://archive.org` and `https://web.archive.org`. URLs are built from validated parts. Redirects that leave those hosts are refused, except archive.org's own download nodes (`ia*.us.archive.org`), and only for file downloads. Plain HTTP, credentials and custom ports are refused |
| Prompt injection in uploader text | All fields are cleaned (HTML, control, zero-width and bidi characters removed) and length-capped. Text that tries to instruct an AI is flagged, scored down, hidden from `ia_recent_items` by default and kept out of the digest. Every result carries a `_provenance` block marked `untrusted-public-data` |
| Reading arbitrary files | `ia_read_text` reads only text files listed in the item's own metadata, by byte range, capped at 50 KB per call. `library_read_text` reads only Wikisource pages and Library of Congress text files on `tile.loc.gov/storage-services/public/` |
| Checking links and cited pages | Only `rescue_links` and `check_sources` contact other sites, through one fence: http and https on ports 80 and 443, private and internal addresses refused before and after DNS, the connection pinned to the checked address, every redirect re-checked, `HEAD` for links, 8-second timeout, at most 40 links. `check_sources` also reads up to 20 cited pages (text only, 1 MB each) and stays off sites that ask programs to, reading their archived copies instead. Drafts are never sent anywhere, only the quotes, titles and links in them |
| Other hosts | Each library client may reach only its own hosts: `www.gutenberg.org` (catalog file only), `openlibrary.org`, `*.wikisource.org`, `catalog.hathitrust.org`, `www.loc.gov`, `tile.loc.gov`, `standardebooks.org`, `librivox.org`, `openstax.org`, `open.umn.edu`, `directory.doabooks.org`, `www.googleapis.com`, `api.dp.la` and `api.europeana.eu`. Links to other sites in library data are dropped, and an API key header is dropped if a redirect leaves the library's host |
| Personal data | Uploader emails and similar fields are dropped; any remaining value containing an email address is dropped |
| Leaking internal hostnames | Wayback lookups refuse localhost, private IP ranges, `.local`/`.internal`/`.lan` and single-label hosts. The looked-up URL is never fetched by this server: `ia_wayback_diff` reads only the archived copies on web.archive.org, and only text content types |
| Abusing archive.org | Token-bucket rate limit (default 1 request/s, max 5), concurrency cap, per-minute tool-call budget, backoff on 429/5xx honouring `Retry-After`, a circuit breaker, a 15-minute LRU cache, shared in-flight requests, and a descriptive User-Agent as archive.org's bot guidance asks |
| Writing files | Only `reading_list_save` writes, and only JSON files in the `lists` folder inside shiphip's data folder. List names become safe file names (letters, digits and dashes), only links shiphip itself returns can be saved, and sizes are capped (50 lists, 500 items, 1 MB a list). Turn it off with `SHIPHIP_READING_LISTS=read` or `off` |
| HTTP transport | Loopback by default; when exposed beyond this machine, saved lists can be read but not changed unless `SHIPHIP_READING_LISTS=on` is set; non-loopback binds refuse to start without a 16+ character bearer token; `Host` and `Origin` checks; 1 MB body cap; constant-time token comparison |
| Bad input | Every argument is checked with zod: identifier pattern, media type enum, date formats, query length and term limits, no leading wildcards |
| Huge or hostile responses | Timeout (20 s), response size cap (8 MB), JSON-only parsing for APIs, tool output budget (60,000 characters, trimmed safely) |
| Tampering and accountability | Hash-chained audit log of every tool call. Arguments are stored only as a SHA-256 hash. `npx shiphip audit-verify` or `ia_server_status` checks the chain |
| Secrets | None needed. Optional library keys are read only from the environment, never returned or logged; Google Books and Europeana keys go in headers. Data files are written owner-only (on Linux and macOS), atomically |
| Errors | Agents get short, safe messages, never stack traces |

The full write-up, with the code behind each claim and the limits, is in [docs/SECURITY-DESIGN.md](docs/SECURITY-DESIGN.md). What is sent where: [docs/PRIVACY.md](docs/PRIVACY.md). See [SECURITY.md](SECURITY.md) to report a problem.

## Settings

All optional, as environment variables (in the `env` block of your client config, or a `.env` file for the npm scripts).

| Variable | Default | Meaning |
|---|---|---|
| `IA_DATA_DIR` | per-user folder (above) | Digests, state, audit log, reading lists |
| `SHIPHIP_READING_LISTS` | `on` (`read` over HTTP beyond this machine) | `on`: save and open lists; `read`: open saved lists only; `off`: no list tools |
| `IA_CONTACT` | this repo's URL | Contact URL or inbox added to the User-Agent |
| `IA_AGENT_MODEL` | empty | Model name added to the User-Agent, as archive.org asks of AI agents |
| `IA_RATE_PER_SEC` | `1` | Requests per second (0.1 to 5) |
| `IA_MAX_CONCURRENCY` | `2` | Parallel requests (1 to 4) |
| `IA_MAX_CALLS_PER_MIN` | `60` | Tool calls per minute before the server pauses an agent |
| `IA_CACHE_TTL_SEC` | `900` | Response cache lifetime |
| `IA_TIMEOUT_MS` | `20000` | Per-request timeout |
| `IA_MAX_RESPONSE_BYTES` | `8388608` | Largest response accepted |
| `IA_MAX_TOOL_OUTPUT_CHARS` | `60000` | Largest tool result returned to the agent |
| `IA_BREAKER_THRESHOLD` | `5` | Failed requests in a row before pausing |
| `IA_BREAKER_COOLDOWN_SEC` | `30` | How long to pause |
| `IA_DAILY_HOUR_UTC` | `2` | Hour for `daily --loop` |
| `IA_DAILY_MEDIATYPES` | `texts,data,software,audio,movies,image,web` | What the daily job scans |
| `IA_DAILY_MAX_SCAN` | `60000` | Most items scanned per run |
| `IA_DAILY_DEEP_CHECK` | `150` | Top items verified with the metadata API |
| `IA_HTTP_HOST` / `IA_HTTP_PORT` | `127.0.0.1` / `8787` | HTTP transport address |
| `IA_HTTP_TOKEN` | empty | Bearer token for the HTTP transport (required off loopback) |
| `IA_HTTP_ALLOWED_ORIGINS` | empty | Comma-separated browser origins allowed to call the HTTP transport |
| `SHIPHIP_GOOGLE_BOOKS_KEY`, `SHIPHIP_DPLA_KEY`, `SHIPHIP_EUROPEANA_KEY` | empty | Free keys that add those libraries to `library_search` (see above) |
| `SHIPHIP_STANDARD_EBOOKS_EMAIL` | empty | A Standard Ebooks Patrons Circle email, to search their whole catalog |

## API notes (checked live on 2026-12-20)

- New items come from the Scrape API (`/services/search/v1/scrape`), cursor-paged, 1,000 per page.
- archive.org's search ignores relative dates such as `now-1day`, so shiphip always sends explicit UTC ranges like `publicdate:[2026-12-19T00:00:00Z TO 2026-12-20T00:00:00Z]`.
- The Scrape API refuses negated terms (`NOT x`, `-field:x`), so exclusions are applied after the search.
- archive.org's Changes API would be ideal but needs privileged keys, so it isn't used.
- Paper full-text and TV caption search use archive.org's search service (`/services/search/beta/page_production/`, backends `fts` and `tvs`, checked live on 2026-12-22). Channel filters go in the query (`creator:CNNW`); dates go in `filter_map`.
- scholar.archive.org offers web pages, not a data API, and turns away requests from cloud servers, so `ia_scholar_search` searches the same papers where archive.org itself stores them (collection `journals`).
- The Wayback Machine may answer snapshot reads from cloud servers with a 429 bot limit. `ia_wayback_diff` reports that clearly; it works normally from home and office networks.

## Project layout

```
src/cli.ts         the shiphip command: serve (stdio or --http), daily, smoke, audit-verify, where
src/server.ts      MCP server: 24 tools, 3 prompts, resources
src/library/       free libraries: terms and licenses (terms.ts), search, merge, rights, reading (index.ts), the second group of libraries (more.ts)
src/serve-http.ts  stateless Streamable HTTP transport with Host/Origin/token checks
src/daily.ts       daily job, scheduler, lock
src/ia.ts          archive.org API calls (scrape, metadata, downloads, full text, TV, Wayback, CDX)
src/diff.ts        page-to-text and Myers line diff for ia_wayback_diff
src/cite.ts        APA, MLA and BibTeX citations for the cite tool
src/power.ts       five headline tools: quote_check, research_pack, site_history, rescue_links, find_book
src/lists.ts       reading lists: safe names, capped sizes, atomic files, exports
src/sources.ts     check_sources: finds the claims in a draft and checks each one
src/textmatch.ts   finds a quote in a text and says how it differs
src/crossref.ts    Crossref and DataCite clients: papers, preprints, DOIs, retractions
src/linkcheck.ts   fenced link checker for rescue_links and check_sources (address checks, pinned DNS, redirects, limits)
src/http.ts        hardened HTTP client (allowlist, rate limit, backoff, cache, breaker)
src/quality.ts     validity checks, usefulness scoring, tags, metadata cleaning
src/sanitize.ts    untrusted-text cleaning, injection flags, PII rules
src/validate.ts    input schemas
src/store.ts       digests, state, hash-chained audit log
src/smoke.ts       live end-to-end check
src/test/          offline tests with a fake archive.org
deploy/            Windows, cron and systemd scheduling examples
examples/          a minimal programmatic MCP client
plugin/            the plugin for Claude's directory: the check-sources skill alone, no server
plugin-full/       the plugin this repository's marketplace installs: the same skill and the server, pinned to a published version
```

See [ROADMAP.md](ROADMAP.md) for what's next and [CONTRIBUTING.md](CONTRIBUTING.md) to help.

## License

MIT. shiphip is an independent project and is not affiliated with the Internet Archive. Please respect archive.org's [terms of use](https://archive.org/about/terms.php) and consider [donating](https://archive.org/donate) to them.
