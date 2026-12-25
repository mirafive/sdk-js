# @mirafive/web: guide for coding agents

How to add MIRA FIVE to a website or web app with this version of `@mirafive/web`, as a script tag
or with `createMira`: the setup in order, then the rules that hold for every MIRA FIVE SDK. Every
option and the full API are in this package's `README.md`. For React, Next.js, TanStack Start,
Vue, Nuxt or Astro install that framework's package instead; it wraps this one.

**Setup, in this order**

1. **Install:** a site without a build step uses the script tag MIRA FIVE shows for the source
   (Sources in the dashboard), with the project's key in it, in the `<head>` of every page; the
   README's "Script tag" section shows its shape and attributes. An app with a bundler runs
   `npm install @mirafive/web`, with the project's own package manager.
2. **Keys:** the public key (`mira_pk_…`) is `data-key` on the tag, or `key` in
   `createMira({ key })`. The secret key (`mira_sk_…`) never goes into a page: the SDK refuses it,
   logs an error and sends nothing. The person puts it into the backend's environment as
   `MIRAFIVE_SECRET_KEY`; never ask for it in a conversation. A host that MIRA FIVE's setup names
   is `host` in `createMira` (`data-host` on the tag); without one the default is right. The SDK
   sends from a development server too; leave the key out of local pages to keep local visits
   out of the numbers.
3. **Browser:** with the tag there is nothing more to write. With npm, call
   `export const mira = createMira({ key })` once in a module and import `mira` everywhere else.
   Page views (also client-side navigation), engagement, outbound clicks, downloads and form
   submits are sent from then on; write no code for them.
4. **Consent:** keep the default `consent: "auto"` (`data-consent="auto"`). The SDK follows the
   site's consent banner (Usercentrics, Cookiebot, consentmanager, CCM19, Borlabs, any TCF 2.2
   CMP, Google Consent Mode). Without consent it stores nothing on the device and still counts,
   so never load or gate it behind consent yourself. Call `mira.consent({ analytics, marketing })`
   (tag: `mira("consent", { analytics: true, marketing: false })`) only for a banner the site
   built itself. On a Shopify storefront the tag takes `data-consent="shopify"`.
5. **Identify:** after sign-in `mira.identify("user_42", { plan: "pro" })` (tag:
   `mira("identify", "user_42", { plan: "pro" })`), and `mira.reset()` on sign-out. Where a
   sign-out loads a new page, call `mira.identify(null)` (tag: `mira("identify", null)`) on every
   page on which nobody is signed in, else the next person on the device counts as the one before;
   call neither while the session still loads. The id is the site's own user id, never an email;
   email, name and phone go into the traits, which MIRA FIVE encrypts at rest.
6. **Events:** `mira.track("signup_started", { plan: "pro" })` (tag:
   `mira("track", "signup_started", { plan: "pro" })`) for what a person does in the browser;
   names starting with `$` are reserved. A result that must count exactly once (a sign-up, a lead,
   an order) is sent from the server, step 7. Which events count as conversions is set in MIRA
   FIVE, not in code.
7. **Server:** this package never sends revenue, and a public key cannot create it. Revenue and
   server events come from the backend with `@mirafive/node` (read its `AGENT_GUIDE.md`) or a
   framework package's server entry. Send `mira.anonymousId` (tag: `window.mira.anonymousId`, for
   example in a hidden form field) to the backend with the request that creates the order; it is
   `undefined` without analytics consent, and the event then still counts.
8. **Check:** `createMira({ key, debug: true })` (tag: `data-debug="true"`) logs what was dropped
   and why. In the browser's network tab every batch is a `POST` to `/v1/batch`, answered with
   status 202. MIRA FIVE then shows the source receiving: Sources in the dashboard, or
   `get_source_health` through MIRA FIVE's MCP server.

**Rules**

- **Money** is sent only from the server: integer minor units plus an ISO 4217 currency
  (`amount: 1999, currency: "EUR"` is 19.99 EUR), never floats.
- **Count once:** give money an `entryId` from the payment provider (`stripe:in_123`), so the
  Stripe connector and retries do not double it. Give business events a stable id, on the server
  `eventId: await eventIdFor("order:123:paid")`, in the browser
  `mira.track("signup", {}, { eventId: await eventIdFor("signup:42") })`. The same key gives the
  same id in every SDK.
- **Personal data** never goes into event names or properties.
- **Never block on analytics:** event methods return nothing, never throw, and batch on their
  own. Do not `await` or `try` them.
- **Content Security Policy:** put the site's nonce on both tags of the script tag; the SDK passes it
  on to the files it loads.
- **One client:** create it once per page, in one module, and import it; `createMira` outside a
  browser returns a client that does nothing, so server rendering needs no guard.
- **Booking and form tools:** the SDK puts the visitor id into embedded Calendly, Cal.com,
  Typeform and Tally widgets and forms by itself, with analytics consent; write no code for it.
  Plain links to them get it only with `handoffLinks: true` (tag: `data-handoff-links="true"`).
  Only Typeform and Tally forms need a hidden field named `mira_aid`.
- **A/B tests:** the test is set up in MIRA FIVE (`save_experiment` through its MCP server), the variants
  are your code. `const variant = await mira.variant("hero-video")` (tag:
  `mira("variant", "hero-video", callback)`) answers `"control"` or another key, never rejects and takes at
  most 0.8 seconds; call `mira.exposed("hero-video")` once the person can see the difference, for
  the control too. Leave the control in the page and keep the place of what changes, so nothing jumps.
- **Server events and visitors:** pass the browser's `mira.anonymousId` to the server and set it
  as `anonymousId` on server events, so a purchase joins the visit and its source.
