# Privacy policy

Last updated: 2026-12-26. This covers the shiphip MCP server and the shiphip plugins for Claude.

**In short:** shiphip runs on your computer. Its maintainer receives nothing: there is no shiphip server, no account, no analytics and no tracking. To answer you, it looks things up on public services, and those services see the lookups.

## What is sent, and to whom

shiphip contacts other services only when a tool is used, or when you run its daily job.

| What | Sent to |
|---|---|
| Search words, quotes, titles, authors, DOIs, ISBNs and item names | archive.org, and depending on the tool: Crossref, DataCite, doi.org, Open Library, Wikisource, HathiTrust, the Library of Congress, LibriVox, the Open Textbook Library and the Directory of Open Access Books |
| The same search words, only if you set your own key | Google Books, the Digital Public Library of America, Europeana |
| Web addresses you ask about | the Wayback Machine (archive.org) |
| A request for the page or link itself | the website it points to, when you check links or sources |
| Downloads of public catalog files, with no search words in them | Project Gutenberg, Standard Ebooks, OpenStax |

- When you check a draft, the draft as a whole is never sent. The quotes, titles and links in it are.
- Like any program that uses the internet, each request shows the receiving service your IP address, and a User-Agent with shiphip's name, version and contact link. If you set `IA_CONTACT` or `IA_AGENT_MODEL`, they are added to it.
- Each service handles what it receives under its own privacy policy. The Internet Archive's is at https://archive.org/about/terms.php.
- Results go back to the AI app you use, which handles them under its own policy.

Don't use shiphip on text whose quotes, titles or links must stay private.

## The skill-only plugin

The plugin in Claude's directory contains instructions and no program. Claude does the lookups with its own web tools: titles, authors, DOIs and ISBNs at Crossref, DataCite and Open Library, links at the Wayback Machine and the linked sites, and quotes through Claude's web search. Those requests are made by Claude, under the policy of the Claude app you use. The plugin itself stores nothing.

## What is kept on your computer

This applies to the server.

Everything is in one folder; `npx shiphip where` prints it.

- **A log of tool calls:** time, tool name, whether it worked, how long it took, and a one-way hash of the input. The input itself isn't stored. An error message is stored when a call fails, and it can name the site or item involved.
- **Reading lists** you ask it to save, with your notes.
- **Daily digests** of new archive.org items, if you run the daily job, and a copy of Project Gutenberg's catalog.

These stay until you delete them. Deleting the folder removes everything shiphip has stored. Recent answers are also held in memory for about 15 minutes and are gone when the server stops.

## What shiphip doesn't do

It doesn't ask for or collect personal details, sell or share data, show ads, or train AI models. It isn't directed at children.

If someone else runs shiphip for you as a shared server, they can see the requests that pass through it, and their policy applies too.

## Changes and contact

Changes to this policy appear in this file's history on GitHub. Questions: https://github.com/MuhammadAiez/shiphip/issues. For something private, use private reporting on the repository's Security tab.
