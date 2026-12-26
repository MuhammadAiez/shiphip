# shiphip: check your sources

Checks whether the sources in a draft are real. Paste something you or an AI wrote, and Claude tells you which quotes, links, papers and books hold up, which need fixing, and which can't be found. It is free and open source, and needs no account or API key.

## Try it

- `/shiphip:check-sources`, followed by your text
- "Check the sources in this draft."
- "Is this DOI the paper it says it is?"

## What it checks

- **Papers** by DOI or title: the right title, authors and year, and whether the paper was retracted.
- **Books** by ISBN, or by title and author.
- **Links**, with an archived copy from the Wayback Machine for dead ones when there is one.
- **Quotes**, on the page they cite or in its archived copy, compared word by word.

Every source comes back as verified, needs fixing, not found or unsure. "Not found" is not proof that something was invented, and "unsure" means it could not be checked. Claude does the comparing, so open the links it gives you before you rely on something important.

## What this plugin contains

One skill: written instructions that tell Claude how to check sources and report the results. There is no program to run, no server, no hook and nothing to install. It uses the web tools Claude already has, so it needs a place where Claude can open web pages.

## What it looks up, and where

Your draft is not sent anywhere as a whole beyond Claude itself. To check it, Claude looks up the titles, authors, DOIs, ISBNs, links and quotes in it:

- papers at Crossref (api.crossref.org) and DataCite (api.datacite.org)
- books at Open Library (openlibrary.org)
- archived pages at the Wayback Machine (archive.org)
- the web pages your draft links to
- quotes without a link through Claude's web search

The maintainer of this plugin receives nothing. Don't use it on confidential text, because those lookups go to public services. See the [privacy policy](https://github.com/MuhammadAiez/shiphip/blob/main/docs/PRIVACY.md).

## More thorough checking

[shiphip](https://github.com/MuhammadAiez/shiphip) is also a separate, optional program that runs on your own computer. It compares quotes by exact text matching, looks inside scanned books and shows which words differ. If you have connected it, this skill uses it. The skill works without it.

## Help

Questions and problems: [GitHub issues](https://github.com/MuhammadAiez/shiphip/issues).

MIT license. An independent project, not affiliated with Crossref, DataCite, Open Library or the Internet Archive.
