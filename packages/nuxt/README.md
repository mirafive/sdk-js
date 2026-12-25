# @mirafive/nuxt

MIRA FIVE for Nuxt 3 and 4: one module line for consent-aware analytics in the browser and
revenue from the server. `useMira()`, `useIdentify()`, `useTrackOnMount()` and
`useServerMira(event)` are auto-imported; server events are sent after the response. The module has no dependencies besides MIRA FIVE's own (not
even `@nuxt/kit`).

## Install

```sh
npx nuxi module add @mirafive/nuxt   # or: npm install @mirafive/nuxt, then add it to modules
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["@mirafive/nuxt"],
  mirafive: {
    // All optional. Runtime overrides: NUXT_PUBLIC_MIRAFIVE_KEY, NUXT_PUBLIC_MIRAFIVE_HOST.
    // key: "mira_pk_…",
    // consent: "auto", // or "shopify" on a Shopify storefront
    // autocapture: { forms: false },
  },
});
```

```sh
# .env
NUXT_PUBLIC_MIRAFIVE_KEY=mira_pk_…   # public key: browser
NUXT_MIRAFIVE_SECRET_KEY=mira_sk_…   # secret key: server only (MIRAFIVE_SECRET_KEY works too)
```

## Browser

```vue
<script setup lang="ts">
const mira = useMira();
const { ready, user } = useUserSession(); // nuxt-auth-utils, or your own auth
useTrackOnMount("pricing_viewed");
useIdentify(
  // undefined while you do not know yet, null when nobody is signed in.
  () => (ready.value ? (user.value?.id ?? null) : undefined),
  () => ({ plan: user.value?.plan }),
  () => ({ externalIds: { stripe_customer: user.value?.stripeId } }),
);
</script>

<template>
  <button @click="mira.track('signup_started', { plan: 'pro' })">Sign up</button>
</template>
```

Route changes are pageviews automatically. `useMira`, `useIdentify`, `useTrackOnMount` and
`eventIdFor` are those of
[`@mirafive/vue`](https://github.com/mirafive/sdk-js/tree/main/packages/vue#api).

## Server

```ts
// server/api/checkout.post.ts
export default defineEventHandler(async (event) => {
  const { cart, anonymousId } = await readBody(event);
  const order = await createOrder(event, cart); // your own code: works out the price

  // Who paid what comes from your own order. A request can say anything.
  useServerMira(event).revenue({
    userId: order.userId,
    anonymousId, // the browser's mira.anonymousId: joins the purchase to the visit
    amount: order.totalCents,
    currency: order.currency,
    entryId: `order:${order.id}`,
    eventId: await eventIdFor(`order:${order.id}:paid`),
  });
  return { orderId: order.id };
});
```

`useServerMira(event)` returns the process-wide [`@mirafive/node`](https://github.com/mirafive/sdk-js/tree/main/packages/node#readme)
client; a Nitro plugin flushes it with `event.waitUntil` once the response is out, for requests
that used it. `eventIdFor` and `MiraError` are auto-imported in server routes too. When MIRA FIVE
cannot be reached, events wait in memory and go later, as long as the process lives
([Outages](https://github.com/mirafive/sdk-js/tree/main/packages/node#outages)).

### Erasing a person (GDPR Art. 17)

```ts
// server/api/privacy.delete.ts
export default defineEventHandler(async (event) => {
  // Only the person who is signed in (nuxt-auth-utils; answers 401 otherwise). With an id from the
  // request, anybody could erase anybody.
  const { user } = await requireUserSession(event);
  const proof = await useServerMira(event).deletePerson(user.id); // { request_id, deleted, … }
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

A secret key never reaches the browser. The build stops when `mirafive.key` or
`runtimeConfig.public.mirafive.key` holds one: that config ships to every browser. Set at runtime
(`NUXT_PUBLIC_MIRAFIVE_KEY=mira_sk_…`), the server logs an error at startup and blanks the key in
each request's copy of the runtime config, so no page carries it and the browser SDK stays off.

## For AI coding assistants

How to add MIRA FIVE to a Nuxt app with this version of `@mirafive/nuxt`: the setup in order, then
the rules that hold for every MIRA FIVE SDK. Every option and the full API are in this package's
`README.md`.

**Setup, in this order**

1. **Install:** `npx nuxi module add @mirafive/nuxt`, or install the package with the project's
   own package manager and add `"@mirafive/nuxt"` to `modules` in `nuxt.config.ts`. It needs
   Nuxt 3.13 or later (also Nuxt 4).
2. **Keys:** the public key (`mira_pk_…`) goes into `.env` as `NUXT_PUBLIC_MIRAFIVE_KEY`. The
   secret key (`mira_sk_…`) is `NUXT_MIRAFIVE_SECRET_KEY` (`MIRAFIVE_SECRET_KEY` works too) in the
   server's environment, and the person puts it there: never ask for it in a conversation, and
   never write it into `nuxt.config.ts`, `runtimeConfig.public` or the repository. The build stops
   when the public key is a secret key. A host that MIRA FIVE's setup names is
   `NUXT_PUBLIC_MIRAFIVE_HOST`, for the browser and the server; without one the default is right.
   The module sends from `nuxt dev` too; leave the public key out of the local `.env` to keep
   local visits out of the numbers.
3. **Browser:** the module line is all there is: page views, route changes, engagement, outbound
   clicks, downloads and form submits are sent from then on; write no code for them.
4. **Consent:** keep the default `consent: "auto"`. The SDK follows the site's consent banner
   (Usercentrics, Cookiebot, consentmanager, CCM19, Borlabs, any TCF 2.2 CMP, Google Consent
   Mode). Without consent it stores nothing on the device and still counts, so never load or gate
   it behind consent yourself. Call `useMira().consent({ analytics, marketing })` only for a
   banner the site built itself.
5. **Identify:** in a component that knows the signed-in user, pass getters (auto-imported):
   `useIdentify(() => (ready.value ? (user.value?.id ?? null) : undefined), () => ({ plan:
   user.value?.plan }))`. It identifies on sign-in and resets on sign-out. `undefined` means not
   known yet; return `null` once the app knows that nobody is signed in, else a sign-out that
   loads a new page keeps the old user. The id is the app's own user id, never an email; email,
   name and phone go into the traits, which MIRA FIVE encrypts at rest.
6. **Events:** `useMira().track("signup_started", { plan: "pro" })` for what a person does in the
   browser; `useTrackOnMount("pricing_viewed")` for a view. A result that must count exactly once
   (a sign-up, a lead, an order) is sent from the server, step 7. Which events count as
   conversions is set in MIRA FIVE, not in code.
7. **Server:** `useServerMira(event)` in a Nitro route (`server/api/*.ts`); it sends after the
   response. `eventIdFor` and `MiraError` are auto-imported there too. Revenue comes only from
   here, with the amount and the user from the server's own order, never from the request:
   `useServerMira(event).revenue({ userId, anonymousId, amount: 1999, currency: "EUR",
   entryId: "stripe:in_123", eventId: await eventIdFor("order:123:paid") })`.
8. **Check:** `await useServerMira(event).checkConnection()` in a server route answers
   `{ key: "secret" }` or throws a `MiraError` that says what to fix; it sends no event. In the
   browser, `mirafive: { debug: true }` in `nuxt.config.ts` logs what was dropped and why, and
   every batch is a `POST` to `/v1/batch` that answers 202. MIRA FIVE then shows the source
   receiving: Sources in the dashboard, or `get_source_health` through MIRA FIVE's MCP server.

**Rules**

- **Money** is sent only from the server: integer minor units plus an ISO 4217 currency
  (`amount: 1999, currency: "EUR"` is 19.99 EUR), never floats.
- **Count once:** give money an `entryId` from the payment provider (`stripe:in_123`), so the
  Stripe connector and retries do not double it. Give business events a stable id:
  `eventId: await eventIdFor("order:123:paid")`. The same key gives the same id in every SDK.
- **Personal data** never goes into event names or properties.
- **Never block on analytics:** event methods return nothing, never throw, and batch on their
  own. Do not `await` or `try` them.
- **Nuxt:** use the auto-imports (`useMira`, `useServerMira(event)`) instead of creating clients;
  `useServerMira` only in server code.
- **A/B tests:** the test is set up in MIRA FIVE (`save_experiment` through its MCP server), the variants
  are your code. `const variant = useVariant("hero-video")` is `undefined` while it is being drawn (keep the
  place then), later `"control"` or another key. It reports by itself that the person sees it, so call
  it in the component that shows the difference.
- **Server events and visitors:** pass the browser's `mira.anonymousId` to the server and set it
  as `anonymousId` on server events, so a purchase joins the visit and its source.
