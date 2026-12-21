# ia-agent-mcp

A secure, read-only MCP server that watches the Internet Archive (archive.org) for new items every day, checks that they are real and usable, and serves the useful ones to AI agents. It also gives agents Wayback Machine lookups.

- **Daily job:** scans everything made public on archive.org since the last run (about 45,000 to 52,000 items a day), drops spam, test uploads and items with no real metadata, scores the rest for usefulness to agents, deep-checks the best ones with the metadata API, and saves a ranked digest.
- **Live tools:** search, newest items, item details, validity checks and Wayback lookups, all through 9 read-only MCP tools.
- **Security first:** host allowlist, rate limits, strict input validation, untrusted-content handling, no secrets, and a tamper-evident audit log.

No API key or archive.org account is needed. Everything it reads is public.

## Requirements

- Node.js 22.9 or newer
- Internet access to `archive.org` and `web.archive.org`

## Setup

```bash
git clone https://github.com/MuhammadAiez/shiphip.git
cd shiphip
npm install
npm run build
cp .env.example .env    # optional: set IA_CONTACT so archive.org can identify your bot
npm test                # 21 offline tests
npm run smoke           # live check against archive.org (about 1 to 2 minutes)
```

## The tools

| Tool | What it does | Network |
|---|---|---|
| `ia_daily_digest` | Reads today's vetted digest (filters: score, media type, tag, deep-checked only) | none (local file) |
| `ia_list_digests` | Lists saved digests and the last daily run | none |
| `ia_recent_items` | Live new items from the last 1 to 72 hours, sampled evenly across the window, scored and filtered. `deep_check` verifies the top 10 | archive.org |
| `ia_search` | Search with archive.org query syntax plus media type, collection and date filters | archive.org |
| `ia_get_item` | Cleaned metadata and file list with direct download links | archive.org |
| `ia_validate_item` | Is this item real, public, downloadable, not spam? Score, reasons, warnings | archive.org |
| `ia_wayback_check` | Closest Wayback snapshot of a URL | archive.org |
| `ia_wayback_snapshots` | Newest captures of a URL from the CDX index, duplicates collapsed | web.archive.org |
| `ia_server_status` | Request counts, retries, limits, last daily run, audit-log integrity | none |

Resource: `ia://digest/latest` gives the top 50 items of the newest digest.

### How "useful to agents" is scored (0 to 100)

Points for: machine-readable text (DjVuTXT, Text PDF, EPUB, HTML, hOCR), dataset formats (CSV, JSON, Parquet, SQLite), open licenses (Creative Commons, public domain, OSI), a real title, description, creator, subjects and language, code or software, and web archives (WARC).

Marked **invalid** and never kept: spam words, adult spam, link-farm descriptions, `test_collection` uploads (archive.org deletes them after about 30 days), dark or deleted items, items with no downloadable files.

Every item gets **tags** such as `dataset`, `machine-readable-text`, `open-license`, `code`, `web-archive`, `government`, `academic`, `news`, `historical`, so an agent can ask for exactly what it needs.

## The daily job

```bash
npm run daily              # one run: everything since the last run (first run: last 24 hours)
npm run daily -- --date 2026-12-19   # rebuild the digest for one whole UTC day
npm run daily:loop         # stays running: runs now, then every day at IA_DAILY_HOUR_UTC
```

Output in `data/digests/`: `YYYY-MM-DD.json` (what the tools read) and `YYYY-MM-DD.md` (top 100 for humans). The job remembers where it stopped (`data/state.json`), never looks back more than 72 hours, merges several runs on the same day, and uses a lock file so two runs can't overlap.

A full day's run makes about 50 search requests plus up to 150 metadata requests at 1 request per second, so it takes about 3 to 4 minutes.

Scheduling options (pick one), with examples in `deploy/`:

- **Linux/macOS cron:** `deploy/crontab.example`
- **Linux systemd (hardened):** `deploy/ia-daily.service` + `deploy/ia-daily.timer`
- **Windows Task Scheduler:** `deploy/windows-task.ps1`
- **Built-in scheduler:** `npm run daily:loop` under pm2, Docker or a service manager

## Add it to an MCP client

Build first, then point the client at `dist/server.js` with an absolute path.

**Claude Code**

```bash
claude mcp add internet-archive -e IA_DATA_DIR=/abs/path/ia-mcp/data -- node /abs/path/ia-mcp/dist/server.js
```

**Claude Desktop, Cursor and other JSON configs**

```json
{
  "mcpServers": {
    "internet-archive": {
      "command": "node",
      "args": ["/abs/path/ia-mcp/dist/server.js"],
      "env": {
        "IA_DATA_DIR": "/abs/path/ia-mcp/data",
        "IA_CONTACT": "https://github.com/your-name/ia-agent-mcp"
      }
    }
  }
}
```

Use the same `IA_DATA_DIR` for the server and the daily job so the digest tools see the job's output.

## Security design

| Risk | What the server does |
|---|---|
| Server used to reach other hosts (SSRF) | Only `https://archive.org` and `https://web.archive.org`. URLs are built from validated parts; redirects that leave those hosts are refused; plain HTTP and credentials in URLs are refused |
| Prompt injection in uploader text | All fields are cleaned (HTML, control, zero-width and bidi characters removed) and length-capped. Text that tries to instruct an AI is flagged, scored down, hidden from `ia_recent_items` by default and kept out of the digest. Every result carries a `_provenance` block marked `untrusted-public-data` |
| Personal data | Uploader emails and similar fields are dropped from metadata; any remaining value that contains an email address is dropped |
| Leaking internal hostnames | Wayback lookups refuse localhost, private IP ranges, `.local`/`.internal`/`.lan` and single-label hosts. The looked-up URL is never fetched by this server |
| Abusing archive.org | Token-bucket rate limit (default 1 request/s, max 5), concurrency cap (default 2, max 4), per-minute tool-call budget (default 60), backoff on 429/5xx honouring `Retry-After`, a descriptive User-Agent as archive.org's bot guidance asks, and a 15-minute response cache |
| Bad input | Every tool argument is checked with zod: identifier pattern, media type enum, date formats, query length and term limits, no leading wildcards |
| Huge or hostile responses | Timeout (20 s), response size cap (8 MB), JSON-only parsing, tool output budget (60,000 characters, trimmed safely) |
| Tampering and accountability | Hash-chained audit log of every tool call in `data/audit.log.jsonl`. Arguments are stored only as a SHA-256 hash, so searches aren't kept in clear. `npm run audit:verify` or `ia_server_status` checks the chain |
| Secrets | None needed, none stored. Data files are written with owner-only permissions, atomically |
| Errors | Agents get short, safe messages, never stack traces |

The server has no write tools at all: it can't upload, edit or delete anything on archive.org.

## Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `IA_DATA_DIR` | `./data` | Digests, state, audit log |
| `IA_CONTACT` | empty | Contact URL or inbox added to the User-Agent |
| `IA_AGENT_MODEL` | empty | Model name added to the User-Agent, as archive.org asks of AI agents |
| `IA_RATE_PER_SEC` | `1` | Requests per second (0.1 to 5) |
| `IA_MAX_CONCURRENCY` | `2` | Parallel requests (1 to 4) |
| `IA_MAX_CALLS_PER_MIN` | `60` | Tool calls per minute before the server pauses an agent |
| `IA_CACHE_TTL_SEC` | `900` | Response cache lifetime |
| `IA_TIMEOUT_MS` | `20000` | Per-request timeout |
| `IA_MAX_RESPONSE_BYTES` | `8388608` | Largest response accepted |
| `IA_MAX_TOOL_OUTPUT_CHARS` | `60000` | Largest tool result returned to the agent |
| `IA_DAILY_HOUR_UTC` | `2` | Hour for `daily:loop` |
| `IA_DAILY_MEDIATYPES` | `texts,data,software,audio,movies,image,web` | What the daily job scans |
| `IA_DAILY_MAX_SCAN` | `60000` | Most items scanned per run |
| `IA_DAILY_DEEP_CHECK` | `150` | Top items verified with the metadata API |

## API notes (checked live on 2026-12-20)

- New items come from the Scrape API (`/services/search/v1/scrape`), cursor-paged, 1,000 per page.
- archive.org's search ignores relative dates such as `now-1day`; the server always sends explicit UTC ranges like `publicdate:[2026-12-19T00:00:00Z TO 2026-12-20T00:00:00Z]`.
- The Scrape API refuses negated terms (`NOT x`, `-field:x`), so exclusions are applied after the search.
- archive.org's Changes API would be ideal but needs special privileged keys, so it isn't used.

## Project layout

```
src/server.ts    MCP server and the 9 tools
src/daily.ts     daily job, scheduler, lock
src/ia.ts        archive.org API calls (scrape, metadata, Wayback, CDX)
src/http.ts      hardened HTTP client (allowlist, rate limit, backoff, caps, cache)
src/quality.ts   validity checks, usefulness scoring, tags, metadata cleaning
src/sanitize.ts  untrusted-text cleaning, injection flags, PII rules
src/validate.ts  input schemas
src/store.ts     digests, state, hash-chained audit log
src/smoke.ts     live end-to-end check
src/test/        offline tests with a fake archive.org
deploy/          cron, systemd and Windows scheduler examples
```

## License

MIT
