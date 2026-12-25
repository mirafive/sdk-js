# Changelog

## 2.4.0 — 2026-12-25

### Added

- `useVariant` from `@mirafive/react`: the variant of an A/B test this visitor sees.

### Changed

- Requires `@mirafive/react` 2.3.0.

## 2.3.0 — 2026-12-23

### Added

- `useIdentify(null)` says that nobody is signed in, also after a sign-out that loaded a new page
  (`@mirafive/react` 2.2.0).

### Changed

- Requires `@mirafive/node` 2.6.0, which keeps events in an outage, and `@mirafive/react` 2.2.0.
- The README's checkout takes the amount and the user from the server's own order, and its erasure
  route erases only the person who is signed in. The old examples trusted the request: if you copied
  them, change your route.

### Fixed

- `@mirafive/next/server` failed in Pages Router API routes: the build passed, and each request was
  answered with 500 (`ERR_MODULE_NOT_FOUND`).
- `@mirafive/next/server` failed to load on React 18.

## 2.2.1 — 2026-11-30

### Added

- The package ships `AGENT_GUIDE.md`: the setup in order and the rules for AI coding assistants,
  for an agent that installs `@mirafive/next` in a project. The README's "For AI coding assistants"
  section is the same text.

## 2.2.0 — 2026-11-30

### Added

- `eventIdFor` and the `IdentifyOptions` type from `@mirafive/next`, for client components.
  `useIdentify(userId, traits, options)` takes `externalIds` (`@mirafive/react` 2.1.0).

### Changed

- `@mirafive/next/server` has a `browser` export condition: a browser bundle (webpack, Turbopack,
  Vite) that imports it gets a stub instead, without `@mirafive/node` and without any of the
  server client's code, which throws a clear error as soon as it loads. Until now the whole server
  client was bundled and threw only at runtime. Server bundles (`node`, `edge-light`, `workerd`,
  `react-server`) get the server client as before. `package.json` marks the stub as having side
  effects, so tree shaking keeps its error.
- Requires `@mirafive/react` 2.1.0: `<MiraProvider>` no longer starts the client while rendering.

### Fixed

- `mira()` schedules one `after()` flush per request while Server Components render (through
  React's `cache`), instead of one per call. Route Handlers, Server Actions and middleware still
  schedule one per call; a flush with nothing queued sends nothing.
- The server entry is built for Node (`target: "node"`), not for browsers.

## 2.1.1 — 2026-11-23

### Changed

- Requires `@mirafive/react` 2.0.3, and so `@mirafive/web` 2.1.1: every `$engagement` names
  the page view it measures, so its time counts for that page view's visit, also when a tab is
  shown again an hour later. No change to this package's API.

## 2.1.0 — 2026-11-10

### Added

- `mira().deletePerson(userId)`: erases one person (GDPR Art. 17) with the secret key and resolves with the proof. It is
  `@mirafive/node` 2.3.2's `deletePerson`, now documented here; `PersonErasure` and
  `DeletePersonOptions` are exported.

### Changed

- Requires `@mirafive/node` 2.3.2 (and so `@mirafive/protocol` 2.3.0).

## 2.0.1 — 2026-11-10

### Changed

- Requires `@mirafive/node` 2.2.1 and `@mirafive/react` 2.0.1 (was `^2.0.0`): `fee` and `tax` on
  `revenue()` are deprecated and no longer sent, and without analytics consent browser events no
  longer carry the locale.
- Built and checked with oxfmt 0.78 and oxlint 1.93. No change to the API.

## 2.0.0 — 2026-11-08

A rewrite for the current MIRA FIVE platform: consent tiers, the revenue ledger, touchpoints and
the `/v1/batch` wire format.

### Added

- a provider that reads `NEXT_PUBLIC_MIRAFIVE_KEY`; `mira()` on the server, flushed
  with `after()`; refuses to load the server entry in the browser.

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
