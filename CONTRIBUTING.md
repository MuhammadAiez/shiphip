# Contributing

Thanks for helping. shiphip is small on purpose: read-only, polite to archive.org, and safe with untrusted text.

## Setup

```bash
git clone https://github.com/MuhammadAiez/shiphip.git
cd shiphip
npm ci
npm test          # builds, then runs the offline suite against a fake archive.org
npm run smoke     # optional: live check against archive.org
npm run inspect   # try tools in the MCP Inspector
```

## Ground rules

- **Read-only.** No tool may upload, edit or delete anything on archive.org.
- **Polite.** All requests go through `IAClient` (`src/http.ts`), which enforces the allowlist, rate limit, backoff and cache. Never call `fetch` directly.
- **Untrusted text stays data.** Anything from archive.org goes through `cleanText` or `cleanBody` and comes back inside `untrustedEnvelope`.
- **Validate every argument** with a zod schema in `src/validate.ts` or the tool definition.
- **Tests first.** Add the response shape to `src/test/fixtures.ts` and a test to `src/test/all.test.ts`. Check new API shapes live and note the date in the README's API notes.

## Pull requests

Describe what a user sees before and after, keep changes focused, and update the README when a tool, setting or command changes.
