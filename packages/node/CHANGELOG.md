# Changelog

## 2.6.0 — 2026-12-23

### Added

- `mira.pending`: how many events still wait. After `await mira.flush()`, a payment webhook can answer
  with an error while it is not 0, and the provider sends the webhook again.
- The error code `unavailable` for events that are kept and go later. `dropped` now always means lost.
- `timestamp` and a subscription's period take epoch seconds, as Stripe's `created` has them.

### Changed

- A batch that cannot be delivered is kept, not dropped. It goes first once the network has been left
  alone for 30 s, with the same event ids, until the ingest takes it or the process ends. Up to 10,000
  events wait; beyond that the oldest go, revenue last, in one report. `shutdown()` tries once more and
  reports what is left as `dropped`.
- Batches are split by size as well as by number.
- A list of objects in properties or traits is reported (`invalid_input`) instead of being left out
  without a word.
- Requires `@mirafive/protocol` 2.9.0.

### Fixed

- Orders were lost in short outages: with the ingest down for 10 s, three of four clients that had one
  order each lost it, with 20 s all of them.
- `new Mira()` at module level stopped a Cloudflare Worker from starting ("Disallowed operation called
  within global scope").
- On Cloudflare Workers, a request that ended without `waitUntil` left a flush that never finished, and
  no later flush sent anything. The next one now takes over.
- A batch over 512 KiB was refused whole. A revenue event too large on its own now goes without its
  lines and properties; any other one is refused before it is sent.
- Epoch seconds as `timestamp` put an event into January 1970.

## 2.5.1

### Added

- The package ships `AGENT_GUIDE.md`: the setup in order and the rules for AI coding assistants,
  for an agent that installs `@mirafive/node` in a project. The README's "For AI coding assistants"
  section is the same text.

## 2.5.0

### Added

- Order details on `revenue()`: `tax`, `shipping`, `discount` and `items` (`product`, `variant`,
  `quantity`, `price`), checked exactly as the ingest checks them. A broken detail is reported
  and the order details are dropped; the money is still sent. `tax` is no longer deprecated: it
  is the tax included in `amount`. `fee` stays deprecated.
- Custom external ids on `identify()`: `custom:` and a lowercase slug (`custom:hubspot`), at most
  10 per event. External ids that are dropped are reported.
- `mira.with({ userId, anonymousId, consent, context })`: a client that fills in these values
  for every event, sharing the queue and the delivery. `retract()` takes none of them: a
  withdrawal names an event, not a person.
- `flushDeadlineMs` (default 30 s): what one flush may spend on a failing batch. A batch given up
  leaves the network alone for 30 s; the other events wait in the queue meanwhile, and
  `shutdown()` reports those still waiting as `dropped`.
- `maxRetryAfterMs` (default 30 s): a longer `Retry-After` is not waited for; the batch is
  reported instead, and `deletePerson` throws its retryable error at once.
- `$non_interaction` on typed events: `properties` of `TrackInput` take it for every event of an
  `EventMap`, also one declared without properties.
- `context.app.namespace`, and the types `ContextInput`, `Scope`, `Fetch`, `TrackProperties`,
  `NonInteraction`, `ExternalIds`, `CustomIdType` and `OrderItem`.

### Changed

- Requires `@mirafive/protocol` 2.8.0.
- `userId`, `anonymousId`, `groupId`, `entryId`, `refundOf`, `product` and `subscription.id` over
  200 characters refuse the event instead of being cut: the ingest refuses them too, and a cut id
  is someone else's. Event names with control characters, amounts over 10^15, an unknown
  `entryKind` or `subscription.interval` and a `subscription.intervalCount` outside 1 to 36 are
  reported instead of being sent and rejected.
- Context strings are cut to the ingest's limits (`userAgent` 1024, `page.url` and `referrer`
  4096, `title` and `app.*` 2048, `locale` 35, `timezone` 64); an IP address over 45 characters
  is dropped and reported.
- `fetch` takes any `(url, init) => Promise<Response>`, and the global `fetch` is looked up on
  every request instead of being bound when the client is made.

### Fixed

- `flushAt: NaN` no longer makes `flush()` loop forever, and `maxRetries: NaN` no longer retries
  forever: an option that is not a finite number falls back to its default.
- `touchpoint()` keeps its own fields within the 64 properties, so the ingest never rejects it for
  too many properties. Its fields are trimmed and cut to the ingest's limits, and an unknown
  `channel` is reported.
- During an outage, batches no longer retry one after another for minutes each: the first batch
  given up opens a 30 s pause.

## 2.4.0

### Added

- `retract(eventId, reason?)` withdraws an event sent before, as `$retract`: a lead your CRM
  deleted or marked as spam. Every report then reads as if the event was never sent. `reason` is a
  `RetractReason` (`duplicate`, `spam`, `test`, `other`), exported as a type. A malformed id or an
  unknown reason is reported to `onError` (`invalid_input`) and nothing is sent. Only a secret key
  may send it, which is the only key this SDK takes.

### Changed

- Needs `@mirafive/protocol` 2.7.0 or later.

## 2.3.2 — 2026-11-10

### Fixed

- `deletePerson` refuses the user ids `.` and `..`, which URL clients fold out of a path, so a
  request can never miss the person it names.

## 2.3.1 — 2026-11-10

### Fixed

- `deletePerson` sends the user id exactly as given: it no longer trims it, so an id with
  surrounding spaces erases that person and no other. Empty ids and ids over 200 characters are
  still refused.
- `deletePerson` keeps the user id out of its error messages, so it stays out of your logs.

## 2.3.0 — 2026-11-10

### Added

- `deletePerson(userId)`: erases one person (GDPR Art. 17) with the secret key and resolves with
  the proof (`request_id`, rows `deleted` per table). Synchronous: it throws a `MiraError`
  instead of queueing. New error codes `rate_limited` and `unavailable`, and `MiraError.retryable`.
  Idempotent, so retrying is safe.

### Changed

- Requires `@mirafive/protocol` 2.3.0.

## 2.2.1 — 2026-11-10

### Changed

- Requires `@mirafive/protocol` 2.2.1.
- Built and checked with oxfmt 0.78 and oxlint 1.93. No change to the API.

## 2.2.0 — 2026-11-09

### Deprecated

- `fee` and `tax` on `revenue()`. MIRA FIVE counts revenue as the customer paid it, VAT
  included, so they are no longer sent or checked. Passing them still compiles and does nothing;
  they are removed in 3.0.0.

### Changed

- Requires `@mirafive/protocol` 2.2.0.

## 2.1.1 — 2026-11-08

### Removed

- `dealStage` and `dealLost` from 2.1.0. A project's funnel maps its own events to stages on
  the MIRA FIVE server (Settings → Funnel): send the events your system already has. 2.1.0 is
  deprecated; nothing else changed.

## 2.1.0 — 2026-11-08 (deprecated)

- Added `dealStage` and `dealLost`; removed again in 2.1.1.

## 2.0.0 — 2026-11-08

A rewrite for the current MIRA FIVE platform: consent tiers, the revenue ledger, touchpoints and
the `/v1/batch` wire format.

### Added

- `revenue()` with subscriptions, refunds, fees and tax; `touchpoint()`; `identify`
  external ids (Stripe, RevenueCat, Shopify, Shopware); `eventIdFor`; batch sequence numbers;
  reads `MIRAFIVE_SECRET_KEY`; refuses public keys; `MiraError.code`; `enabled: false`; typed
  event maps; `await using`.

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
