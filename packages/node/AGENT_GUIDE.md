# @mirafive/node: guide for coding agents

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
