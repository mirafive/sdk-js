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
  function erases only the person who is signed in. The old examples trusted the request: if you
  copied them, change your function.

### Fixed

- Two middlewares that differ only in `flushDeadlineMs` or `maxRetryAfterMs` shared one client with the
  settings of the first.

## 2.2.1 — 2026-11-30

### Added

- The package ships `AGENT_GUIDE.md`: the setup in order and the rules for AI coding assistants,
  for an agent that installs `@mirafive/tanstack` in a project. The README's "For AI coding assistants"
  section is the same text.

## 2.2.0 — 2026-11-30

### Added

- `<MiraProvider>` reads `VITE_MIRAFIVE_KEY` (and `VITE_MIRAFIVE_HOST`) when `publicKey` (or
  `host`) is not passed, like `@mirafive/next` reads `NEXT_PUBLIC_MIRAFIVE_KEY`.
- `@mirafive/tanstack` exports `eventIdFor` and the `IdentifyOptions` type;
  `useIdentify(userId, traits, options)` takes `externalIds` (`@mirafive/react` 2.1.0).
- `@mirafive/tanstack/start` exports `eventIdFor`, `MiraError` and the input types of the server
  client (`TrackInput`, `IdentifyInput`, `GroupInput`, `RevenueInput`, `TouchpointInput`,
  `EventMap`).

### Changed

- The middleware no longer flushes on every request, which sent one small batch per request and
  defeated batching. With `waitUntil` (serverless platforms) a request flushes once it is done,
  only when its handler used `context.mira`, and hands the delivery to `waitUntil`. Without
  `waitUntil` (a long-running server) events go in batches by `flushAt` and `flushIntervalMs`. On
  a serverless platform, pass `waitUntil`: without it, nothing kept the platform running for the
  delivery before either.
- Requires `@mirafive/react` 2.1.0: `<MiraProvider>` no longer starts the client while rendering.

### Fixed

- Requests share a server client only when all its settings match (`secretKey`, `host`, `enabled`,
  `flushAt`, `flushIntervalMs`, `maxRetries`, `timeoutMs`); until now only the key and host
  counted, so `enabled: false` or other limits on a second middleware were ignored. `onError` and
  `fetch` are those of the first middleware with these settings.

## 2.1.1 — 2026-11-23

### Changed

- Requires `@mirafive/react` 2.0.3, and so `@mirafive/web` 2.1.1: every `$engagement` names
  the page view it measures, so its time counts for that page view's visit, also when a tab is
  shown again an hour later. No change to this package's API.

## 2.1.0 — 2026-11-10

### Added

- `context.mira.deletePerson(userId)`: erases one person (GDPR Art. 17) with the secret key and resolves with the proof. It is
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

- the provider and `miraMiddleware()` with `context.mira` and `waitUntil`.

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
