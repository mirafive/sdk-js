# @mirafive/node

The MIRA FIVE server SDK for Node 20+, Bun, Deno, Cloudflare Workers, Vercel and other edge
runtimes. It uses only `fetch`, Web Crypto and `AbortSignal.timeout`, and has no dependencies
besides `@mirafive/protocol`.

Use it for what only your server knows: revenue (the server is the only place money may come
from), a paid invoice, a plan change, a survey answer from your CRM, and backfills. Batching,
retries and exactly-once event ids are built in, and [an outage loses nothing](#outages) while your
process lives. **The secret key stays on the server.**

Using a framework? [`@mirafive/next`](https://github.com/mirafive/sdk-js/tree/main/packages/next) (`after()`),
[`@mirafive/tanstack`](https://github.com/mirafive/sdk-js/tree/main/packages/tanstack) (middleware),
[`@mirafive/nuxt`](https://github.com/mirafive/sdk-js/tree/main/packages/nuxt) (`useServerMira`) and
[`@mirafive/convex`](https://github.com/mirafive/sdk-js/tree/main/packages/convex) (mutations) wrap this package.

## Install

```sh
npm install @mirafive/node   # or: bun add, pnpm add, yarn add
```

```sh
# .env — the project's secret key, from the MIRA FIVE dashboard
MIRAFIVE_SECRET_KEY=mira_sk_…
```

## Usage

```ts
import { Mira, eventIdFor } from "@mirafive/node";

// Reads MIRAFIVE_SECRET_KEY (and MIRAFIVE_HOST, if set). One client per process is enough.
await using mira = new Mira({
  onError: (error) => console.warn(error.code, error.message, error.eventIds),
});

mira.identify({
  userId: "user_42",
  traits: { email: "ada@example.com", plan: "pro" },
  // The same person in other systems, so connectors link their money to this user:
  externalIds: {
    stripe_customer: "cus_123", // also revenuecat_app_user, shopify_customer, shopware_customer
    "custom:hubspot": "12345", // up to 10 of your own: custom: and a lowercase slug
  },
});

mira.group({ groupId: "acme", userId: "user_42", traits: { name: "Acme GmbH", seats: 12 } });

mira.track({
  event: "report_exported",
  userId: "user_42",
  properties: { format: "csv" },
  context: { ip: request.ip, userAgent: request.headers["user-agent"] },
});

mira.revenue({
  userId: "user_42",
  amount: 1999, // minor units: 19.99 EUR
  currency: "EUR",
  entryId: "stripe:in_123", // the same money from the Stripe connector is counted once
  eventId: await eventIdFor("order:123:paid"),
});

// A touchpoint that is not a visit: the models credit it like one.
mira.touchpoint({
  kind: "survey", // also offline, code, custom
  userId: "user_42",
  source: "podcast", // or channel: "affiliate", "video", … (MIRA's channels)
  answer: "The Elternzeit podcast",
  eventId: await eventIdFor("survey:response_77"),
});

// Take an event back, e.g. a lead your CRM marked as spam: reports read as if it was never sent.
mira.retract(await eventIdFor("lead:81"), "spam"); // reason: duplicate, spam, test or other
// `await using` flushes when the scope ends. Without it, call `await mira.shutdown()`.
```

- **Touchpoints:** `touchpoint` sends `$touchpoint` for what leaves no visit: a survey answer
  ("How did you hear about us?"), an offline contact (a trade fair, a phone call), a redeemed
  discount or partner code (`code`), or anything you model yourself (`custom`). It needs a `userId`
  or `anonymousId` and a `channel` or a `source`; without a `channel`, `source`, `medium` and
  `campaign` decide it like the UTMs of a link, the project's channel rules included. More fields:
  `content` (the ad), `campaignId`, `adGroupId`, `adId`, `code`, `answer` (passes the PII guard)
  and `externalRef` (your record, `hubspot:123`). A browser or app may send `survey` only.
- **Withdrawing events:** `retract(eventId, reason?)` takes back any event by the `eventId` it was
  sent with, so give your events an `eventId` of your own (`eventIdFor("lead:81")`) when you send them.

Every `revenue` call becomes one entry in the project's revenue ledger, keyed by `entryId` (sent
twice, it counts once). `amount` is what the customer paid, VAT included. Subscriptions and
refunds are optional fields:

```ts
// A subscription payment (the first one and every renewal).
mira.revenue({
  userId: "user_42",
  amount: 999,
  currency: "EUR",
  entryId: "revenuecat:txn_1000000123",
  product: "premium_monthly",
  subscription: { id: "sub_42", interval: "month" }, // pays from now for one month
});

// An order with its details: tax and shipping included in amount, the discount already taken off.
mira.revenue({
  userId: "user_42",
  amount: 4900,
  currency: "EUR",
  entryId: "shop:order_123",
  tax: 782,
  shipping: 490,
  discount: 500,
  items: [
    { product: "SKU-1", variant: "gift", quantity: 2, price: 2455 }, // price of one, tax included
    { product: "SKU-2", price: 0 },
  ],
});

// A refund takes the money back, and the credit of the channels that earned it.
mira.revenue({
  userId: "user_42",
  amount: -999,
  currency: "EUR",
  entryKind: "refund",
  entryId: "revenuecat:txn_1000000123:refund",
  refundOf: "revenuecat:txn_1000000123",
});
```

- **`entryKind`:** `charge` (one-time, the default), `subscription_payment` (the default with
  `subscription`), `refund` (the default for a negative amount), `dispute` and `dispute_won`.
- **Order details:** `tax`, `shipping` and `discount` in minor units, and up to 100 `items`
  (`product`, `variant`, `quantity`, `price`). A broken detail is reported and the order details
  are dropped; the money is still sent.
- **MRR** comes from subscription payments and the period each pays for (`interval`, `intervalCount`, or `periodStart` and `periodEnd`).
- **Attribution:** a subscription payment inherits the credits of the person's acquisition (their
  first conversion, sign-up, trial or first purchase, set per project), a refund those of the
  money it takes back.

- **`track`, `identify`, `group`, `revenue`, `touchpoint` and `retract` never throw.** Problems go to `onError` as a `MiraError` with
  `status` and the affected `eventIds`.
- **Batching:** a request goes out when `flushAt` events are waiting or every `flushIntervalMs`.
  The timer does not keep the process alive; call `shutdown()` (or use `await using`) before exit.
- **Retries:** network errors, 5xx, 408 and 429 are retried up to `maxRetries` times with
  exponential backoff and jitter, honouring `retry-after` (seconds or a date) up to
  `maxRetryAfterMs`, always with the same event ids. Other 4xx answers are final. One flush spends
  at most `flushDeadlineMs` on a failing batch; then the batch [waits](#outages).
- **Size:** a request holds at most 512 KiB, so large batches are split. A revenue event that is too
  large on its own goes without its lines and properties; any other one is refused.
- **Sequence numbers:** every batch carries a random `stream` id per `Mira` instance and a `seq`
  from 1 (a retry keeps its number), so the server can count lost batches.
- **Limits:** ids (`userId`, `anonymousId`, `groupId`, `entryId`, `refundOf`, `product`,
  `subscription.id`) are sent exactly as given; one over 200 characters refuses the event instead
  of being cut, since a shorter id is someone else's. Context strings are cut to the ingest's
  limits, and a touchpoint's own fields always fit within the 64 properties.
- **Context:** besides `ip`, `userAgent` and `page`, `context` takes `app` (`name`, `version`,
  `build`, `namespace`), `locale`, `timezone` and `location` (`{ latitude, longitude }`, only one your app
  already has and only with analytics consent; MIRA rounds it to 2 decimals). An invalid location
  is dropped and reported; the event still goes out.
- **Once only:** pass `eventId` to report one fact from several places (browser and server, or a
  job that may run twice). `eventIdFor("order:123:paid")` makes a stable UUID from your own key.
- **Backfills:** `timestamp` accepts past dates: a `Date`, an ISO string, epoch milliseconds, or epoch
  seconds as Stripe's `created` has them. At most 10,000 events wait at once, so in a loop over more
  `await mira.flush()` every thousand.
- **Properties** are flat: nested objects become dot keys, and an object in a list
  (`items: [{ sku: "A" }]`) has no place in an event. It is left out and reported.
- **Revenue without `userId` and `anonymousId`** counts, but no channel can get the credit.
- **Consent:** defaults to `not_applicable` (server-only facts). For events that describe what a
  visitor did, pass what your banner recorded: `consent: { analytics: true, marketing: false }`.

## What is collected at each consent tier

| `consent` on the event                           | Tier    | What MIRA keeps                                                                               |
| ------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------- |
| `not_applicable` (default), no `userId`          | T1      | The event, `anonymous_id` if given, geo from `context.ip` (the IP is discarded)               |
| `not_applicable` with `userId`                   | T2      | Plus `user_id`, traits (PII traits encrypted at rest), revenue per person                     |
| `{ analytics: 'granted' }`                       | T1 / T2 | As above                                                                                      |
| `{ analytics: 'granted', marketing: 'granted' }` | T3      | Plus click ids, and later forwarding to ad platforms                                          |
| `{ analytics: 'denied' \| 'unknown' }`           | T0      | No `user_id`, `anonymous_id` or `session_id`: the event counts, but is not linked to a person |

## Options

| Option            | Default                                            | Meaning                                                                                   |
| ----------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `secretKey`       | `MIRAFIVE_SECRET_KEY`                              | The project's secret key (`mira_sk_…`). A public key is refused.                          |
| `host`            | `MIRAFIVE_HOST`, else `https://events.mirafive.io` | The ingest origin.                                                                        |
| `enabled`         | `true`                                             | `false` sends nothing and needs no key; input is still checked. For tests and local runs. |
| `flushAt`         | `50`                                               | Send when this many events wait (at most 100).                                            |
| `flushIntervalMs` | `2000`                                             | Send waiting events at least this often.                                                  |
| `maxRetries`      | `5`                                                | Retries per batch for network errors, 408, 429 and 5xx (at most 10).                      |
| `timeoutMs`       | `10000`                                            | Per request.                                                                              |
| `flushDeadlineMs` | `30000`                                            | What one flush may spend on a failing batch's attempts and waits together.                |
| `maxRetryAfterMs` | `30000`                                            | A flush does not wait for a longer `retry-after`: the batch is kept and goes after it.    |
| `onError`         | `console.error`                                    | Receives every `MiraError`.                                                               |
| `fetch`           | global `fetch`                                     | For tests and proxies.                                                                    |

`MiraError.code` says what happened: `config` (missing or wrong key), `invalid_input` (an event
was not queued, or lost a detail; the message names the field), `rejected` (the ingest refused
single events), `unavailable` (not delivered yet: the events are kept), `dropped` (lost: the ingest
refused the batch, or it still waited at `shutdown()`), `queue_full` (lost: the outage was longer
than the memory), `shut_down`. `deletePerson` also throws `rate_limited` and `unavailable` (see
below).

## Outages

An event the ingest cannot take now is not dropped. Its batch is kept in memory and goes first, with
the same event ids and times, once the network has been left alone for 30 s, and again until the
ingest takes it. Up to 10,000 events wait; beyond that the oldest go, revenue last. `onError` hears
`unavailable` while events wait, and `dropped` or `queue_full` with the `eventIds` of what is lost.

What waits is in memory only: a process that ends during the outage loses it (`shutdown()` tries once
more and reports the rest). Where a payment must not depend on that, let the payment provider repeat
its webhook. `mira.pending` is the number of events that still wait:

```ts
export async function POST(request: Request) {
  const invoice = await paidInvoice(request); // your own code: checks the webhook's signature
  mira.revenue({
    userId: invoice.userId,
    amount: invoice.amountPaid,
    currency: invoice.currency,
    entryId: `stripe:${invoice.id}`,
    // The same id and time each time, so a repeated webhook counts once.
    eventId: await eventIdFor(`invoice:${invoice.id}:paid`),
    timestamp: invoice.paidAt,
  });
  await mira.flush(); // never throws
  if (mira.pending) return new Response("not recorded yet", { status: 503 });
  return new Response("ok");
}
```

## Checking the setup

```ts
await new Mira().checkConnection(); // { key: "secret" }, or a MiraError that says what to fix
```

It asks the ingest whether the key works (`GET /v1/check`) and sends no event, so it is safe in
a deploy check or a health endpoint. It throws when it does not, unlike the event methods.

## Erasing a person (GDPR Art. 17)

```ts
const proof = await mira.deletePerson("user_42");
// { request_id: "…", deleted: { events: 12, person_traits: 3, … }, revenue_kept: 1, completed_at: "…" }
```

Erases the person with the same effect as the dashboard's People page: events, devices, traits,
ids in other systems and touchpoints. Revenue stays in the totals, without the person. `userId` is
the id you send in events.

- **Synchronous:** unlike the event methods it does not batch. It resolves with the proof or
  rejects with a `MiraError`: `config` (missing, wrong or public key) and `invalid_input` (empty
  id, or more than 200 characters) will not succeed on a retry; `rate_limited` and `unavailable`
  (`error.retryable`) will, later. It retries those twice itself (`{ maxRetries }`).
- **Idempotent:** a person nothing is stored about, or one already erased, resolves with zero
  rows. Call it again after any failure, for example from a job with retries.
- **Late events:** events that name the person afterwards are refused for 30 days (`onError`
  reports them as `rejected`, reason `erased`). Stop sending them from your side.
- Needs the secret key; `mira_pk_…` is refused. Server only.

An option that is not a finite number (`NaN`, `Infinity`) falls back to its default.

## Per request: `with()`

```ts
const scoped = mira.with({ userId: session.userId, context: { ip: request.ip } });
scoped.track({ event: "report_exported" }); // with userId and the IP
```

A scoped client fills in `userId`, `anonymousId`, `consent` and `context` for every event; each
call's own values win, and `context` is merged. It shares the queue and the delivery with `mira`.

## Typed events

```ts
const mira = new Mira<{ report_exported: { format: "csv" | "pdf" } }>();
mira.track({ event: "report_exported", userId: "user_42", properties: { format: "csv" } });
// `$non_interaction: true` marks an event the person did not cause: it starts no visit.
mira.track({ event: "report_exported", properties: { format: "pdf", $non_interaction: true } });
```

## Serverless and edge

The client batches in the background. In a serverless function, send before the function
returns: `await mira.flush()` at the end of the handler, or hand the promise to the platform's
`waitUntil` (`ctx.waitUntil(mira.flush())`). Long-running servers need nothing but a
`shutdown()` on exit.

On Cloudflare Workers too, make one client at module level and use it in every request:

```ts
import { Mira } from "@mirafive/node";
import { env } from "cloudflare:workers";

const mira = new Mira({ secretKey: env.MIRAFIVE_SECRET_KEY });

export default {
  async fetch(_request, _env, ctx) {
    mira.track({ event: "report_exported", userId: "user_42" });
    ctx.waitUntil(mira.flush());
    return new Response("ok");
  },
} satisfies ExportedHandler;
```

A Worker stops what a request left running when it ends. The next request's flush takes over what
such a request did not deliver.

## For AI coding assistants

How to add MIRA FIVE to a server (Node 20 or later, Bun, Deno, Cloudflare Workers, Vercel and
other edge runtimes) with this version of `@mirafive/node`: the setup in order, then the rules
that hold for every MIRA FIVE SDK. Every option and the full API are in this package's
`README.md`. This package has no browser part: `@mirafive/web`, or the framework's package,
covers the browser. On Next.js, TanStack Start or Nuxt use the framework package, which wraps
this one; on Convex use `@mirafive/convex`.

**Setup, in this order**

1. **Install:** `npm install @mirafive/node`, with the project's own package manager.
2. **Keys:** the secret key (`mira_sk_…`) is `MIRAFIVE_SECRET_KEY` in the server's environment,
   and the person puts it there: never ask for it in a conversation, and never write it into
   client code, a public env variable or the repository. The client refuses a public key
   (`mira_pk_…`). Create one client per process, at module level, `const mira = new Mira()` (in a
   script, `await using mira = new Mira()`); it reads the variable, and `MIRAFIVE_HOST` where MIRA
   FIVE's setup names a host. `enabled: false` in tests sends nothing and needs no key.
3. **Browser:** none here; the browser SDK is `@mirafive/web` or the framework's package. Take the
   visitor's `mira.anonymousId` from the browser with the request that reaches this server.
4. **Consent:** server facts (a paid invoice, a plan change) need nothing: the default is
   `consent: "not_applicable"`. For an event that describes what a visitor did, pass what the
   site's banner recorded: `consent: { analytics: true, marketing: false }`.
5. **Identify:** `mira.identify({ userId: "user_42", traits: { plan: "pro" } })` when a user is
   created or changes. The id is the app's own user id, never an email; email, name and phone go
   into the traits, which MIRA FIVE encrypts at rest. `externalIds: { stripe_customer: "cus_123" }`
   links the person's ids in other systems.
6. **Events:**
   `mira.track({ event: "report_exported", userId: "user_42", properties: { format: "csv" } })`
   for what the server knows. Which events count as conversions is set in MIRA FIVE, not in code.
7. **Revenue:** `mira.revenue({ userId: "user_42", anonymousId, amount: 1999, currency: "EUR",
   entryId: "stripe:in_123", eventId: await eventIdFor("order:123:paid") })`, with `eventIdFor`
   from this package. Subscriptions, refunds (`entryKind: "refund"`, `refundOf`) and order
   details are optional fields of the same call.
8. **Check:** `await new Mira().checkConnection()` answers `{ key: "secret" }` or throws a
   `MiraError` that says what to fix; it sends no event, so it suits a deploy check. Problems of
   the event methods arrive in `onError` (default `console.error`) as a `MiraError`. MIRA FIVE
   then shows the source receiving: Sources in the dashboard, or `get_source_health` through MIRA
   FIVE's MCP server.

**Rules**

- **Money** is sent only from the server: integer minor units plus an ISO 4217 currency
  (`amount: 1999, currency: "EUR"` is 19.99 EUR), never floats.
- **Count once:** give money an `entryId` from the payment provider (`stripe:in_123`), so the
  Stripe connector and retries do not double it. Give business events a stable id:
  `eventId: await eventIdFor("order:123:paid")`. The same key gives the same id in every SDK.
- **Personal data** never goes into event names or properties.
- **Never block on analytics:** `track`, `identify`, `group`, `revenue`, `touchpoint` and
  `retract` return nothing and never throw. Do not `await` or `try` them. Batches go out by
  themselves; call `await mira.flush()` before a serverless function returns (or give it to the
  platform's `waitUntil`), and `await mira.shutdown()` when a script or server exits.
- **Outages** need no code: undelivered events wait in memory and go later, while the process lives.
  In a payment webhook, `await mira.flush()` and answer 503 while `mira.pending` is not 0: the
  provider then sends the webhook again, and the stable `eventId` counts it once.
- **Server events and visitors:** pass the browser's `mira.anonymousId` as `anonymousId` on server
  events, so a purchase joins the visit and its source.
