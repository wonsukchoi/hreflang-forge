# Changelog

All notable changes to this project are documented here. Format loosely
follows [Keep a Changelog](https://keepachangelog.com/).

## [1.5.0] — 2027-01-01

### Added
- App Router projects that name their locale folder `[lang]`, `[language]`
  or `[lng]` now work the same as `[locale]`. Before, every route under
  such a folder was skipped as an unresolved dynamic route, and the sitemap
  came out empty. Applies only when locales are detected.

## [1.4.0] — 2026-07-16

### Added
- `-v`/`--version` prints the installed version.
- `--base-url` is now validated as a well-formed `http://`/`https://` URL
  before anything runs, instead of silently producing a garbage sitemap
  on typos.
- A stderr warning if a generated sitemap file exceeds sitemaps.org's
  50MB-per-file limit (separate from the 50,000-URL `--chunk-size` cap;
  a file can stay under the URL count and still be oversized if URLs or
  hreflang alternate lists are unusually long).

## [1.3.0] — 2026-07-16

### Fixed
- Domain-based i18n (`next.config.js`'s `i18n.domains: [{ domain,
  defaultLocale, locales? }]`) previously fell back to path-prefixing on a
  single domain — wrong for sites where each locale is actually served
  from its own hostname (e.g. `example.de` instead of
  `example.com/de`). Now each locale is assigned to exactly one domain
  (a domain that explicitly restricts `locales` claiming it wins, then
  whichever domain has it as its own `defaultLocale`, then the first
  unrestricted domain as a catch-all), with correct per-domain hreflang
  alternates and no duplicate URLs across domains.

## [1.2.1] — 2026-07-16

### Fixed
- Added `repository`/`homepage`/`bugs` fields to `package.json` — required
  for `npm publish --provenance` to validate (the registry cross-checks
  the provenance attestation's repo URL against `package.json`).

## [1.2.0] — 2026-07-16

### Added
- Detect `basePath` and `trailingSlash` from `next.config.js` and apply
  them to every generated URL — including hreflang alternates,
  sitemap-index entries, and the `robots.txt` `Sitemap:` line.
- `SECURITY.md`, `CHANGELOG.md`.
- CI workflow that publishes to npm with `--provenance` when a GitHub
  release is published.

## [1.1.0] — 2026-07-16

### Added
- Detect i18n locales from next-intl's `routing.ts`/`defineRouting()`
  convention, and directly from `middleware.ts`'s
  `createMiddleware({ locales: [...] })`, for setups with no separate
  i18n config file.

## [1.0.1] — 2026-07-16

### Fixed
- `next.config.js` i18n block detection used a non-greedy regex that
  stopped at the first `}`, breaking on configs with a nested `domains:
  [{...}]` array. Replaced with a brace-balanced block extractor.
- Optional catch-all routes (`[[...slug]]`) resolving to an empty param
  value produced a trailing-slash URL (`/shop/`) instead of the clean
  base path (`/shop`).

## [1.0.0] — 2026-07-16

Initial release.

### Added
- Route detection for both App Router (`app/`, `src/app/`) and Pages
  Router (`pages/`, `src/pages/`), including route groups, parallel
  routes, and catch-all segments.
- i18n locale detection: legacy `next.config.js` `i18n` block,
  `next-intl`-style config files, and locale-named folders under
  `messages/`/`locales/`.
- `[locale]` App Router segment substitution, and prefix-based locale
  routing for Pages Router / non-`[locale]` App Router projects.
- `--params <file.json>` to expand dynamic routes (`[slug]`,
  `[...slug]`) from a data file.
- `--priority`, `--lastmod`, `--changefreq`.
- `--exclude <glob>` URL filtering.
- Sitemap chunking + sitemap index generation past a configurable
  `--chunk-size` (default 50,000, the sitemaps.org limit).
- `--robots-txt` to keep a `Sitemap:` line in sync, idempotently.
- `--dry-run`.
- Zero runtime dependencies, single file (`bin/hreflang-forge.js`).
- GitHub Action (`action.yml`) wrapping the CLI, published to the GitHub
  Marketplace.
- Zero-dependency test suite (`npm test`) and CI on Node 18/20/22.

[1.5.0]: https://github.com/wonsukchoi/hreflang-forge/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/wonsukchoi/hreflang-forge/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/wonsukchoi/hreflang-forge/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/wonsukchoi/hreflang-forge/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/wonsukchoi/hreflang-forge/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/wonsukchoi/hreflang-forge/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/wonsukchoi/hreflang-forge/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/wonsukchoi/hreflang-forge/releases/tag/v1.0.0
