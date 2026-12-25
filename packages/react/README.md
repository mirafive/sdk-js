# @mirafive/react

MIRA FIVE for React: consent-aware analytics and revenue attribution with one provider and three
hooks. Built on [`@mirafive/web`](https://github.com/mirafive/sdk-js/tree/main/packages/web), which follows your
consent banner and captures pageviews (also on client-side navigation) on its own. Safe for
server rendering and StrictMode; no dependencies besides MIRA FIVE's own.

On Next.js use [`@mirafive/next`](https://github.com/mirafive/sdk-js/tree/main/packages/next), on TanStack Start
[`@mirafive/tanstack`](https://github.com/mirafive/sdk-js/tree/main/packages/tanstack): same API, plus server helpers.

## Install

```sh
npm install @mirafive/react   # or: bun add, pnpm add, yarn add
```

React 18 or 19.

## Quickstart

```tsx
// main.tsx
import { MiraProvider } from "@mirafive/react";

createRoot(root).render(
  <MiraProvider publicKey={import.meta.env.VITE_MIRAFIVE_KEY}>
    <App />
  </MiraProvider>,
);
```

```tsx
// anywhere below
import { useIdentify, useMira, useTrackOnMount } from "@mirafive/react";

function Pricing() {
  const mira = useMira();
  useTrackOnMount("pricing_viewed");
  return <button onClick={() => mira.track("signup_started", { plan: "pro" })}>Start</button>;
}

function Session() {
  const { user, loading } = useSession(); // your own auth
  // undefined while you do not know yet, null when nobody is signed in.
  const userId = loading ? undefined : (user?.id ?? null);
  useIdentify(userId, { plan: user?.plan }, { externalIds: { stripe_customer: user?.stripeId } });
  return null;
}
```

The `null` matters after a sign-out that loads a new page: without it the page keeps the person who
was signed in, and whoever uses that device next counts as them.

## API

| Export                                              | What it does                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `<MiraProvider publicKey="mira_pk_…" {...options}>` | Starts the client in the browser, once per page, from an effect (rendering has no side effects; calls made before the start are kept). Takes every `@mirafive/web` option (`host`, `consent`, `autocapture`, `adapters`, `debug`), or `client` for one you made with `createMira()`. The first render's options and key stay. (`key` is reserved by React, hence `publicKey`.) |
| `useMira<Events>()`                                 | The client: `track`, `page`, `identify`, `group`, `survey`, `consent`, `reset`, `flush`, `status`, `anonymousId`. On a server or without a provider, a stand-in that does nothing.                                                                                                                                                                                             |
| `useIdentify(userId, traits?, options?)`            | `identify` when a user id appears or changes, `reset` when it goes away, `identify(null)` for `null` (nobody is signed in). `undefined` means not known yet and does nothing. `options.externalIds` links the person's ids in other systems (`stripe_customer`, `revenuecat_app_user`, `shopify_customer`, `shopware_customer`).                                               |
| `useVariant(experiment)`                            | Which variant of an A/B test this visitor sees: `undefined` while it is being drawn, then `control` or another key. Reports by itself that the person sees it.                                                                                                                                                                                                                 |
| `useTrackOnMount(name, properties?)`                | One event per mount, also under StrictMode. `$non_interaction: true` marks an event the person did not cause.                                                                                                                                                                                                                                                                  |
| `eventIdFor(key)`                                   | A stable event id for a business key (`await eventIdFor("order:123:paid")`), the same in every SDK.                                                                                                                                                                                                                                                                            |

Typed events: `useMira<{ signup_started: { plan: "free" | "pro" } }>()` checks names and
properties. Everything about consent, automatic events and delivery is in the
[`@mirafive/web` README](https://github.com/mirafive/sdk-js/tree/main/packages/web#readme).

## For AI coding assistants

How to add MIRA FIVE to a React app (Vite or any other React setup) with this version of
`@mirafive/react`: the setup in order, then the rules that hold for every MIRA FIVE SDK. Every
option and the full API are in this package's `README.md`. On Next.js use `@mirafive/next`, on
TanStack Start `@mirafive/tanstack`.

**Setup, in this order**

1. **Install:** `npm install @mirafive/react`, with the project's own package manager. It needs
   React 18 or 19.
2. **Keys:** the public key (`mira_pk_…`) goes into the browser env variable the bundler exposes,
   for Vite `VITE_MIRAFIVE_KEY`, read as `import.meta.env.VITE_MIRAFIVE_KEY` and passed as
   `publicKey`. The secret key (`mira_sk_…`) never goes into a React app, a `VITE_` variable or
   the repository: the person puts it into the server's environment as `MIRAFIVE_SECRET_KEY`;
   never ask for it in a conversation. The SDK refuses a secret key in the browser. A host that
   MIRA FIVE's setup names is the provider's `host` prop; without one the default is right. The
   SDK sends from a development server too; leave the key out of the local env file to keep
   local visits out.
3. **Browser:** render `<MiraProvider publicKey={import.meta.env.VITE_MIRAFIVE_KEY}>` once near
   the root, around `<App />`. Page views, client-side navigation, engagement, outbound clicks,
   downloads and form submits are sent from then on; write no code for them.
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
   browser, `useTrackOnMount("pricing_viewed")` for a view. A result that must count exactly once
   (a sign-up, a lead, an order) is sent from the server, step 7. Which events count as
   conversions is set in MIRA FIVE, not in code.
7. **Server:** this package sends nothing from a server. Revenue and server events come from the
   app's backend with `@mirafive/node` (read its `AGENT_GUIDE.md`), and revenue never comes from
   the browser. Send `useMira().anonymousId` to the backend with the request that creates the
   order.
8. **Check:** `<MiraProvider debug>` logs what was dropped and why, and in the browser's network
   tab every batch is a `POST` to `/v1/batch` that answers 202. MIRA FIVE then shows the source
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
- **React:** render `<MiraProvider>` once near the root and use `useMira()` below it. Never call
  `createMira()` or `sharedMira()` during render; the provider starts the client in an effect.
- **A/B tests:** the test is set up in MIRA FIVE (`save_experiment` through its MCP server), the variants
  are your code. `const variant = useVariant("hero-video")` is `undefined` while it is being drawn (keep the
  place then), later `"control"` or another key. It reports by itself that the person sees it, so call
  it in the component that shows the difference.
- **Server events and visitors:** pass the browser's `mira.anonymousId` to the server and set it
  as `anonymousId` on server events, so a purchase joins the visit and its source.
