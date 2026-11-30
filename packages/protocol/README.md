# @mirafive/protocol

The MIRA FIVE wire format and the helpers every MIRA FIVE SDK shares: event and batch types,
limits, reserved names, `eventIdFor`, UUIDv7, property cleaning and retry rules. No
dependencies; runs in browsers, Node, Bun, Deno, workers and Convex.

The MIRA FIVE ingest checks its own schema against this package on every build, so what
`validateBatch` accepts is what the ingest accepts.

You rarely install it yourself: [`@mirafive/web`](https://github.com/mirafive/sdk-js/tree/main/packages/web) and
[`@mirafive/node`](https://github.com/mirafive/sdk-js/tree/main/packages/node) depend on it. Use it to build your own
integration, to validate batches, or to port MIRA FIVE to another language.

## Contents

| Export                                                                                                                                                 | What it is                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WireEvent`, `WireBatch`, `BatchResult`, `EventContext`, `Revenue`, `Consent`                                                                          | The types of what `POST /v1/batch` accepts and answers. They are checked against the ingest's own schema on every build, so they cannot drift.                                                                                                                                                                                             |
| `LIMITS`, `reservedEvents`, `externalIdTypes`, `revenueKinds`, `billingIntervals`, `touchpointKinds`, `touchpointChannels`, `retractReasons`           | The rules, as values.                                                                                                                                                                                                                                                                                                                      |
| `eventIdFor(key)`                                                                                                                                      | A stable event id from your own key: UUIDv8 from SHA-256. The same key gives the same id in every MIRA FIVE SDK and language.                                                                                                                                                                                                              |
| `uuidv7()`                                                                                                                                             | Time-ordered event ids.                                                                                                                                                                                                                                                                                                                    |
| `cleanProperties(value, maxKeys?)`, `cleanExternalIds(value)`, `cleanOrder(input)`, `cutText(text, max)`                                               | Make arbitrary values fit the wire: flatten objects to dot keys, keep usable external ids (`custom:<slug>` included), check an order's details, apply the limits.                                                                                                                                                                          |
| `retryable(status)`, `backoffMs(attempt, atLeastMs)`, `retryAfterMs(header)`                                                                           | The retry rules every SDK follows.                                                                                                                                                                                                                                                                                                         |
| `keyKind(key)`                                                                                                                                         | `"public"` (`mira_pk_…`), `"secret"` (`mira_sk_…`) or `"unknown"`.                                                                                                                                                                                                                                                                         |
| `redactPii(text, blank?)`, `piiKinds`                                                                                                                  | The PII guard of the MIRA FIVE ingest: blanks emails, IBANs (in any case, with their country's length and check digits), phone numbers and payment card numbers (Luhn-checked, with a card network's prefix and length) in text and counts them per kind. Linear in the text's length on any input, so it can run on every text of a page. |
| `BatchAnswer`, `readReplayAnswer(body)`, `ChunkQuery`, `replayChunkUrl`, `replayWithdrawUrl`, `REPLAY_LIMITS`, `matchesPage(pattern, path)`, `isTabId` | Session recording: the `replay` field of a batch answer, the chunk and withdrawal routes (one stream per tab), their limits and the page patterns a project sets.                                                                                                                                                                          |
| `signalEvents`, `readSignalsAnswer(body)`, `SIGNAL_RULES`, `SIGNAL_LIMITS`, `SIGNAL_TIER`                                                              | Behavior signals: the reserved events of rage and dead clicks, abandoned forms, errors and slow pages, the `signals` field of a batch answer with the definitions' numbers, and the caps.                                                                                                                                                  |
| `validateBatch(batch)`, `validateEvent(event)`                                                                                                         | Every problem the ingest would reject, as `{ path, message }`; an empty list means accepted. No dependencies.                                                                                                                                                                                                                              |
| `mirafive-validate` (`npx @mirafive/protocol batches.json`)                                                                                            | The same check on the command line, for SDKs in other languages and CI: one batch or a list, from a file or standard input; exits 1 on a problem.                                                                                                                                                                                          |
| `@mirafive/protocol/batch.schema.json`                                                                                                                 | JSON Schema (2020-12) of a batch, generated from the ingest's schema.                                                                                                                                                                                                                                                                      |
| `@mirafive/protocol/fixtures/event-ids.json`                                                                                                           | `eventIdFor` test vectors for SDKs in other languages.                                                                                                                                                                                                                                                                                     |
| `@mirafive/protocol/fixtures/batches/{valid,invalid}/*.json`                                                                                           | Batches the ingest accepts and rejects, for SDK test suites.                                                                                                                                                                                                                                                                               |
| `@mirafive/protocol/fixtures/{properties,external-ids,order,ids}.json`                                                                                 | What every SDK must make of the same input: `{ name, input, output }` cases for `cleanProperties`, `cleanExternalIds` and `cleanOrder`, and the id rules of events and `deletePerson`.                                                                                                                                                     |

## The wire in one request

```sh
curl https://events.mirafive.io/v1/batch \
  -H "Authorization: Bearer $MIRAFIVE_SECRET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"events":[{"event_id":"0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b7c","type":"track","event":"report_exported","user_id":"user_42","consent":"not_applicable"}]}'
```

The answer is `{ "accepted": 1, "duplicates": 0, "rejected": [] }`. Events are checked one by
one, so a bad event never sinks the batch; resend a batch with the same `event_id`s and it counts
once.

## Erasing a person (GDPR Art. 17)

A server erases one person with its secret key, with the same effect as the dashboard's People
page:

```sh
curl -X DELETE https://events.mirafive.io/v1/persons/user_42 \
  -H "Authorization: Bearer $MIRAFIVE_SECRET_KEY"
```

The answer (`PersonErasure`) is the proof: `{ "request_id": "…", "deleted": { "events": 12, … },
"revenue_kept": 1, "completed_at": "…" }`. Revenue stays in the totals, without the person. Erasing
a person nothing is stored about succeeds with zero rows, so a retry is always safe. Events that
name the person afterwards are refused for 30 days (`rejected` reason starting with `erased:`).
A public key gets `403 secret_key_required`. `personErasurePath(userId)` builds the path.

## For AI coding assistants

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
