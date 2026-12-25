# Changelog

## 2.3.0 — 2026-12-26

### Added

- A/B tests, on `mira` from `@mirafive/astro/client`: `await mira.variant("hero-video")` answers which
  variant this visitor sees, and `mira.exposed("hero-video")` reports that the person sees it.

### Changed

- Requires `@mirafive/web` 2.9.0.

## 2.2.0 — 2026-12-23

### Added

- Everything new in `@mirafive/web` 2.8.0, on `mira` from `@mirafive/astro/client`:
  `mira.identify(null)` on pages where nobody is signed in, and
  `mira.track(name, properties, { eventId })`.

### Changed

- Requires `@mirafive/web` 2.8.0.

## 2.1.1 — 2026-11-30

### Added

- The package ships `AGENT_GUIDE.md`: the setup in order and the rules for AI coding assistants,
  for an agent that installs `@mirafive/astro` in a project. The README's "For AI coding assistants"
  section is the same text.

## 2.1.0 — 2026-11-30

### Added

- With `<ClientRouter />` (`<ViewTransitions />` before Astro 5), each navigation's pageview comes
  from `astro:page-load`, once the new page is shown, instead of from the browser's history: one
  pageview per navigation to another page, none extra for the first load.
- The integration takes every option of `@mirafive/web` that fits into a page's settings, from its
  own types, so new ones arrive with it: `consent: "shopify"`, `autocapture: { signals }` and more.
  Options that are code (`adapters`, `onAnonymousId`) cannot be written into a page: the types
  leave them out, and a plain JavaScript config that passes them gets a warning at build time.
- `@mirafive/astro/client` exports `start`, which the integration's script calls, `eventIdFor`, and
  the `IdentifyOptions` and `MiraOptions` types.

### Changed

- On by default under `astro dev`, like every other MIRA FIVE SDK, so the first events of a new
  setup arrive from the dev server. `dev: false` keeps local work out of your numbers.
- Requires `@mirafive/web` 2.2.0 (for `consent: "shopify"`).

### Fixed

- `mira` from `@mirafive/astro/client`, imported in code that runs during server rendering, is a
  stand-in that keeps nothing; it used to keep every call made on the server in memory.

## 2.0.3 — 2026-11-23

### Changed

- Requires `@mirafive/web` 2.1.1: every `$engagement` names the page view it measures, so its time
  counts for that page view's visit, also when a tab is shown again an hour later. No change to
  this package's API.

## 2.0.2 — 2026-11-10

### Changed

- Requires `@mirafive/web` 2.0.3, which requires `@mirafive/protocol` 2.3.0. No change to the API:
  erasing a person needs the secret key, so it is a server SDK method and not part of the browser
  SDKs.

## 2.0.1 — 2026-11-10

### Changed

- Requires `@mirafive/web` 2.0.2 (was `^2.0.0`), so an install gets the browser SDK's 2.0.1 fix:
  without analytics consent, events no longer carry the browser's locale.
- Built and checked with oxfmt 0.78 and oxlint 1.93. No change to the API.

## 2.0.0 — 2026-11-08

A rewrite for the current MIRA FIVE platform: consent tiers, the revenue ledger, touchpoints and
the `/v1/batch` wire format.

### Added

- an integration that bundles the SDK on every page, off under `astro dev` unless
  asked, and `@mirafive/astro/client` for your scripts.

### Migrating from 1.x

- **Keys:** projects have a public key (`mira_pk_…`, browser and apps) and a secret key
  (`mira_sk_…`, servers). `mf_…` website and secret keys are gone. Every SDK refuses the wrong
  kind of key with a clear message.
- **Host:** `https://events.mirafive.io` (was `collect.mirafive.io`).
- **Environment:** `MIRAFIVE_SECRET_KEY` and `MIRAFIVE_HOST` on servers; the public key as
  `NEXT_PUBLIC_MIRAFIVE_KEY`, `VITE_MIRAFIVE_KEY`, `PUBLIC_MIRAFIVE_KEY` (Astro),
  `NUXT_PUBLIC_MIRAFIVE_KEY` or `MIRAFIVE_PUBLIC_KEY` (PHP templates).
- **Consent:** there are no modes any more. The browser SDK follows the site's consent banner
  (`consent: "auto"`) and collects what each tier allows: cookieless without consent, an
  anonymous id with analytics consent, a user with `identify`. Server events carry the consent
  they were collected under (default `not_applicable`).
- **Revenue:** `revenue()` on the server SDKs, in integer minor units with an ISO currency,
  `entryId` (replaces `payment_id`), `entryKind`, fees, tax, refunds and subscriptions. Revenue
  properties on plain events are no longer read.
