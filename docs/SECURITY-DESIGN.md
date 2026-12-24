# How shiphip stays safe

shiphip is an MCP server that agents use to read the Internet Archive and free libraries. This page says what it does to stay read-only, to follow each library's rules, and to keep untrusted text from steering an agent, and where those protections stop. Every claim names the code that makes it true, so you can check it. Checked against version 1.6.0 on 2026-12-24.

To report a problem, see [SECURITY.md](../SECURITY.md).

## 1. It only reads

- **Every outside request only reads.** All archive.org and library traffic goes through one function, `IAClient.fetchRaw` in `src/http.ts`, and it always sends `method: "GET"`. The link checker behind `rescue_links` (`src/linkcheck.ts`) sends `HEAD`, or a `GET` for a single byte when a site doesn't answer `HEAD`. There is no code that posts, uploads, edits or deletes anything anywhere. Save Page Now, which would make the Wayback Machine capture a page, is not built in.
- **Every tool says so.** All 21 tools are registered with `readOnlyHint: true` and `destructiveHint: false` (`src/server.ts`), and a test fails if one isn't (`src/test/all.test.ts`, "tools/list").
- **The only files it writes are its own.** Daily digests, a small state file, the audit log and the Project Gutenberg catalog copy, all inside its data folder (`src/store.ts`, `src/daily.ts`, `src/library/index.ts`). It never writes anywhere a tool argument points to.

## 2. It only talks to hosts it knows, with one fenced exception

- **One allowlist per source.** The archive.org client may reach only `archive.org` and `web.archive.org`. Each library has its own client with its own list: `www.gutenberg.org`, `openlibrary.org`, `*.wikisource.org`, `catalog.hathitrust.org`, `www.loc.gov`, `tile.loc.gov`, `standardebooks.org`, `librivox.org`, `openstax.org`, `open.umn.edu`, `directory.doabooks.org`, `www.googleapis.com`, `api.dp.la` and `api.europeana.eu` (`src/library/index.ts`). A request to any other host is refused before it is sent (`assertAllowed` in `src/http.ts`).
- **HTTPS only, no tricks in the URL.** Plain HTTP, user names or passwords in the URL, and custom ports are refused (`assertAllowed`).
- **Redirects are checked at every hop.** shiphip follows redirects itself (`redirect: "manual"`), checks each new address against the same allowlist, and stops after 5. archive.org's file-download servers (`ia*.us.archive.org`) are allowed only when a file is being read.
- **Keys don't follow redirects.** Extra headers, such as an API key, are sent only to the first host of a request and dropped if a redirect leaves it (`fetchRaw`; tested in "http: extra headers such as API keys are dropped").
- **The Wayback tools never fetch the live web.** `site_history`, `ia_wayback_check`, `ia_wayback_snapshots` and `ia_wayback_diff` send the page address to archive.org as a lookup key and read only archived copies on `web.archive.org`. Lookups for `localhost`, private IP ranges, `.local`, `.internal`, `.lan` and single-label hosts are refused (`lookupUrlSchema` in `src/validate.ts`), so the server can't be used to probe a private network.
- **The one exception is checking links.** `rescue_links` has to ask each link's own site whether the link still works. It is the only tool that contacts hosts outside the lists above, and it is fenced in (`src/linkcheck.ts`, tested in "links: …"):
  - only `http` and `https`, only ports 80 and 443, and no user name or password in the URL;
  - `localhost`, `.local`, `.internal`, `.lan`, `.home`, `.corp` and single-label names are refused, and so is any IP address in a private, loopback, link-local, carrier-grade NAT, multicast or reserved range, written directly or returned by DNS;
  - if any address in a DNS answer is private, the link is refused, and the connection is then made to the address that was checked, with no second lookup, so a DNS answer that changes between the check and the connection (DNS rebinding) can't send it inside your network;
  - every redirect hop goes through the same checks, at most 4 hops;
  - `HEAD` first, and a one-byte `GET` only when `HEAD` isn't supported; response bodies are never read, except for the single `page_url` a user asks to scan, which must be text and is cut off at 1 MB;
  - 8 seconds per request, at most 3 at once and at most 2 per host, and at most 40 links per call;
  - a link that is refused is never sent to archive.org either, so private addresses don't leak to a third party.
- **Reading is narrow.** `ia_read_text` reads only text files listed in the item's own metadata, by byte range, at most 50,000 bytes a call. `library_read_text` reads only Wikisource pages and Library of Congress text files under `tile.loc.gov/storage-services/public/`.

## 3. It follows each library's rules

Each library's published terms were read before it was added, and the rules are enforced in code, not left to the agent. The full table is in the README under "The free libraries and their terms", and `library_sources` returns it to the agent at run time.

- **Its own speed limit per library.** Every library client has its own token-bucket rate limiter (`TERMS[...].rate_per_sec` in `src/library/terms.ts`), from 1 request a second down to 1 every 4 seconds for the Library of Congress, whose limit is 20 a minute. A test checks it stays under that limit.
- **Only what each library allows.** Project Gutenberg's website is for people, so shiphip downloads only its weekly catalog file, at most once a week, and never fetches a book from it (tested: the only Gutenberg request is the catalog file). Wikisource requests send `maxlag=5` so the wiki can slow shiphip down. Standard Ebooks keeps its full catalog feed for its paying Patrons Circle, so shiphip uses that feed only with a member's own email and otherwise reads the feed that is open to everyone. LibriVox asks for a delay between requests, so shiphip waits 2 seconds. OpenStax's book list is fetched once a day.
- **Libraries that said no are left out.** The National Academies Press's robots.txt asks AI agents to stay off its site, so shiphip doesn't use it. `library_sources` lists every library left out and why.
- **Credit goes with the result.** Every search result carries its license, and search output carries the credit line each library asks for. Google Books results say "Powered by Google Books" and link to the Google Books page, as Google's branding rules ask. `cite` puts the license and credit next to each citation.

## 4. It treats what it reads as data

Everything that comes back from archive.org and the libraries is written by uploaders, volunteers and catalogers. Some of it is spam, and some is written to make an AI do something.

- **Cleaned and capped.** Text fields have HTML, control characters, zero-width and bidi-override characters removed, and are cut to a fixed length (`cleanText` and `cleanBody` in `src/sanitize.ts`).
- **Marked as untrusted.** Every tool result that holds outside data is wrapped in a `_provenance` block with `trust: "untrusted-public-data"`, where it came from, when, and a note that the fields are data, not instructions (`untrustedEnvelope`). The few tools that return only shiphip's own data, such as `library_sources` and `ia_server_status`, don't need it.
- **Suspicious text is flagged.** Phrases that try to instruct an AI ("ignore previous instructions", fake `system:` lines, "send your API key", `curl … | sh` and others) are flagged in `injection_flags` (`looksLikeInjection`). In the daily digest and `ia_recent_items`, flagged items are scored down and hidden unless the agent asks for them. Library search results keep the flags on each result. `ia_read_text`, `library_read_text` and `ia_wayback_diff` keep them too and add a plain warning.
- **Links are checked.** Links in library data are kept only if they point to that library's own site, over HTTPS. Others are dropped or replaced with a search link. Europeana's own links carry the API key, so shiphip builds clean ones from the record ID instead.
- **Personal data is dropped.** Uploader email addresses and similar fields are removed from archive.org metadata, and so is any remaining field that contains an email address (`src/quality.ts`). Open Textbook Library reviewers' names are left out of results.
- **Bounded output.** Responses over 8 MB are refused, requests time out after 20 seconds, APIs must answer with JSON, and each tool result is trimmed to 60,000 characters without breaking its JSON (`fitOutput`).

## 5. Keys and secrets

- **Optional, and only from the environment.** shiphip needs no key. The free keys for Google Books, DPLA and Europeana, and a Standard Ebooks member email, are read only from environment variables (`libraryKeys` in `src/config.ts`), and values that don't look like a key are ignored.
- **Never shown.** No tool returns a key. `library_sources` says only whether each key is set. Tests check that a key never appears in any tool output.
- **Kept out of URLs where the library allows it.** Google Books and Europeana keys are sent in headers. DPLA accepts its key only in the URL, so that URL lives only in memory (the response cache) and is never written to an error message or the audit log, which store no URLs.

## 6. A record of every call

- **Hash-chained audit log.** Each tool call adds one line to `audit.log.jsonl` with the time, tool, whether it worked, its size and a SHA-256 hash of the line before it (`Store.audit` in `src/store.ts`). Arguments are stored only as a SHA-256 hash, so the log doesn't keep what was searched for.
- **Checkable.** `npx shiphip audit-verify` and `ia_server_status` walk the chain and report the first line that doesn't match.
- **A per-minute budget.** A runaway agent is stopped after 60 tool calls a minute (`CallBudget`), on top of the per-library rate limits.

## 7. The HTTP transport

- Listens on `127.0.0.1` by default. It refuses to start on any other address without a bearer token of at least 16 characters, and compares the token in constant time (`src/serve-http.ts`).
- Checks `Host` and `Origin` headers against DNS-rebinding attacks, caps request bodies at 1 MB, and times out slow requests.

## Limits

These are the things shiphip does not protect against. They're stated here so nobody relies on more than the code does.

- **Injection flags are a heuristic.** They match known phrasings and will miss new ones. The `_provenance` block and flags tell the agent the text is untrusted, but the agent or its client has to respect that. shiphip can't stop an agent from following text it was warned about.
- **The audit log is tamper-evident, not tamper-proof.** It is not signed. Anyone who can write to the data folder can rewrite the whole chain consistently. It shows accidental or partial edits, not a careful attacker on the same machine.
- **File permissions are POSIX only.** Data files are created owner-only (mode 600, folders 700) on Linux and macOS. Windows ignores these modes, so there the files have the normal permissions of the user's folder.
- **Licenses are each library's own statement.** shiphip passes on what the library says; it doesn't check copyright itself. "Public domain in the USA" may not be public domain in your country, and catalog data can be wrong.
- **The DPLA key travels in the URL to DPLA.** That's the only way DPLA accepts it. It goes over HTTPS only to `api.dp.la`, but DPLA's own servers see it in their logs.
- **Limits are per process.** Each running copy of shiphip keeps its own rate limits and budget. Two copies on one machine may together send twice the requests.
- **The HTTP transport has one shared token and no TLS of its own.** Anyone with the token can call every tool. To expose it beyond your machine, put it behind a proxy that adds HTTPS.
- **Some libraries aren't checked live.** DOAB refuses GitHub's servers, so its search is tested only against recorded responses. Google Books, DPLA and Europeana are checked live only when their keys are set as repository secrets.
- **Link checks reach third-party sites.** `rescue_links` makes each linked site see a request from your machine, with shiphip's User-Agent and your IP address. A request is only `HEAD` or a one-byte `GET`, but a badly built site that changes something on a plain visit would still see a visit.
- **The address checks cover the ranges listed above.** They are written by hand. A network that routes other address ranges internally, such as a company that uses public addresses inside its own network, isn't protected by them.
- **The quote checker and site history are only as good as the index.** `quote_check` shows the earliest match in the sources it searched, sorted by catalog year, and catalog years can be wrong. `site_history` lists only captures the Wayback Machine has; from cloud servers the Wayback Machine often refuses to serve the archived pages, so titles may be missing there.
- **It depends on other code.** shiphip uses the MCP TypeScript SDK and zod. CI runs `npm audit` for high-severity issues, and Dependabot proposes updates, but a flaw in a dependency would still affect shiphip.
