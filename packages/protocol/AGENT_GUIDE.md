# @mirafive/protocol: guide for coding agents

What this version of `@mirafive/protocol` is for: the MIRA FIVE wire format (what `POST /v1/batch`
accepts and answers) and the helpers every MIRA FIVE SDK shares. It is no SDK and sends nothing.
An app installs an SDK instead (`@mirafive/web`, `@mirafive/node` or a framework package), and
that SDK depends on this one. Reach for this package to check what a custom sender emits, for
example an SDK in another language or a hand-written client. Every export is in this package's
`README.md`.

**Setup, in this order**

1. **Install:** only for a custom sender or its tests, `npm install @mirafive/protocol`, with the
   project's own package manager. Anything that is a normal app needs an SDK, not this package.
2. **Keys:** a public key (`mira_pk_…`) belongs in browsers and apps, a secret key (`mira_sk_…`)
   only on a server, in its environment as `MIRAFIVE_SECRET_KEY`. The person puts it there: never
   ask for it in a conversation, and never write it into client code or the repository.
   `keyKind(key)` answers `"public"`, `"secret"` or `"unknown"`. A custom sender sends the secret
   key as `Authorization: Bearer <key>`.
3. **Browser:** none here. A browser sends with `@mirafive/web` or a framework package.
4. **Consent:** every event carries `consent`: `"not_applicable"` for a fact only the server
   knows, or `{ analytics, marketing }` with `"granted"`, `"denied"` or `"unknown"` for what a
   visitor did, as the site's consent banner recorded it. Without consent MIRA FIVE is cookieless
   and still counts, so never gate sending behind consent.
5. **Identify and events:** the types `WireEvent` and `WireBatch` describe an event and a batch.
   Ids are the app's own user ids, never an email. `uuidv7()` makes time-ordered event ids;
   `cleanProperties(value)` makes arbitrary values fit the wire.
6. **Event ids:** `await eventIdFor("order:123:paid")` makes a stable event id from your own key,
   the same in every SDK. `@mirafive/protocol/fixtures/event-ids.json` has test vectors for a port.
7. **Revenue:** the `Revenue` type is amount in integer minor units plus an ISO 4217 currency, and
   it is sent only from a server with a secret key.
8. **Check:** `validateBatch(batch)` and `validateEvent(event)` return every problem the ingest
   would reject, as a list of `{ path, message }`; an empty list means accepted. The same check
   runs on the command line: `npx @mirafive/protocol batches.json` (the `mirafive-validate` bin,
   a file or standard input, one batch or a list) prints `✓ … valid`, or the problems with exit
   code 1.
   `@mirafive/protocol/fixtures/batches/{valid,invalid}/*.json` are batches for a test suite.

**Rules**

- **Money** is sent only from the server: integer minor units plus an ISO 4217 currency
  (`amount: 1999, currency: "EUR"` is 19.99 EUR), never floats.
- **Count once:** give money an `entryId` from the payment provider (`stripe:in_123`), so the
  Stripe connector and retries do not double it. Give business events a stable id:
  `eventId: await eventIdFor("order:123:paid")`. The same key gives the same id in every SDK.
- **Personal data** never goes into event names or properties.
- **Never block on analytics:** a sender queues events and sends in the background, never throws
  into the host and never waits for the answer. Retry only what `retryable(status)` allows, with
  the same event ids.
- **Server events and visitors:** pass the browser's `mira.anonymousId` to the server and set it
  as `anonymous_id` on server events, so a purchase joins the visit and its source.
