# Changelog

## 2.4.0 — 2026-12-25

### Added

- `useVariant` is imported by itself: the variant of an A/B test this visitor sees.

### Changed

- Requires `@mirafive/vue` 2.3.0 and `@mirafive/web` 2.9.0.

## 2.3.0 — 2026-12-23

### Added

- `handoffLinks` in the module options, as in `@mirafive/web`.
- `useIdentify` takes `null` for nobody is signed in, also after a sign-out that loaded a new page
  (`@mirafive/vue` 2.2.0).

### Changed

- Requires `@mirafive/node` 2.6.0, which keeps events in an outage, `@mirafive/vue` 2.2.0 and
  `@mirafive/web` 2.8.0.
- The README's checkout takes the amount and the user from the server's own order, and its erasure
  route erases only the person who is signed in. The old examples trusted the request: if you copied
  them, change your route.

## 2.2.1 — 2026-11-30

### Added

- The package ships `AGENT_GUIDE.md`: the setup in order and the rules for AI coding assistants,
  for an agent that installs `@mirafive/nuxt` in a project. The README's "For AI coding assistants"
  section is the same text.

## 2.2.0 — 2026-11-30

### Added

- `consent: "shopify"` in the module options, for a Shopify storefront (`@mirafive/web` 2.2.0).
  The module's browser options are now `@mirafive/web`'s own types, so they follow it.
- Auto-imports: `useTrackOnMount` and `eventIdFor` in the app (`@mirafive/vue` 2.1.0), and
  `eventIdFor` and `MiraError` in server routes. `@mirafive/nuxt/runtime/server.js` exports
  `eventIdFor` and `MiraError`; `@mirafive/nuxt` exports the server client's input types
  (`TrackInput`, `IdentifyInput`, `RevenueInput` and more), so an app needs no direct
  `@mirafive/node` dependency for them.
- `useIdentify(userId, traits, options)` takes `externalIds` (`@mirafive/vue` 2.1.0).

### Fixed

- A secret key (`mira_sk_…`) in `runtimeConfig.public.mirafive.key` stops the build too, not only
  one in `mirafive.key`: that config ships to every browser. Set at runtime
  (`NUXT_PUBLIC_MIRAFIVE_KEY`), the server logs an error at startup and blanks the key in each
  request's copy of the runtime config, so pages never carry it and the browser SDK stays off.
- The runtime files are built into `dist/runtime`, the folder Nitro inlines, including the chunk
  the server files share: it was built next to it, outside the inlined folder.
- The browser plugin and its composables are built for browsers (`target: "browser"`), the module
  and the server files for Node.

## 2.1.1 — 2026-11-23

### Changed

- Requires `@mirafive/vue` 2.0.3 and `@mirafive/web` 2.1.1 directly, and so `@mirafive/web` 2.1.1: every `$engagement` names
  the page view it measures, so its time counts for that page view's visit, also when a tab is
  shown again an hour later. No change to this package's API.

## 2.1.0 — 2026-11-10

### Added

- `useServerMira(event).deletePerson(userId)`: erases one person (GDPR Art. 17) with the secret key and resolves with the proof. It is
  `@mirafive/node` 2.3.2's `deletePerson`, now documented here; `PersonErasure` and
  `DeletePersonOptions` are exported.

### Changed

- Requires `@mirafive/node` 2.3.2 (and so `@mirafive/protocol` 2.3.0).

## 2.0.1 — 2026-11-10

### Changed

- Requires `@mirafive/node` 2.2.1, `@mirafive/vue` 2.0.1 and `@mirafive/web` 2.0.2 (was
  `^2.0.0`): `fee` and `tax` on `revenue()` are deprecated and no longer sent, and without
  analytics consent browser events no longer carry the locale.
- Built and checked with oxfmt 0.78 and oxlint 1.93. No change to the API.

## 2.0.0 — 2026-11-08

A rewrite for the current MIRA FIVE platform: consent tiers, the revenue ledger, touchpoints and
the `/v1/batch` wire format.

### Added

- a module without `@nuxt/kit`; runtime config, auto-imported `useMira`,
  `useIdentify` and `useServerMira(event)`, flushed after the response.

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
