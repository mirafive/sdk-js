# @mirafive/astro

MIRA FIVE for Astro: one integration line puts consent-aware analytics on every page. Astro
bundles the SDK with your own code (no third-party script tag), view transitions count as
pageviews, and your scripts share the same client. Built on
[`@mirafive/web`](https://github.com/mirafive/sdk-js/tree/main/packages/web); no other dependencies.

## Install

```sh
npx astro add @mirafive/astro   # or: npm install @mirafive/astro, then add it to integrations
```

```js
import mirafive from "@mirafive/astro";
// astro.config.mjs
import { defineConfig } from "astro/config";

export default defineConfig({
  integrations: [mirafive()], // reads PUBLIC_MIRAFIVE_KEY
});
```

```sh
# .env
PUBLIC_MIRAFIVE_KEY=mira_pk_…
```

## Options

| Option        | Default                                                   | Meaning                                                                                        |
| ------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `key`         | `PUBLIC_MIRAFIVE_KEY`                                     | The project's public key. A secret key is refused at build time.                               |
| `host`        | `PUBLIC_MIRAFIVE_HOST`, else `https://events.mirafive.io` | The ingest origin.                                                                             |
| `consent`     | `"auto"`                                                  | Follow the consent banner, `"shopify"` on a Shopify storefront, or `{ analytics, marketing }`. |
| `autocapture` | all on                                                    | `false`, or `{ pageviews, spa, engagement, outbound, downloads, forms, signals }`.             |
| `debug`       | `false`                                                   | Logs dropped events and failed batches to the console.                                         |
| `dev`         | `true`                                                    | Send from `astro dev` too. `false` keeps local work out of your numbers.                       |

Every other `@mirafive/web` option that fits into a page's settings works too. Options that are
code (`adapters`, `onAnonymousId`) cannot be written into a page and are left out.

**Under `astro dev`** the integration sends, like every MIRA FIVE SDK, so you see a new setup's
first events in the dashboard right away. Pass `dev: false`, or leave `PUBLIC_MIRAFIVE_KEY` out of
your local `.env`, to keep local work out of your numbers.

**View transitions:** with `<ClientRouter />` (`<ViewTransitions />` before Astro 5), each
navigation is a pageview once the new page is shown (`astro:page-load`); the first load counts
once.

## Your own events

```astro
<button id="signup">Sign up</button>
<script>
  import { mira } from "@mirafive/astro/client";
  document.querySelector("#signup")?.addEventListener("click", () => {
    mira.track("signup_started", { plan: "pro" });
  });
</script>
```

On a page that is rendered for a signed-in user call `mira.identify(userId)`, and on one where nobody
is signed in `mira.identify(null)`: without it a sign-out that loads a new page keeps the old user.

`mira` is the page's one client, with the full [`@mirafive/web` API](https://github.com/mirafive/sdk-js/tree/main/packages/web#api).
In code that runs during server rendering it is a stand-in that does nothing.

## Server events

Endpoints, Actions and middleware send revenue and server events with
[`@mirafive/node`](https://github.com/mirafive/sdk-js/tree/main/packages/node): one client per
process (secret key from `MIRAFIVE_SECRET_KEY`). On a serverless adapter, `await mira.flush()`
before the response, or hand it to the platform's `waitUntil`.

## For AI coding assistants

How to add MIRA FIVE to an Astro site with this version of `@mirafive/astro`: the setup in order,
then the rules that hold for every MIRA FIVE SDK. Every option and the full API are in this
package's `README.md`.

**Setup, in this order**

1. **Install:** `npx astro add @mirafive/astro`, or install the package with the project's own
   package manager and add `mirafive()` to `integrations` in `astro.config.mjs`. It needs Astro 4
   or later.
2. **Keys:** the public key (`mira_pk_…`) goes into `.env` as `PUBLIC_MIRAFIVE_KEY`. The secret
   key (`mira_sk_…`) never goes into this package, a `PUBLIC_` variable or the repository: the
   person puts it into the server's environment as `MIRAFIVE_SECRET_KEY` for step 7; never ask for
   it in a conversation. `mirafive()` refuses a secret key at build time. A host that MIRA FIVE's
   setup names is `PUBLIC_MIRAFIVE_HOST`; without one the default is right. The integration sends
   from
   `astro dev` too; pass `mirafive({ dev: false })`, or leave the key out of the local `.env`, to
   keep local visits out of the numbers.
3. **Browser:** `mirafive()` in `integrations` puts the SDK on every page, bundled by Astro. Page
   views (also with `<ClientRouter />` view transitions), engagement, outbound clicks, downloads
   and form submits are sent from then on; write no code for them.
4. **Consent:** keep the default `consent: "auto"`. The SDK follows the site's consent banner
   (Usercentrics, Cookiebot, consentmanager, CCM19, Borlabs, any TCF 2.2 CMP, Google Consent
   Mode). Without consent it stores nothing on the device and still counts, so never load or gate
   it behind consent yourself. Call `mira.consent({ analytics, marketing })` only for a banner the
   site built itself.
5. **Identify:** in a page script, after sign-in, `mira.identify("user_42", { plan: "pro" })`, and
   `mira.reset()` on sign-out; `mira` is imported in step 6. Where a sign-out loads a new page,
   call `mira.identify(null)` on pages on which nobody is signed in, else the next person on the
   device counts as the one before. The id is the site's own user id, never an email; email, name
   and phone go into the traits, which MIRA FIVE encrypts at rest.
6. **Events:** in a `<script>` of a component or page, `import { mira } from
   "@mirafive/astro/client"`, then `mira.track("signup_started", { plan: "pro" })` for what a
   person does in the browser. A result that must count exactly once (a sign-up, a lead, an
   order) is sent from the server, step 7. Which events count as conversions is set in MIRA
   FIVE, not in code.
7. **Server:** this package sends nothing from a server. Endpoints, Actions and middleware use
   `@mirafive/node` (read its `AGENT_GUIDE.md`), and revenue never comes from the browser. Send
   `mira.anonymousId` to the endpoint with the request that creates the order. On a serverless
   adapter, `await` the node client's `flush()` before the response, or hand it to the
   platform's `waitUntil`.
8. **Check:** `mirafive({ debug: true })` logs what was dropped and why, and in the browser's
   network tab every batch is a `POST` to `/v1/batch` that answers 202. MIRA FIVE then shows the
   source receiving: Sources in the dashboard, or `get_source_health` through MIRA FIVE's MCP
   server.

**Rules**

- **Money** is sent only from the server: integer minor units plus an ISO 4217 currency
  (`amount: 1999, currency: "EUR"` is 19.99 EUR), never floats.
- **Count once:** give money an `entryId` from the payment provider (`stripe:in_123`), so the
  Stripe connector and retries do not double it. Give business events a stable id:
  `eventId: await eventIdFor("order:123:paid")`. The same key gives the same id in every SDK.
- **Personal data** never goes into event names or properties.
- **Never block on analytics:** event methods return nothing, never throw, and batch on their
  own. Do not `await` or `try` them.
- **Astro:** your scripts import `mira` from `@mirafive/astro/client`; never call `createMira()`
  yourself. Options that are code (`adapters`, `onAnonymousId`) cannot be passed to `mirafive()`.
- **A/B tests:** the test is set up in MIRA FIVE (`save_experiment` through its MCP server), the variants
  are your code. In a page's script, `const variant = await mira.variant("hero-video")` answers
  `"control"` or another key, never rejects and takes at most 0.8 seconds; call
  `mira.exposed("hero-video")` once the person can see the difference, for the control too. Render the
  control and keep the place of what changes, so nothing jumps.
- **Server events and visitors:** pass the browser's `mira.anonymousId` to the server and set it
  as `anonymousId` on server events, so a purchase joins the visit and its source.
