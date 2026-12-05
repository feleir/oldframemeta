# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues or
pull requests.

Instead, report them privately using either of these channels:

1. **GitHub Private Vulnerability Reporting** — open the repository's **Security**
   tab and select **Report a vulnerability**.
2. **Site contact channel** — send a private message through the contact form on
   <https://oldframemeta.com/about>.

Please include enough detail to reproduce the issue (affected URL/route or file,
steps or proof of concept, and potential impact). We will acknowledge receipt
promptly and coordinate disclosure once a fix is deployed.

## Scope

### In scope

- The Next.js web application (`web/`), including route handlers (`/api/*`),
  response headers / CSP, page-cache isolation, rate limiting, and origin-lock
  checks.
- Serving SQLite sync integrity (`web/lib/meta-sync.ts`) and build/export
  pipelines (`scraper/metasql.py`, `scraper/public_export.py`).
- Accidental exposure of secrets, credentials, or player PII in repository
  commits or public dataset exports.

### Out of scope

- Vulnerabilities in third-party upstream data sources (`tcdecks.net`,
  `mtgtop8.com`, `mtgo.com`, `topdeck.gg`, `scryfall.com`, `cardmarket.com`).
- Automated load testing, scraping, or denial-of-service attacks against the
  production site (`oldframemeta.com`).
- Data stored solely in a visitor's own browser `localStorage` (`/build` saved
  decks and owned cards — the site has no user accounts or server-side user
  storage).

## Architecture & Hardening Details

For details on how the site defends itself — including Cloudflare origin lock,
client-IP handling, read-only SQLite + SigV4/SHA-256 sync verification, page
cache isolation rules, Content Security Policy, and API/form rate limits — see
[`docs/SECURITY.md`](docs/SECURITY.md).
