# Launch kit

Everything here is prepared but **not done**. Each step makes something public, so it waits for the owner's go-ahead.

## Checklist, in order

1. **Live check is green.** The "Live smoke test" workflow on GitHub Actions passes against the real archive.org.
2. **Make the repository public.** GitHub → Settings → General → Danger zone → Change visibility. Then add a description ("Read-only Internet Archive MCP server for AI agents") and topics: `mcp`, `mcp-server`, `internet-archive`, `wayback-machine`, `ai-agents`, `model-context-protocol`.
3. **Turn on private vulnerability reporting.** Settings → Code security → Private vulnerability reporting (SECURITY.md points there).
4. **Publish to npm.**
   - Create an npm account and an automation token; add it as the repository secret `NPM_TOKEN`.
   - Create a GitHub release with tag `v1.7.0`. The "Release to npm" workflow tests, checks versions and publishes with provenance.
   - Check `npx -y shiphip --version` prints `1.7.0`.
5. **List in the official MCP Registry** (needs step 4 first):
   ```bash
   mcp-publisher login github     # as MuhammadAiez
   mcp-publisher publish          # reads server.json
   ```
   Most directories and clients read this registry.
6. **Record the demo** (30 seconds): Claude Desktop or Claude Code asking "Where does 'a truth universally acknowledged' first appear?" (it finds a 1674 sermon, 139 years before Austen), then "Find me a free Frankenstein" and "Check the links in this README". Put the GIF or video at the top of the README.
7. **Submit to directories** (texts below): awesome-mcp-servers (pull request), Glama, Smithery, PulseMCP, mcp.so.
8. **Announce**: Show HN, r/mcp and r/LocalLLaMA, X/LinkedIn. Post on a weekday morning US Eastern time and stay around to answer questions.

## Draft texts

### One line (registry, directories)
Safe MCP server: the Internet Archive and 12 free libraries. Search, read, licenses. No key needed.

### awesome-mcp-servers entry (Search / Data section)
```
- [MuhammadAiez/shiphip](https://github.com/MuhammadAiez/shiphip) 📇 🏠 ☁️ - Read-only research server for the Internet Archive, the Wayback Machine and 12 free libraries: find where a quote first appeared, cited research packs, a website's history year by year, archived copies for dead links, and every free copy of a book, each with its license. No API key.
```

### Show HN
**Title:** Show HN: shiphip – one MCP server for the Internet Archive and 12 free libraries, with their terms built in

**Text:**
Ask an agent where "a truth universally acknowledged" first appears and shiphip finds Thomas Collier's *The body of divinity*, printed in 1674, 139 years before Pride and Prejudice, with the scan page and the passage. That's `quote_check`, one of five tools that each do a whole research job in one call: `quote_check`, `research_pack` (books, papers, TV clips and archived web pages on a topic, all cited), `site_history` (a website year by year), `rescue_links` (archived copies for the dead links in a README or article) and `find_book` (every free copy of a book across 12 libraries, and the best one to read).

About 50,000 items go public on archive.org every day. Most are fine, some are spam, and some contain text written to hijack an AI agent that reads it. shiphip is a read-only MCP server that scans each day's new items, drops spam, test uploads and injection bait, and ranks the rest by how useful they are to an agent (datasets, OCR text, open licenses, real metadata).

Agents can also search the archive, read the text of books and newspapers by byte range, search inside research papers, search TV news captions (with a link to the exact moment), and see what changed on a page between two Wayback snapshots. Everything from archive.org is cleaned, length-capped and returned inside a provenance envelope marked untrusted. Requests are limited to archive.org hosts at 1 request per second with backoff, caching and a circuit breaker, and every tool call goes into a hash-chained audit log.

It also searches free libraries in one call: Project Gutenberg, Open Library, Wikisource, the Library of Congress, Standard Ebooks, LibriVox audiobooks, OpenStax and Open Textbook Library textbooks and DOAB, plus Google Books, DPLA and Europeana with free keys. It checks HathiTrust for rights, groups results by book and labels each with its license. Every library's rules are enforced in code: Gutenberg only through its weekly catalog file, the Library of Congress under its 20-requests-a-minute limit, Standard Ebooks' members-only feed only with a member's email, and the National Academies Press left out because it asks AI agents not to use its site.

Install: `claude mcp add shiphip -- npx -y shiphip` (or any MCP client). TypeScript, MIT. Feedback on the scoring and the injection heuristics is very welcome.

### Reddit (r/mcp)
**Title:** I built a read-only Internet Archive MCP server that vets each day's new uploads for agents

**Text:** Same as Show HN, shorter: what it does in two sentences, the install line, the five headline tools, and a question to the community: "What would you want an agent to do with the archive?"

### X / LinkedIn
Where did that quote first appear? Your AI agent can now check.

shiphip is an open-source MCP server for the Internet Archive and 12 free libraries:
• quote_check: the earliest printing of a quote, with the page
• research_pack: books, papers, TV clips and old web pages on a topic, all cited
• site_history: any website, year by year
• rescue_links: archived copies for the dead links in a README or article
• find_book: every free copy of a book, and the best one to read

No API key. Read-only. `npx -y shiphip`
github.com/MuhammadAiez/shiphip

## After launch
- Watch the weekly live smoke test; archive.org API changes show up there first.
- Answer issues within a few days for the first month; early responsiveness drives stars.
- Next features with the most pull (see ROADMAP.md): collection browsing, the demo clip.
