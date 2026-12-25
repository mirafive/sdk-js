# @mirafive/tanstack

MIRA FIVE for TanStack Start and TanStack Router: consent-aware analytics in the browser, and
request middleware that gives server functions and routes a server client on `context.mira`,
flushed once the response is ready. Built on
[`@mirafive/web`](https://github.com/mirafive/sdk-js/tree/main/packages/web) and
[`@mirafive/node`](https://github.com/mirafive/sdk-js/tree/main/packages/node); no other dependencies.

## Install

```sh
npm install @mirafive/tanstack   # or: bun add, pnpm add, yarn add
```

```sh
# .env
VITE_MIRAFIVE_KEY=mira_pk_…     # public key: browser
MIRAFIVE_SECRET_KEY=mira_sk_…   # secret key: server only, never VITE_
```

## Browser

```tsx
// src/routes/__root.tsx
import { MiraProvider } from "@mirafive/tanstack";

function RootComponent() {
  return (
    <MiraProvider>
      <Outlet />
    </MiraProvider>
  );
}
```

The provider reads `VITE_MIRAFIVE_KEY` (and `VITE_MIRAFIVE_HOST`, if set); `publicKey` and `host`
props win over them. Route changes are pageviews automatically. `useMira`, `useIdentify`,
`useTrackOnMount` and `eventIdFor` work as in [`@mirafive/react`](https://github.com/mirafive/sdk-js/tree/main/packages/react#api).

## Server (TanStack Start)

```ts
// src/start.ts
import { miraMiddleware } from "@mirafive/tanstack/start";
import { createStart } from "@tanstack/react-start";

export const startInstance = createStart(() => ({
  requestMiddleware: [miraMiddleware()],
}));
```

The router plugin registers `startInstance` in `routeTree.gen.ts` when the dev server or a build runs;
from then on `context.mira` has its type.

```ts
// a server function
import { eventIdFor } from "@mirafive/tanstack/start";
import { createServerFn } from "@tanstack/react-start";

import { createOrder, type Cart } from "../orders"; // your own code: works out the price

export const checkout = createServerFn({ method: "POST" })
  .validator((input: { cart: Cart; anonymousId?: string }) => input)
  .handler(async ({ context, data }) => {
    const order = await createOrder(data.cart);

    // Who paid what comes from your own order. A request can say anything.
    context.mira.revenue({
      userId: order.userId,
      anonymousId: data.anonymousId, // the browser's mira.anonymousId: joins the purchase to the visit
      amount: order.totalCents,
      currency: order.currency,
      entryId: `order:${order.id}`,
      eventId: await eventIdFor(`order:${order.id}:paid`),
    });
    return { orderId: order.id };
  });
```

`miraMiddleware(options?)` takes every `@mirafive/node` option (the secret key defaults to
`MIRAFIVE_SECRET_KEY`) plus `waitUntil`. Requests share one client per settings.

- **Serverless** (Cloudflare, Vercel, Netlify): pass the platform's `waitUntil` (Cloudflare
  `ctx.waitUntil`, `waitUntil` from `@vercel/functions`). A request whose handler used
  `context.mira` then sends its events once it is done, and the platform keeps running until they
  are delivered.
- **Long-running server** (Node, Bun): leave `waitUntil` out. Events go in batches, when 50 are
  waiting (`flushAt`) or every 2 seconds (`flushIntervalMs`).

When MIRA FIVE cannot be reached, events wait in memory and go later, as long as the process lives
([Outages](https://github.com/mirafive/sdk-js/tree/main/packages/node#outages)).

`@mirafive/tanstack/start` also exports `eventIdFor` and `MiraError`.

### Erasing a person (GDPR Art. 17)

```ts
// a server function
import { getSession } from "../session"; // your own sign-in

export const eraseMe = createServerFn({ method: "POST" }).handler(async ({ context }) => {
  // Only the person who is signed in. With an id from the request, anybody could erase anybody.
  const session = await getSession();
  if (!session) throw new Error("not signed in");
  const proof = await context.mira.deletePerson(session.userId); // { request_id, deleted, … }
  return { requestId: proof.request_id };
});
```

For a request that reaches you by email, call it from a page that only your admins can use.

Erases the person with the same effect as the dashboard's People page: events, devices, traits,
ids in other systems and touchpoints. Revenue stays in the totals, without the person. Unlike the
event methods it runs now, resolves with the proof (`request_id`, rows `deleted` per table) and
throws a `MiraError`: `error.retryable` is true for a busy or unreachable ingest, false for a wrong
key or a bad id. The erasure is idempotent: an unknown or already erased person resolves with zero
rows, so a retry is always safe. Events that name the person afterwards are refused for 30 days:
stop sending them. Details: [`deletePerson` in `@mirafive/node`](https://github.com/mirafive/sdk-js/tree/main/packages/node#erasing-a-person-gdpr-art-17).

## For AI coding assistants

How to add MIRA FIVE to a TanStack Start or TanStack Router app with this version of
`@mirafive/tanstack`: the setup in order, then the rules that hold for every MIRA FIVE SDK. Every
option and the full API are in this package's `README.md`.

**Setup, in this order**

1. **Install:** `npm install @mirafive/tanstack`, with the project's own package manager. It needs
   React 18 or later; the server part needs `@tanstack/react-start` 1.120 or later.
2. **Keys:** the public key (`mira_pk_…`) goes into `.env` as `VITE_MIRAFIVE_KEY`. The secret key
   (`mira_sk_…`) is `MIRAFIVE_SECRET_KEY` in the server's environment, and the person puts it
   there: never ask for it in a conversation, and never write it into client code, a `VITE_`
   variable or the repository. The SDK refuses the wrong key in each place. A host that MIRA
   FIVE's setup names is `VITE_MIRAFIVE_HOST` for the browser and `MIRAFIVE_HOST` for the server;
   without one the default is right. The SDK sends from the dev server too; leave the public key
   out of the local env file to keep local visits out.
3. **Browser:** wrap `<Outlet />` in `<MiraProvider>` from `@mirafive/tanstack` in the root route
   (`src/routes/__root.tsx`). Page views, route changes, engagement, outbound clicks, downloads
   and form submits are sent from then on; write no code for them.
4. **Consent:** keep the default `consent: "auto"`. The SDK follows the site's consent banner
   (Usercentrics, Cookiebot, consentmanager, CCM19, Borlabs, any TCF 2.2 CMP, Google Consent
   Mode). Without consent it stores nothing on the device and still counts, so never load or gate
   it behind consent yourself. Call `useMira().consent({ analytics, marketing })` only for a
   banner the site built itself.
5. **Identify:** in a component that knows the signed-in user,
   `useIdentify(isLoading ? undefined : (user?.id ?? null), { plan: user?.plan })`. It identifies on
   sign-in and resets on sign-out. `undefined` means not known yet; pass `null` once the app knows
   that nobody is signed in, else a sign-out that loads a new page keeps the old user. The id is
   the app's own user id, never an email; email, name and phone go into the traits, which MIRA
   FIVE encrypts at rest.
6. **Events:** `useMira().track("signup_started", { plan: "pro" })` for what a person does in the
   browser. A result that must count exactly once (a sign-up, a lead, an order) is sent from the
   server, step 7. Which events count as conversions is set in MIRA FIVE, not in code.
7. **Server:** in `src/start.ts` add `miraMiddleware()` from `@mirafive/tanstack/start` to
   `requestMiddleware` of `createStart`; server functions and routes then have `context.mira`.
   On Cloudflare, Vercel or Netlify pass the platform's `waitUntil`:
   `miraMiddleware({ waitUntil })`; on Node or Bun leave it out. Revenue comes only from here, with
   the amount and the user from the server's own order, never from the request:
   `context.mira.revenue({ userId, anonymousId, amount: 1999, currency: "EUR",
   entryId: "stripe:in_123", eventId: await eventIdFor("order:123:paid") })`; `eventIdFor` is
   exported by `@mirafive/tanstack/start`.
8. **Check:** `await context.mira.checkConnection()` in a server function answers
   `{ key: "secret" }` or throws a `MiraError` that says what to fix; it sends no event. In the
   browser, `<MiraProvider debug>` logs what was dropped and why, and every batch is a `POST` to
   `/v1/batch` that answers 202. MIRA FIVE then shows the source receiving: Sources in the
   dashboard, or `get_source_health` through MIRA FIVE's MCP server.

**Rules**

- **Money** is sent only from the server: integer minor units plus an ISO 4217 currency
  (`amount: 1999, currency: "EUR"` is 19.99 EUR), never floats.
- **Count once:** give money an `entryId` from the payment provider (`stripe:in_123`), so the
  Stripe connector and retries do not double it. Give business events a stable id:
  `eventId: await eventIdFor("order:123:paid")`. The same key gives the same id in every SDK.
- **Personal data** never goes into event names or properties.
- **Never block on analytics:** event methods return nothing, never throw, and batch on their
  own. Do not `await` or `try` them. The middleware flushes for you; call no `shutdown()`.
- **TanStack Start:** `@mirafive/tanstack` in components and routes, `@mirafive/tanstack/start`
  in `src/start.ts` and server code. Server functions use `context.mira`; never create a second
  client.
- **A/B tests:** the test is set up in MIRA FIVE (`save_experiment` through its MCP server), the variants
  are your code. `const variant = useVariant("hero-video")` is `undefined` while it is being drawn (keep the
  place then), later `"control"` or another key. It reports by itself that the person sees it, so call
  it in the component that shows the difference.
- **Server events and visitors:** pass the browser's `mira.anonymousId` to the server and set it
  as `anonymousId` on server events, so a purchase joins the visit and its source.
