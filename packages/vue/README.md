# @mirafive/vue

MIRA FIVE for Vue 3: consent-aware analytics and revenue attribution as a plugin, with
`useMira()`, `useIdentify()`, `useTrackOnMount()` and `$mira` in templates. Built on
[`@mirafive/web`](https://github.com/mirafive/sdk-js/tree/main/packages/web), which follows your consent banner and
captures pageviews (also on client-side navigation) on its own. Safe for server rendering; no
dependencies besides MIRA FIVE's own. On Nuxt, use
[`@mirafive/nuxt`](https://github.com/mirafive/sdk-js/tree/main/packages/nuxt).

## Install

```sh
npm install @mirafive/vue   # or: bun add, pnpm add, yarn add
```

## Quickstart

```ts
// main.ts
import { createMiraPlugin } from "@mirafive/vue";

createApp(App)
  .use(createMiraPlugin({ key: import.meta.env.VITE_MIRAFIVE_KEY }))
  .mount("#app");
```

```vue
<script setup lang="ts">
import { useIdentify, useMira, useTrackOnMount } from "@mirafive/vue";

const mira = useMira();
const { user, loading } = useSession(); // your own auth
useTrackOnMount("pricing_viewed");
useIdentify(
  // undefined while you do not know yet, null when nobody is signed in.
  () => (loading.value ? undefined : (user.value?.id ?? null)),
  () => ({ plan: user.value?.plan }),
  () => ({ externalIds: { stripe_customer: user.value?.stripeId } }),
);
</script>

<template>
  <button @click="mira.track('signup_started', { plan: 'pro' })">Sign up</button>
  <a href="/pricing" @click="$mira.track('pricing_clicked')">Pricing</a>
</template>
```

The `null` matters after a sign-out that loads a new page: without it the page keeps the person who
was signed in, and whoever uses that device next counts as them.

## API

| Export                                    | What it does                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createMiraPlugin(options \| { client })` | The plugin. Takes every `@mirafive/web` option (`key`, `host`, `consent`, `autocapture`, `adapters`, `debug`), or a client you made with `createMira()`. The client starts in the browser, once per page; a later plugin with another key gets the same client (with Vue's development build the console says so).                             |
| `useMira<Events>()`                       | The client. On a server or without the plugin, a stand-in that does nothing.                                                                                                                                                                                                                                                                   |
| `useIdentify(userId, traits?, options?)`  | Refs or getters. `identify` when the id appears or changes, `reset` when it goes away, `identify(null)` for `null` (nobody is signed in). `undefined` means not known yet and does nothing. `options.externalIds` links the person's ids in other systems (`stripe_customer`, `revenuecat_app_user`, `shopify_customer`, `shopware_customer`). |
| `useVariant(experiment)`                  | Which variant of an A/B test this visitor sees, as a ref: `undefined` while it is being drawn, then `control` or another key. Reports by itself that the person sees it.                                                                                                                                                                       |
| `useTrackOnMount(name, properties?)`      | One event when the component is mounted (in the browser). `$non_interaction: true` marks an event the person did not cause.                                                                                                                                                                                                                    |
| `eventIdFor(key)`                         | A stable event id for a business key (`await eventIdFor("order:123:paid")`), the same in every SDK.                                                                                                                                                                                                                                            |
| `$mira`                                   | The client in templates.                                                                                                                                                                                                                                                                                                                       |

## For AI coding assistants

How to add MIRA FIVE to a Vue 3 app with this version of `@mirafive/vue`: the setup in order, then
the rules that hold for every MIRA FIVE SDK. Every option and the full API are in this package's
`README.md`. On Nuxt use `@mirafive/nuxt` instead.

**Setup, in this order**

1. **Install:** `npm install @mirafive/vue`, with the project's own package manager. It needs
   Vue 3.3 or later.
2. **Keys:** the public key (`mira_pk_…`) goes into the browser env variable the bundler exposes,
   for Vite `VITE_MIRAFIVE_KEY`, read as `import.meta.env.VITE_MIRAFIVE_KEY` and passed as `key`.
   The secret key (`mira_sk_…`) never goes into a Vue app, a `VITE_` variable or the repository:
   the person puts it into the backend's environment as `MIRAFIVE_SECRET_KEY`; never ask for it
   in a conversation. The SDK refuses a secret key in the browser. A host that MIRA FIVE's setup
   names is the plugin's `host` option; without one the default is right. The SDK sends from a
   development server too; leave the key out of the local env file to keep local visits out.
3. **Browser:** in `main.ts`,
   `app.use(createMiraPlugin({ key: import.meta.env.VITE_MIRAFIVE_KEY }))`. Page views,
   client-side navigation, engagement, outbound clicks, downloads and form submits are sent from
   then on; write no code for them.
4. **Consent:** keep the default `consent: "auto"`. The SDK follows the site's consent banner
   (Usercentrics, Cookiebot, consentmanager, CCM19, Borlabs, any TCF 2.2 CMP, Google Consent
   Mode). Without consent it stores nothing on the device and still counts, so never load or gate
   it behind consent yourself. Call `useMira().consent({ analytics, marketing })` only for a
   banner the site built itself.
5. **Identify:** in a component that knows the signed-in user, pass getters:
   `useIdentify(() => (loading.value ? undefined : (user.value?.id ?? null)), () => ({ plan:
   user.value?.plan }))`. It identifies on sign-in and resets on sign-out. `undefined` means not
   known yet; return `null` once the app knows that nobody is signed in, else a sign-out that
   loads a new page keeps the old user. The id is the app's own user id, never an email; email,
   name and phone go into the traits, which MIRA FIVE encrypts at rest.
6. **Events:** `useMira().track("signup_started", { plan: "pro" })`, or `$mira.track(...)` in a
   template, for what a person does in the browser; `useTrackOnMount("pricing_viewed")` for a
   view. A result that must count exactly once (a sign-up, a lead, an order) is sent from the
   backend, step 7. Which events count as conversions is set in MIRA FIVE, not in code.
7. **Server:** this package sends nothing from a server. Revenue and server events come from the
   backend with `@mirafive/node` (read its `AGENT_GUIDE.md`), and revenue never comes from the
   browser. Send `useMira().anonymousId` to the backend with the request that creates the order.
8. **Check:** `createMiraPlugin({ key, debug: true })` logs what was dropped and why, and in the
   browser's network tab every batch is a `POST` to `/v1/batch` that answers 202. MIRA FIVE then
   shows the source receiving: Sources in the dashboard, or `get_source_health` through MIRA
   FIVE's MCP server.

**Rules**

- **Money** is sent only from the server: integer minor units plus an ISO 4217 currency
  (`amount: 1999, currency: "EUR"` is 19.99 EUR), never floats.
- **Count once:** give money an `entryId` from the payment provider (`stripe:in_123`), so the
  Stripe connector and retries do not double it. Give business events a stable id:
  `eventId: await eventIdFor("order:123:paid")`. The same key gives the same id in every SDK.
- **Personal data** never goes into event names or properties.
- **Never block on analytics:** event methods return nothing, never throw, and batch on their
  own. Do not `await` or `try` them.
- **Vue:** install the plugin once and use `useMira()` below it; never call `createMira()` in a
  component. Without the plugin, or on a server, `useMira()` returns a stand-in that does nothing.
- **A/B tests:** the test is set up in MIRA FIVE (`save_experiment` through its MCP server), the variants
  are your code. `const variant = useVariant("hero-video")` is `undefined` while it is being drawn (keep the
  place then), later `"control"` or another key. It reports by itself that the person sees it, so call
  it in the component that shows the difference.
- **Server events and visitors:** pass the browser's `mira.anonymousId` to the server and set it
  as `anonymousId` on server events, so a purchase joins the visit and its source.
