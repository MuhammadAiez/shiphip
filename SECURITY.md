# Security policy

## Reporting a problem

Please report security problems privately through GitHub's **Report a vulnerability** button on this repository's Security tab, not in a public issue. You should get a first answer within a week.

Useful details: the version (`npx shiphip --version`), the transport (stdio or HTTP), the tool call that shows the problem, and what an attacker gains.

## Scope

In scope: ways to make shiphip reach hosts other than archive.org, read files it shouldn't, leak personal data, bypass the HTTP token or Host/Origin checks, break the audit-log chain without detection, or get untrusted archive.org text past the sanitizer in a way that matters to an agent.

Out of scope: content on archive.org itself (report that to the Internet Archive), and prompt injection that the server already flags and marks as untrusted.

## Design

The security design is summarised in the README's "Security design" table.
