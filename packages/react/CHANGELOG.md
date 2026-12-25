# Changelog

## 2.3.0 — 2026-12-25

### Added

- `useVariant("hero-video")`: the variant of an A/B test this visitor sees, `undefined` while it is being
  drawn. It reports by itself that the person sees it.

### Changed

- Requires `@mirafive/web` 2.9.0.

## 2.2.0 — 2026-12-23

### Added

- `useIdentify(null)` says that nobody is signed in: a person whom an earlier page named is forgotten,
  so a sign-out that loads a new page counts too. `undefined` means that your app does not know yet and
  does nothing, as before.
- The `TrackOptions` type: `useMira().track(name, properties, { eventId })`.

### Changed

- Requires `@mirafive/web` 2.8.0.

## 2.1.1 — 2026-11-30

### Added

- The package ships `AGENT_GUIDE.md`: the setup in order and the rules for AI coding assistants,
  for an agent that installs `@mirafive/react` in a project. The README's "For AI coding assistants"
  section is the same text.

## 2.1.0 — 2026-11-30

### Added

- `useIdentify(userId, traits, options)` takes `@mirafive/web`'s identify options, so
  `externalIds` (Stripe, RevenueCat, Shopify, Shopware) link the person's money to this user.
- `eventIdFor` is exported, for stable event ids without importing `@mirafive/web`.
- `useTrackOnMount` accepts `$non_interaction: true` with typed events, like `track`.

### Fixed

- `<MiraProvider>` no longer starts the client while rendering. Render hands out the page's one
  client, not yet started; an effect starts it with the provider's options. Rendering is free of
  side effects under StrictMode, concurrent rendering and hydration, and nothing is lost: calls
  made before the start (also by children's effects, which run first) are kept and replayed. A
  provider without `publicKey` warns from its effect and hands out the stand-in.
- `sharedMira(options)` is documented as what it always was: it starts the client, so call it
  from an effect or an event handler, not during render.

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

- `MiraProvider`, `useMira`, `useIdentify`, `useTrackOnMount`; SSR- and
  StrictMode-safe.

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
