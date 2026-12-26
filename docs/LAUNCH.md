# Launch kit

Everything here is prepared but **not done**. Each step makes something public, so it waits for the owner's go-ahead.

## Where shiphip runs, and why

**On each user's own computer, started by `npx -y shiphip`. npm is the deployment.** Don't host a public server for the launch:

- The Wayback Machine limits page reads from cloud servers (429 in our own GitHub runs), and DOAB refuses them. From a home or office connection those limits are much less likely.
- One hosted server would share a single 1-request-a-second budget among all its users.
- Local means no hosting bill, no accounts and no one else's searches passing through us.

## Phase 1: make it installable (about 30 minutes, do it now)

The order matters: each step needs the one before it.

1. **Merge the release branch to `main`** and check that CI is green. Look at the "Live smoke test" too. If only an outside library is down (a 5xx from `www.loc.gov`, say), re-run it later; don't announce while it is red, because the README shows its badge.
2. **Make the repository public.** GitHub → Settings → General → Danger Zone → Change visibility. The full history was scanned on 2026-12-26: no keys, tokens or private email addresses. Then set:
   - description: `Internet Archive, Wayback Machine and 12 free libraries for AI agents. Checks quotes, rescues dead links, cites everything.`
   - topics: `mcp`, `mcp-server`, `internet-archive`, `wayback-machine`, `fact-checking`, `citations`, `ai-agents`, `model-context-protocol`
   - Settings → Code security → Private vulnerability reporting: on (SECURITY.md points there).
3. **Publish the first version to npm by hand.** The name `shiphip` was free on 2026-12-26, and whoever publishes first owns it. Create an npm account, turn on two-factor authentication, then in a fresh clone of `main`:
   ```bash
   npm ci && npm test
   ```
   ```bash
   npm login
   ```
   ```bash
   npm publish --access public
   ```
   Check that this prints `1.8.0`:
   ```bash
   npx -y shiphip@latest --version
   ```
4. **Turn on trusted publishing for every later version.** npmjs.com → shiphip → Settings → Trusted publisher → GitHub Actions: owner `MuhammadAiez`, repository `shiphip`, workflow `release.yml`, and allow direct `npm publish`. No npm token is stored in GitHub (npm plans to stop token publishing without 2FA in January 2027). Do this just before the next release: npm drops a publisher that isn't used within 2 days.
5. **Create the GitHub release `v1.8.0`.** The workflow tests it, sees the version is already on npm and stops there. Later releases publish themselves.
6. **List it in the official MCP Registry,** which many directories and clients read. Install `mcp-publisher` from https://github.com/modelcontextprotocol/registry/releases, then in the repository folder:
   ```bash
   mcp-publisher login github
   ```
   ```bash
   mcp-publisher publish
   ```

## Phase 2: prove it (the following two weeks)

7. **Install it yourself** from npm in Claude Code and Claude Desktop, and run the six headline questions from the README on a home connection. Ask 5 to 10 people to do the same and fix what trips them.
8. **Record the demo** (30 seconds): paste a draft with one real quote, one changed word and one made-up paper, and ask "Are these sources real?" Then "Where does 'a truth universally acknowledged' first appear?" (a 1674 book, 139 years before Austen). Put it at the top of the README.
9. **Submit to directories** (texts below): awesome-mcp-servers (pull request), Glama, Smithery, PulseMCP, mcp.so.
10. **Submit the skill-only plugin to Claude's directory.** Open https://claude.ai/directory/manage (needs a paid plan), then Submit new → Plugin bundle:
    - Repository `MuhammadAiez/shiphip`, plugin path `plugin`, branch left empty. Select Validate.
    - Data handling: the plugin has no server and stores nothing; Claude looks up quotes, titles and links at the public services named in the README; it isn't intended for people under 18.

    The full plugin (`plugin-full`) can't go there: on 2026-12-26 validation refused local servers and lockfile installs from organizations that aren't Verified. It installs from this repository's own marketplace instead. To ask for Verified status, open Submissions → Help and appeals → Request verified (needs a paid plan and a proven domain; a person decides). If it is granted, the server can be added to `plugin`.

    After each npm release, raise the version in `plugin-full/.claude-plugin/plugin.json`, `plugin-full/.mcp.json` and `plugin-full/package.json`, then refresh the lockfile. `npm test` fails if they disagree:
    ```bash
    npm install --package-lock-only --ignore-scripts --prefix plugin-full
    ```

## Phase 3: announce (Tuesday 2027-01-12, 8 to 10 am US Eastern)

Not before: late December and the first week of January are quiet, and a launch gets one first look.

**Go only if all of these are true:**
- [ ] `npx -y shiphip@latest --version` works on Windows, macOS and Linux
- [ ] CI and the live smoke test are green that morning
- [ ] the demo is at the top of the README
- [ ] at least 5 people outside the project have used it
- [ ] you are free for the next 4 hours to answer comments

**On the day:** Show HN first. Two hours later r/mcp, then X and LinkedIn. r/LocalLLaMA the next day. Rewrite the drafts below in your own words first: these communities react badly to text that reads as generated.

## Draft texts

### One line (registry, directories)
Checks whether your AI's sources are real, with the Internet Archive and free libraries. No key.

### awesome-mcp-servers entry (Search / Data section)
```
- [MuhammadAiez/shiphip](https://github.com/MuhammadAiez/shiphip) 📇 🏠 ☁️ - Checks whether the quotes, links, papers and books in a draft are real, using the Internet Archive, Crossref and 12 free libraries. Also: find where a quote first appeared, cited research packs, a website's history year by year, archived copies for dead links, and every free copy of a book, each with its license. No API key.
```

### Show HN
**Title:** Show HN: shiphip – check whether your AI's sources are real

**Text:**
AI drafts come with quotes nobody said, DOIs that belong to another paper, and dead links. `check_sources` takes a draft and checks each one: it opens the cited page (or its archived copy) and looks for the quote, shows which words were changed, and looks papers and books up in Crossref, DataCite and Open Library, retractions included. What it can't check it calls unsure, never wrong.

Ask an agent where "a truth universally acknowledged" first appears and shiphip finds Thomas Collier's *The body of divinity*, printed in 1674, 139 years before Pride and Prejudice, with the scan page and the passage. That's `quote_check`. Four more tools each do a whole research job in one call: `research_pack` (books, papers, TV clips and archived web pages on a topic, all cited), `site_history` (a website year by year), `rescue_links` (archived copies for the dead links in a README or article) and `find_book` (every free copy of a book across 12 libraries, and the best one to read).

About 50,000 items go public on archive.org every day. Most are fine, some are spam, and some contain text written to hijack an AI agent that reads it. shiphip is an MCP server that only reads from the web. It scans each day's new items, drops spam, test uploads and injection bait, and ranks the rest by how useful they are to an agent (datasets, OCR text, open licenses, real metadata).

Agents can also search the archive, read the text of books and newspapers by byte range, search inside research papers, search TV news captions (with a link to the exact moment), and see what changed on a page between two Wayback snapshots. Everything from archive.org is cleaned, length-capped and returned inside a provenance envelope marked untrusted. Requests are limited to archive.org hosts at 1 request per second with backoff, caching and a circuit breaker, and every tool call goes into a hash-chained audit log.

It also searches free libraries in one call: Project Gutenberg, Open Library, Wikisource, the Library of Congress, Standard Ebooks, LibriVox audiobooks, OpenStax and Open Textbook Library textbooks and DOAB, plus Google Books, DPLA and Europeana with free keys. It checks HathiTrust for rights, groups results by book and labels each with its license. Every library's rules are enforced in code: Gutenberg only through its weekly catalog file, the Library of Congress under its 20-requests-a-minute limit, Standard Ebooks' members-only feed only with a member's email, and the National Academies Press left out because it asks AI agents not to use its site.

Install: `claude mcp add shiphip -- npx -y shiphip` (or any MCP client). TypeScript, MIT. Feedback on the scoring and the injection heuristics is very welcome.

### Reddit (r/mcp)
**Title:** I built an Internet Archive MCP server that vets each day's new uploads for agents

**Text:** Same as Show HN, shorter: what it does in two sentences, the install line, the six headline tools, and a question to the community: "What would you want an agent to do with the archive?"

### X / LinkedIn
Are your AI's sources real? Now it can check.

shiphip is an open-source MCP server for the Internet Archive and 12 free libraries:
• check_sources: every quote, link, paper and book in a draft, checked
• quote_check: the earliest printing of a quote, with the page
• research_pack: books, papers, TV clips and old web pages on a topic, all cited
• site_history: any website, year by year
• rescue_links: archived copies for the dead links in a README or article
• find_book: every free copy of a book, and the best one to read

No API key. Only reads from the web. `npx -y shiphip`
github.com/MuhammadAiez/shiphip

## After launch
- Watch the weekly live smoke test; archive.org API changes show up there first.
- Answer issues within a few days for the first month; early responsiveness drives stars.
- Next features with the most pull (see ROADMAP.md): collection browsing, the demo clip.
