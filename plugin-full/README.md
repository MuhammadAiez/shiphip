# shiphip: check your sources

Checks whether the sources in a draft are real. Paste something you or an AI wrote, and shiphip tells you which quotes, links, papers and books hold up, which need fixing, and which can't be found. It is free, open source and needs no account or API key.

## Install

In Claude Code:

```
/plugin install shiphip --marketplace MuhammadAiez/shiphip
```

## Try it

- "Check the sources in this draft."
- `/shiphip:check-sources`, followed by your text
- "Where does 'a truth universally acknowledged' first appear in print?"
- "Which links in this README are dead, and are there archived copies?"
- "Find me a free copy of Frankenstein."

## What it checks

- **Quotes** are looked for on the page they cite, in its archived copy, or in a scan of the book. If a few words were changed, it shows which ones.
- **Links** are checked, and dead ones come with an archived copy from the Wayback Machine when there is one.
- **Papers** are looked up by DOI or title: the right authors, the right year, and whether the paper was retracted.
- **Books** are looked up by ISBN, or by title and author.

Every source comes back as verified, needs fixing, not found or unsure. "Not found" is not proof that something was invented, and "unsure" means it could not be checked.

## What this plugin contains

- One skill, `check-sources`, which tells Claude how to use the tool and report the results.
- One local MCP server, the [shiphip npm package](https://www.npmjs.com/package/shiphip), pinned to an exact version. `package-lock.json` pins every dependency by hash. The server needs [Node.js](https://nodejs.org) 22.9 or newer on your computer. It gives Claude 24 tools for the Internet Archive, the Wayback Machine and free libraries.

There are no hooks and no background jobs, and it doesn't change Claude's settings.

## What it sends, and where

The server runs on your computer. There is no shiphip server, no analytics and no tracking.

- **Your draft is never sent anywhere as a whole.** The quotes, titles, authors, DOIs, ISBNs and links in it are looked up, and so are the searches you ask for.
- **Lookups go to public services:** archive.org and the Wayback Machine, Crossref, DataCite, doi.org, Open Library, Wikisource, HathiTrust, the Library of Congress, Project Gutenberg's catalog file, Standard Ebooks, LibriVox, OpenStax, the Open Textbook Library and the Directory of Open Access Books. Google Books, DPLA and Europeana are used only if you have set up your own free key for the server. This plugin doesn't ask for keys.
- **Checking a link or a quote on a web page contacts that website** from your computer. Private and internal addresses are refused.
- **On your computer** the server keeps a log of tool calls (time, tool name and a hash of the input, not the input itself), a copy of the Gutenberg catalog, and any reading lists you ask it to save.

Don't check confidential text with it, because the quotes and titles in it are looked up on those services. Details: [privacy policy](https://github.com/MuhammadAiez/shiphip/blob/main/docs/PRIVACY.md) and [security design](https://github.com/MuhammadAiez/shiphip/blob/main/docs/SECURITY-DESIGN.md).

## Where it works

In Claude Code, and in Cowork when the session runs on your computer. Claude chat on the web and on phones doesn't run local servers, so the tools aren't available there.

If you added shiphip earlier with `claude mcp add`, remove that copy with `claude mcp remove shiphip` so it isn't loaded twice.

## Help

Questions and problems: [GitHub issues](https://github.com/MuhammadAiez/shiphip/issues). Security problems: use private reporting on the repository's Security tab.

MIT license. shiphip is an independent project and isn't affiliated with the Internet Archive or any of the libraries.
