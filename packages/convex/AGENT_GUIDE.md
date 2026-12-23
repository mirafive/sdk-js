# @mirafive/convex: guide for coding agents

How to add MIRA FIVE to a Convex backend with this version of `@mirafive/convex`: the setup in
order, then the rules that hold for every MIRA FIVE SDK. Every option and the full API are in this
package's `README.md`. This package has no browser part: `@mirafive/web`, or the framework's
package, covers the browser. A mutation cannot use the network, so each event is scheduled in the
same transaction and an internal action delivers it right after the commit; a mutation that rolls
back sends nothing.

**Setup, in this order**

1. **Install:** `npm install @mirafive/convex`, with the project's own package manager. It needs
   no `"use node"` and does not depend on `convex`.
2. **Keys:** the secret key (`mira_sk_…`) is `MIRAFIVE_SECRET_KEY` in the Convex deployment's
   environment. The person sets it (`npx convex env set MIRAFIVE_SECRET_KEY mira_sk_…`): never ask
   for it in a conversation, and never write it into client code, a public env variable or the
   repository. The client refuses a public key (`mira_pk_…`). A host that MIRA FIVE's setup names
   is `MIRAFIVE_HOST`, set the same way; without one the default is right.
3. **Browser:** none here; the browser SDK is `@mirafive/web` or the framework's package. Pass the
   visitor's `mira.anonymousId` from the browser to the mutation as an argument.
4. **Consent:** server facts (a paid invoice, a plan change) need nothing: the default is
   `consent: "not_applicable"`. For an event that describes what a visitor did, pass what the
   site's banner recorded: `consent: { analytics: true, marketing: false }`.
5. **Setup file:** create `convex/mira.ts` as the README's "Setup" shows: `export const mira:
   MiraConvex = new MiraConvex(internal.mira.deliver)` (the `: MiraConvex` annotation is
   required) and `export const deliver = internalAction(...)` whose handler returns
   `mira.deliver(events, ctx)`. The `ctx` is what lets it try again during an outage; where an
   older setup calls `mira.deliver(events)`, add it.
6. **Identify and events:** inside a mutation, `await mira.identify(ctx, { userId: "user_42",
   traits: { plan: "pro" } })` and `await mira.track(ctx, { event: "report_exported", userId })`.
   The id is the app's own user id, never an email; email, name and phone go into the traits,
   which MIRA FIVE encrypts at rest. Which events count as conversions is set in MIRA FIVE.
7. **Revenue:** in the mutation that records the payment,
   `await mira.revenue(ctx, { userId, anonymousId, amount: 1999, currency: "EUR",
   entryId: "stripe:in_123", dedupeKey: "order:123:paid" })`. `dedupeKey` becomes the event id, so
   a retried mutation counts once.
8. **Check:** run the mutation once and read the delivery action's result: `mira.deliver` answers
   `{ sent, failed, rescheduled, errors }` and never throws, so `sent: 1, failed: 0` means MIRA FIVE
   accepted the event. Problems also arrive in `new MiraConvex(ref, { onError })`. MIRA FIVE then shows the
   source receiving: Sources in the dashboard, or `get_source_health` through MIRA FIVE's MCP
   server.

**Rules**

- **Money** is sent only from the server: integer minor units plus an ISO 4217 currency
  (`amount: 1999, currency: "EUR"` is 19.99 EUR), never floats.
- **Count once:** give money an `entryId` from the payment provider (`stripe:in_123`), so the
  Stripe connector and retries do not double it. Give every business event a stable `dedupeKey`
  (`order:123:paid`); the same key gives the same event id in every SDK (`eventIdFor`).
- **Personal data** never goes into event names or properties.
- **Never block on analytics:** `await` the `mira.*(ctx, …)` calls inside the mutation, because
  they only schedule; they never fail the mutation, and problems go to `onError`. Never call
  `mira.deliver` from a mutation or query: it uses the network, so only the internal action does.
- **Server events and visitors:** pass the browser's `mira.anonymousId` as `anonymousId` on server
  events, so a purchase joins the visit and its source.
