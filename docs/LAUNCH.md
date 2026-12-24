# Launch kit

Everything here is prepared but **not done**. Each step makes something public, so it waits for the owner's go-ahead.

## Checklist, in order

1. **Live check is green.** The "Live smoke test" workflow on GitHub Actions passes against the real archive.org.
2. **Make the repository public.** GitHub → Settings → General → Danger zone → Change visibility. Then add a description ("Read-only Internet Archive MCP server for AI agents") and topics: `mcp`, `mcp-server`, `internet-archive`, `wayback-machine`, `ai-agents`, `model-context-protocol`.
3. **Turn on private vulnerability reporting.** Settings → Code security → Private vulnerability reporting (SECURITY.md points there).
4. **Publish to npm.**
   - Create an npm account and an automation token; add it as the repository secret `NPM_TOKEN`.
   - Create a GitHub release with tag `v1.5.0`. The "Release to npm" workflow tests, checks versions and publishes with provenance.
   - Check `npx -y shiphip --version` prints `1.5.0`.
5. **List in the official MCP Registry** (needs step 4 first):
   ```bash
   mcp-publisher login github     # as MuhammadAiez
   mcp-publisher publish          # reads server.json
   ```
   Most directories and clients read this registry.
6. **Record the demo** (30 seconds): Claude Desktop or Claude Code asking "What useful new datasets landed on the Internet Archive today?", then "read the first page of that book". Put the GIF or video at the top of the README.
7. **Submit to directories** (texts below): awesome-mcp-servers (pull request), Glama, Smithery, PulseMCP, mcp.so.
8. **Announce**: Show HN, r/mcp and r/LocalLLaMA, X/LinkedIn. Post on a weekday morning US Eastern time and stay around to answer questions.

## Draft texts

### One line (registry, directories)
Safe MCP server: the Internet Archive and 12 free libraries. Search, read, licenses. No key needed.

### awesome-mcp-servers entry (Search / Data section)
```
- [MuhammadAiez/shiphip](https://github.com/MuhammadAiez/shiphip) 📇 🏠 ☁️ - Read-only Internet Archive and Wayback Machine server: a daily digest of new archive.org items vetted for spam and prompt injection, search, OCR text reading, research-paper and TV-caption search, and page diffs. No API key.
```

### Show HN
**Title:** Show HN: shiphip – one MCP server for the Internet Archive and 12 free libraries, with their terms built in

**Text:**
About 50,000 items go public on archive.org every day. Most are fine, some are spam, and some contain text written to hijack an AI agent that reads it. shiphip is a read-only MCP server that scans each day's new items, drops spam, test uploads and injection bait, and ranks the rest by how useful they are to an agent (datasets, OCR text, open licenses, real metadata).

Agents can also search the archive, read the text of books and newspapers by byte range, search inside research papers, search TV news captions (with a link to the exact moment), and see what changed on a page between two Wayback snapshots. Everything from archive.org is cleaned, length-capped and returned inside a provenance envelope marked untrusted. Requests are limited to archive.org hosts at 1 request per second with backoff, caching and a circuit breaker, and every tool call goes into a hash-chained audit log.

It also searches free libraries in one call: Project Gutenberg, Open Library, Wikisource, the Library of Congress, Standard Ebooks, LibriVox audiobooks, OpenStax and Open Textbook Library textbooks and DOAB, plus Google Books, DPLA and Europeana with free keys. It checks HathiTrust for rights, groups results by book and labels each with its license. Every library's rules are enforced in code: Gutenberg only through its weekly catalog file, the Library of Congress under its 20-requests-a-minute limit, Standard Ebooks' members-only feed only with a member's email, and the National Academies Press left out because it asks AI agents not to use its site.

Install: `claude mcp add shiphip -- npx -y shiphip` (or any MCP client). TypeScript, MIT. Feedback on the scoring and the injection heuristics is very welcome.

### Reddit (r/mcp)
**Title:** I built a read-only Internet Archive MCP server that vets each day's new uploads for agents

**Text:** Same as Show HN, shorter: what it does in two sentences, the install line, the 18 tools, and a question to the community: "What would you want an agent to do with the archive?"

### X / LinkedIn
Your AI agent can now read the Internet Archive safely.

shiphip is an open-source MCP server that:
• vets ~50,000 new archive.org items a day (spam, test uploads, prompt injection out)
• searches the archive and reads book and newspaper text
• finds passages inside research papers and quotes from TV news
• shows what changed on any page between Wayback snapshots
• searches up to 12 free libraries at once, with a license on every book

No API key. Read-only. `npx -y shiphip`
github.com/MuhammadAiez/shiphip

## After launch
- Watch the weekly live smoke test; archive.org API changes show up there first.
- Answer issues within a few days for the first month; early responsiveness drives stars.
- Next features with the most pull (see ROADMAP.md): collection browsing, the demo clip.
