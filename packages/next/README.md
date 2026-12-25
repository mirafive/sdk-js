# @mirafive/next

MIRA FIVE for Next.js (App Router and Pages Router): consent-aware analytics in the browser and
revenue from the server, sent after the response. Built on
[`@mirafive/web`](https://github.com/mirafive/sdk-js/tree/main/packages/web) and
[`@mirafive/node`](https://github.com/mirafive/sdk-js/tree/main/packages/node); no other dependencies.

## Install

```sh
npm install @mirafive/next   # or: bun add, pnpm add, yarn add
```

```sh
# .env.local
NEXT_PUBLIC_MIRAFIVE_KEY=mira_pk_…   # public key: browser
MIRAFIVE_SECRET_KEY=mira_sk_…        # secret key: server only, never NEXT_PUBLIC_
```

Next.js 15.1 or later.

## Browser

```tsx
// app/layout.tsx
import { MiraProvider } from "@mirafive/next";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <MiraProvider>{children}</MiraProvider>
      </body>
    </html>
  );
}
```

The provider reads `NEXT_PUBLIC_MIRAFIVE_KEY` (and `NEXT_PUBLIC_MIRAFIVE_HOST`, if set). Route
changes are pageviews automatically. In client components:

```tsx
"use client";
import { useIdentify, useMira } from "@mirafive/next";

export function SignupButton() {
  const mira = useMira();
  return <button onClick={() => mira.track("signup_started", { plan: "pro" })}>Sign up</button>;
}

// In the layout: `null` says that nobody is signed in, `undefined` that you do not know yet.
export function Identify({ userId }: { userId: string | null | undefined }) {
  useIdentify(userId);
  return null;
}
```

`useMira`, `useIdentify`, `useTrackOnMount` and `eventIdFor` work as in
[`@mirafive/react`](https://github.com/mirafive/sdk-js/tree/main/packages/react#api).

## Server

```ts
// app/api/checkout/route.ts
import { eventIdFor, mira } from "@mirafive/next/server";

import { createOrder } from "@/lib/orders"; // your own code: checks the cart and works out the price

export async function POST(request: Request) {
  const { cart, anonymousId } = await request.json();
  const order = await createOrder(cart);

  // Who paid what comes from your own order. A request can say anything.
  mira().revenue({
    userId: order.userId,
    anonymousId, // the browser's mira.anonymousId: joins the purchase to the visit
    amount: order.totalCents,
    currency: order.currency,
    entryId: `order:${order.id}`,
    eventId: await eventIdFor(`order:${order.id}:paid`),
  });
  return Response.json({ orderId: order.id });
}
```

`mira()` returns the process-wide `@mirafive/node` client (secret key from
`MIRAFIVE_SECRET_KEY`) and schedules a flush with `after()`, so the response never waits (once
per request while Server Components render). It works in Route Handlers, Server Actions, Server
Components and middleware. Options apply when the client is first made.

**Pages Router:** `mira()` works in API routes and `getServerSideProps` too. Next.js has no `after()`
there, so events leave in batches in the background. On a serverless platform send them before you
answer: `await mira().flush()`.

When MIRA FIVE cannot be reached, events wait in memory and go later, as long as the process lives
([Outages](https://github.com/mirafive/sdk-js/tree/main/packages/node#outages)).

`@mirafive/next/server` never reaches a browser bundle: its `browser` export condition gives
browser bundlers a stub without the server client, which throws as soon as it loads ("imported in
browser code"). Import it only in server code; client components use `@mirafive/next`. The full
server API (`track`, `identify`, `group`, `revenue`, `touchpoint`) is in the
[`@mirafive/node` README](https://github.com/mirafive/sdk-js/tree/main/packages/node#readme).

### Erasing a person (GDPR Art. 17)

```ts
// app/api/privacy/route.ts
import { mira } from "@mirafive/next/server";

import { getSession } from "@/lib/session"; // your own sign-in

export async function DELETE() {
  // Only the person who is signed in. With an id from the request, anybody could erase anybody.
  const session = await getSession();
  if (!session) return new Response(null, { status: 401 });
  const proof = await mira().deletePerson(session.userId); // { request_id, deleted, revenue_kept, … }
  return Response.json({ requestId: proof.request_id });
}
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

How to add MIRA FIVE to a Next.js app with this version of `@mirafive/next`: the setup in order,
then the rules that hold for every MIRA FIVE SDK. Every option and the full API are in this
package's `README.md`.

**Setup, in this order**

1. **Install:** `npm install @mirafive/next`, with the project's own package manager. It needs
   Next.js 15.1 or later.
2. **Keys:** the public key (`mira_pk_…`) goes into `.env.local` as `NEXT_PUBLIC_MIRAFIVE_KEY`.
   The secret key (`mira_sk_…`) is `MIRAFIVE_SECRET_KEY` in the server's environment, and the
   person puts it there: never ask for it in a conversation, and never write it into client code,
   a `NEXT_PUBLIC_` variable or the repository. The SDK refuses the wrong key in each place. A
   host that MIRA FIVE's setup names is `NEXT_PUBLIC_MIRAFIVE_HOST` for the browser and
   `MIRAFIVE_HOST` for the server; without one the default is right. The SDK sends from
   `next dev` too; leave the public key out of the local env file to keep local visits out of the
   numbers.
3. **Browser:** wrap the children of the root layout in `<MiraProvider>` from `@mirafive/next`.
   Page views, route changes, engagement, outbound clicks, downloads and form submits are sent
   from then on; write no code for them.
4. **Consent:** keep the default `consent: "auto"`. The SDK follows the site's consent banner
   (Usercentrics, Cookiebot, consentmanager, CCM19, Borlabs, any TCF 2.2 CMP, Google Consent
   Mode). Without consent it stores nothing on the device and still counts, so never load or gate
   it behind consent yourself. Call `useMira().consent({ analytics, marketing })` only for a
   banner the site built itself.
5. **Identify:** in a client component that knows the signed-in user,
   `useIdentify(isLoading ? undefined : (user?.id ?? null), { plan: user?.plan })`. It identifies on
   sign-in and resets on sign-out. `undefined` means not known yet; pass `null` once the app knows
   that nobody is signed in, else a sign-out that loads a new page keeps the old user. The id is
   the app's own user id, never an email; email, name and phone go into the traits, which MIRA
   FIVE encrypts at rest.
6. **Events:** `useMira().track("signup_started", { plan: "pro" })` for what a person does in the
   browser. A result that must count exactly once (a sign-up, a lead, an order) is sent from the
   server, step 7. Which events count as conversions is set in MIRA FIVE, not in code.
7. **Server:** `mira()` from `@mirafive/next/server`, only in Route Handlers, Server Actions,
   Server Components and middleware (`eventIdFor` comes from there too); it sends after the
   response. In a Pages Router API route on a serverless platform, `await mira().flush()` before
   the answer. Revenue comes only from here, with the amount and the user from the server's own
   order, never from the request:
   `mira().revenue({ userId, anonymousId, amount: 1999, currency: "EUR", entryId: "stripe:in_123",
   eventId: await eventIdFor("order:123:paid") })`.
8. **Check:** `await mira().checkConnection()` in a server route answers `{ key: "secret" }` or
   throws a `MiraError` that says what to fix; it sends no event. In the browser,
   `<MiraProvider debug>` logs what was dropped and why, and every batch is a `POST` to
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
  own. Do not `await` or `try` them. Call `flush()`/`shutdown()` only at the end of a script or a
  serverless function.
- **Next.js:** `@mirafive/next` in client components and layouts, `@mirafive/next/server` only in
  server code. A browser bundle that imports the server entry fails at load.
- **A/B tests:** the test is set up in MIRA FIVE (`save_experiment` through its MCP server), the variants
  are your code. `const variant = useVariant("hero-video")` is `undefined` while it is being drawn (keep the
  place then), later `"control"` or another key. It reports by itself that the person sees it, so call
  it in the component that shows the difference.
- **Server events and visitors:** pass the browser's `mira.anonymousId` to the server and set it
  as `anonymousId` on server events, so a purchase joins the visit and its source.
