# Changelog

## 2.9.0 — 2026-12-25

### Added

- A/B tests: `await mira.variant("hero-video")` answers which variant the visitor sees, and
  `mira.exposed("hero-video")` reports that they see it. MIRA FIVE draws and keeps the answer the same
  for a person; without consent it holds for the day and nothing is stored on the device. It is
  `control` when the test does not run or no answer comes within 0.8 seconds. On the script tag,
  `mira("variant", "hero-video", callback)`. `?mira_variant=hero-video:video` shows a variant for checking.
- `mira-experiments@<version>.js` (1 kB), a file of its own that loads the first time a page asks for a
  variant.

### Changed

- `mira.js` grows by 0.3 kB, to 9.3 kB.
- Requires `@mirafive/protocol` 2.10.0.

## 2.8.1 — 2026-12-24

### Fixed

- A recording lost the end of a page on which much had changed, up to 30 seconds of it. On leaving a
  page the rest was sent uncompressed, and what did not fit a beacon stayed behind. It is now
  compressed at once and fits.

## 2.8.0 — 2026-12-23

### Added

- `identify(null)`: nobody is signed in. It forgets a person whom an earlier page named, so a sign-out
  that loads a new page counts too, and changes nothing for a visitor who never signed in. On the
  script tag, `mira("identify", null)`.
- `track(name, properties, { eventId })`: the same id as your server's event about the same fact, so
  it counts once. `eventIdFor` makes one.
- The script tag has `window.mira.anonymousId` and `window.mira.status`, as the README said all along.
- The files the script tag loads carry its `nonce`, so a content security policy with nonces no longer
  keeps out the consent banners' code.

### Changed

- Another person signing in on the same page (`identify` with another id) starts a new anonymous id.
- The site's open tabs follow each other: a sign-in, a sign-out and a "no" in one of them count in all.
- A page that only replaces the query of its own address (a search field, campaign tags cleaned away)
  is still the same page view. A page that comes back from the browser's back-forward cache is a new
  one.
- A batch holds at most 60 kB, so it always fits a beacon and the ingest's limit.
- The traits of a person who signs out leave the device at once, also while events still wait.
- `debug` also shows which events the server refused, and lists of objects that were left out.
- Requires `@mirafive/protocol` 2.9.0.

### Fixed

- The first pageview waited up to a second for the consent banner and was lost when the visitor left
  before. When the address changed meanwhile (a redirect, tags removed), it lost its campaign tags and
  click ids. Address, referrer, title and time are now taken at the start; only the sending waits, and
  no longer than the page is there.
- Events sent by beacon counted as delivered although the browser takes a beacon offline too. They are
  now sent once more, on the page when it is shown again or, with consent, by the next page. The
  server counts each once.
- A Consent Mode `default` for some regions was read as the answer for everybody, so a visitor in
  Germany could count as having agreed. It now leaves the question open until an `update`. A
  `default` that comes after an `update` no longer overrides it.
- A "no" at the start of a visit left the ids of an earlier visit on the device.
- `group` traits given before consent were never sent.
- An event too large for a beacon held back all events behind it.
- A queued call that throws, or one bad event, no longer stops the SDK for the whole page.
- `destroy()` left `fetch` and `XMLHttpRequest` wrapped by the behavior signals.

## 2.7.0

### Added

- The visitor's anonymous id goes to embedded Calendly, Cal.com, Typeform and Tally widgets and
  forms by itself, so the webhook such a tool sends when someone books or submits finds the visit
  it belongs to, with no code on the page. Only with analytics consent, and only on a page that
  embeds one of the four tools: `mira.js` looks for their frames and embed scripts and then loads
  `mira-handoff@<version>.js` (1.5 kB gzip; with npm, `createMira` imports it as a chunk of its
  own). The file puts the id into the tool's own place in frames and in the placeholders the embed
  scripts read, also for what the page adds later:
  - Calendly: `salesforce_uuid`, the only field Calendly passes from the page to its webhook. A
    page that already uses it for Salesforce keeps its own value, and that booking joins no visit.
  - Cal.com: `metadata[mira_aid]`, also in `data-cal-config`.
  - Typeform: `mira_aid` in the URL fragment and in `data-tf-hidden`; the form needs a hidden
    field `mira_aid`.
  - Tally: `mira_aid` in the query; the form needs a hidden field `mira_aid`.

  A frame the visitor has not used yet is replaced by a copy with the id; a frame they used is never
  touched. When consent is withdrawn or `reset()` runs, links and placeholders lose the id again.
- `handoffLinks: true` (script tag: `data-handoff-links="true"`) also puts the id into plain links
  to these tools (`a[href]`), and `mira.js` then looks for those links too. Off by default: a link
  can be copied and passed on with the id in it.
- `survey()` takes `externalRef`, sent as `external_ref`: the order an answer follows when it is
  asked after the purchase (the `entryId` of the order's revenue, or `shopify:order-<id>`). The
  answer then counts for that order although it came later; before, only an answer sent within 5
  seconds of its conversion counted for it.

### Changed

- `mira.js` is about 9.0 kB gzip (was 8.8 kB), for the loader of the handoff file; its budget is
  unchanged.

## 2.6.2

### Added

- The package ships `AGENT_GUIDE.md`: the setup in order and the rules for AI coding assistants,
  for an agent that installs `@mirafive/web` in a project. The README's "For AI coding assistants"
  section is the same text.

## 2.6.1

### Fixed

- Session recordings and behavior signals blank IBANs in any case, and keep ids that only look
  like one: requires `@mirafive/protocol` 2.8.1, whose `redactPii` checks the country, the length
  and the check digits.

## 2.6.0

### Added

- `mira.destroy()`: ends an instance for an app that unmounts it. What is waiting is sent as on a
  page hide, then its listeners, timers, banner subscription and history patch are removed, a
  recording stops (sending what it has) and the behavior signals detector removes its page
  listeners. Every call after it is ignored.

### Changed

- Requires `@mirafive/protocol` 2.8.0.
- `createMira` outside a browser (server rendering) returns the client that does nothing
  (`createNoopMira`), instead of an instance that failed on its first call.
- `identify` and `group` refuse an id over 200 characters instead of cutting it: a shorter id is
  someone else's.
- `mira.js` is about 8.8 kB gzip (was 8.5 kB), for the fixes below and `destroy()`.

### Fixed

- `survey()` keeps its own fields within the 64 properties, so the ingest never rejects it for too
  many properties.
- The context stays within the ingest's limits: the page URL and referrer are cut to 4096
  characters, the title and client hints to 2048, the time zone to 64, and a screen or viewport
  over 20 000 pixels (a page zoomed far out) is left out. Event names with control characters are
  not sent. Strings are never cut inside a character.
- `keepalive` and `sendBeacon` are measured in UTF-8 bytes, so a batch with umlauts or emoji no
  longer goes over the browser's 64 KiB limit.
- `Retry-After` as an HTTP date is honoured; any wait is capped at 5 minutes.
- Calls before `init` are kept up to 1000, and dropped when the instance is destroyed.
- A consent banner callback (Consent Mode's `dataLayer.push`, a TCF or consentmanager event) can
  no longer throw into the banner's or Google's code when its data is malformed.

## 2.5.0 — 2026-11-28

### Changed

- The script tag loads only what a page needs. `mira.js` keeps how each consent banner is
  detected; the code that follows a banner is `mira-consent@<version>.js`, loaded once a banner is
  detected, and Shopify mode (Shopify's consent, the cookie and the cart attribute) is
  `mira-shopify@<version>.js`, loaded only with `data-consent="shopify"`. Both sit beside the
  script like the recorder, are pinned by integrity hashes in `mira.js` and cached for a year. A
  page without a known banner and without Shopify mode loads neither. A first-party proxy forwards
  them like the script; a self-hosted `mira.js` without them stays at T0. See the README, Script
  files.
- The script files are minified by terser (Bun still bundles them): about 6% smaller, gzip and
  brotli alike.
- `mira.js` is 8.5 kB gzip (8,525 bytes, was 11,390): 20.0 kB minified, was 29.3 kB. On a Shopify
  storefront `mira.js` and `mira-shopify` together are 10.2 kB gzip, cached for a year after the
  first page. The CI budget is 9,216 bytes.
- Pixel mode (`mira-shopify-pixel.js`) no longer carries the consent banners' code, Shopify's
  storefront code or autocapture: 7.4 kB gzip, was 11.7 kB.
- The transport is a function instead of a class.

### Fixed

- The first automatic pageview keeps waiting (up to 1 s) when a banner or Shopify reports
  "unknown" while nothing has changed yet: such a report no longer sends it at T0 just before the
  answer arrives.

## 2.4.0 — 2026-11-28

### Added

- Behavior signals, for projects that detect them (on by default on the server): rage clicks,
  dead clicks, abandoned forms, errors and slow pages, sent as `$rage_click`, `$dead_click`,
  `$form_abandon`, `$error` and `$slow_page` events of every visit, recorded or not. The server's
  answer to a batch carries their numbers (`signals`, `@mirafive/protocol` 2.6.0); only then does
  the SDK load its detector, a separate file: `mira-signals@<version>.js` beside the script tag
  (pinned by an integrity hash in `mira.js`) or a chunk `createMira` imports dynamically. They are
  T0: nothing is read from or written to the device. Never a field's value, never a request's
  query, body or headers; labels and messages pass the PII guard and are left out on masked
  pages. `autocapture: { signals: false }` turns them off on a page. See the README, Behavior
  signals.

### Changed

- The script tag's loader of sibling files is shared by the recorder and the signals detector.
  `mira.js` is 11.1 kB gzip (11,390 bytes, 230 more than 2.3.0: the loader and the detector's
  integrity hash); the CI budget is 11,520 bytes.

## 2.3.0 — 2026-11-28

### Added

- Session recording, for projects that record sessions: the server's answer to a batch says
  whether this visit is recorded (`replay`, `@mirafive/protocol` 2.5.0), and only then, with
  analytics consent, the SDK loads its recorder, a separate file: `mira-recorder@<version>.js`
  beside the script tag (pinned by an integrity hash in `mira.js`), or a chunk that `createMira`
  imports dynamically. It records with `@rrweb/record` 2.2.2, bundled into it, so the package still
  depends on nothing but `@mirafive/protocol`. Masking happens in the browser: every input shows a
  fixed mask, passwords, payment fields and one-time codes are never recorded, `data-mira-mask`,
  `data-mira-block` and `data-mira-ignore`, the project's masking mode and page patterns, and the
  PII guard over text and attributes. Console errors, uncaught exceptions and failed requests are
  recorded beside the page. Chunks go one at a time in the background; a refusal or a slow upload
  stops the recording, never the page. Withdrawing analytics consent stops recording and asks the
  server to delete the session's recording. See the README, Session recording.
- A recording is one stream per tab: two tabs of one visit share the server's session, so each
  tab names itself with a random id and numbers its chunks from 0. The tab keeps `mira_replay` in
  `sessionStorage` while a session is recorded (T1 only): the decision, the tab's id and its next
  chunk number, so the next page records from its first moment in the same stream. Beside it,
  `mira_replay_live` marks that a page of the tab records now; it goes on `pagehide`. A tab whose
  `sessionStorage` the browser copied from a tab still open (a duplicated tab, `window.open`, a
  link that keeps the opener) finds the mark and records as a new tab. A page back from the
  back-forward cache goes on after the pages in between, from a new full snapshot. Withdrawn
  consent removes both.
- The transport reads the body of a batch's `202`; until now it read only the status.

### Changed

- The script tag grew from 9.9 to 10.9 kB gzip (10,122 to 11,160 bytes): the answer, the consent
  hook and the loader; the recorder itself is 29 kB gzip in its own file. The pixel file is
  11.7 kB (11,785 to 11,971 bytes) and never records. CI's budget for the script tag is now 11 kB.
- Requires `@mirafive/protocol` 2.5.0.
- What recording costs a page, measured with a 4× CPU slowdown at a phone's viewport (median of
  5 to 7 runs, against the same page without recording): LCP +4 to +20 ms, CLS unchanged, INP
  +16 ms; blocking time +8 ms on a page of about 4,500 nodes and +233 ms on one of about 27,000,
  nearly all of it the full snapshot, which rrweb takes in one task when the browser is idle.

## 2.2.0 — 2026-11-23

### Added

- Shopify, opt-in: `data-consent="shopify"` (`consent: 'shopify'`) follows the Customer Privacy API
  on a storefront. A banner on the page (even one still loading) decides instead and Shopify's
  answer is not used; one that appears later takes over then. It is never detected on its own, so a
  Shopify page without the option behaves as before.
- With the option and analytics consent, the tag writes the visitor's id to the cookie `mira_aid`
  and the cart attribute `_mira_aid` (the order's `note_attributes`; visible in the theme's
  `cart.attributes` and in the admin), so checkout and server connectors join the visit. Consent
  that is not given removes the cookie and empties the attribute, also on a later page or when the
  request was lost with the closing page (the tab keeps a record until a clear succeeded). Cart
  writes go through one queue, so the last wish wins.
- The script does not decide once whether Shopify's API is there. One that runs before Shopify's
  head scripts looks again at `DOMContentLoaded` and every 100 ms for five seconds, asks with
  `loadFeatures` when that is all there is (an error is logged once and the look goes on; an answer
  that comes later is still heard), and wires the cookie and cart attribute as soon as Shopify is
  there: at the first consent change, or at the page's `DOMContentLoaded` or `load` when a banner of
  another kind decided before Shopify's scripts ran. Wiring on the way to a "no" writes no id. Until the API answers, consent stays unknown and nothing is stored. A decision made
  before the script looked is read from the API's current state; after the five seconds only a new
  decision (or a late `loadFeatures` answer) is heard. A broken API is a warning, never an error.
- Pixel mode for Shopify custom pixels, its own file `mira-shopify-pixel.js` (also
  `startShopifyPixel`): `analytics.subscribe('all_standard_events', (event) => mira('shopifyEvent', event))` and `mira('shopifyPixel', { init, browser, customerPrivacy, key })`; an event gets the time Shopify gave it (within an hour of now). A signed-in customer is identified as `shopify:<id>` (theme and pixel alike), never the bare id, which could collide with the shop's own user ids.
  The page comes from each event's `context.document`, the visitor's id through `browser.cookie`,
  consent from `init.customerPrivacy` and `customerPrivacy.subscribe` (`api.customerPrivacy` in the
  pixel editor). Shopify's standard events are sent as `product_viewed`, `product_added_to_cart`,
  `checkout_started`, `payment_info_submitted` and `checkout_completed`, with no money: revenue
  comes from the shop's server. Pageviews are for checkout pages unless `pages: 'all'`.
- `onAnonymousId`, an option for platform integrations: called when analytics consent makes a
  visitor id or `reset` makes a new one, and with `undefined` whenever consent is denied.

### Changed

- The script tag grew from 8.4 to 9.9 kB gzip; the pixel file is 11.5 kB (its own build budget is 12 kB) (the Shopify adapter and the cart hook).
- `consent` also accepts `'shopify'`. A `consent` call made before `init` (also one queued before
  the script loaded) is now `init`'s own choice, not a call after it, so a CMP's or Consent Mode's
  grant cannot come first.

## 2.1.1 — 2026-11-23

### Fixed

- Types only: 2.1.0 changed the type of `track`'s properties, so code that forwards the properties
  of any event (`properties?: Events[Name]`) no longer compiled. `track` has its 2.0 signature
  again, and `$non_interaction` with typed events is a second overload. The script is unchanged.

## 2.1.0 — 2026-11-23

### Added

- Every `$engagement` names the page view it measures (`page_event_id`, the `event_id` of that
  `$pageview`). The server counts it for that page view's visit, also when a tab is shown again an
  hour later or the event is sent late from the saved queue. Nothing else changes, and a server
  before this field ignores it. After consent changes tier or `reset()` is called, an
  `$engagement` names no page view, so it never ties events across that line.
- `$non_interaction: true` keeps an event of your own from starting a visit. `track` accepts it
  with typed events too, and the README documents it.

### Changed

- Requires `@mirafive/protocol` 2.4.0, which adds the field.

## 2.0.3 — 2026-11-10

### Changed

- Requires `@mirafive/protocol` 2.3.0, which adds the types of the person erasure the server SDKs
  call. The browser SDK has no new method: erasing a person needs the secret key, which never
  belongs in a browser.

## 2.0.2 — 2026-11-10

### Changed

- Requires `@mirafive/protocol` 2.2.1 (was `^2.0.0`), so an install resolves the protocol it is
  tested with.
- Built and checked with oxfmt 0.78 and oxlint 1.93. The script tag is unchanged in behaviour.

## 2.0.1 — 2026-11-10

### Fixed

- Without analytics consent (T0), events no longer carry `context.locale`: the SDK does not read
  `navigator.language` at all until consent is given. The server takes a T0 visitor's language
  from the request's `Accept-Language`, as the consent tiers say. With analytics consent the
  locale is sent as before (`de-DE`), now capped at the protocol's 35 characters.

## 2.0.0 — 2026-11-08

A rewrite for the current MIRA FIVE platform: consent tiers, the revenue ledger, touchpoints and
the `/v1/batch` wire format.

### Added

- follows Usercentrics, Cookiebot, consentmanager, CCM19, Borlabs, any TCF 2.2 CMP and
  Google Consent Mode; Global Privacy Control; `survey()` touchpoints; `anonymousId` to join server
  events to the visit; typed event maps; refuses secret keys; the script tag with a stub queue.

### Migrating from 1.x

- **Keys:** projects have a public key (`mira_pk_…`, browser and apps) and a secret key
  (`mira_sk_…`, servers). `mf_…` website and secret keys are gone. Every SDK refuses the wrong
  kind of key with a clear message.
- **Host:** `https://events.mirafive.io` (was `collect.mirafive.io`).
- **Environment:** `MIRAFIVE_SECRET_KEY` and `MIRAFIVE_HOST` on servers; the public key as
  `NEXT_PUBLIC_MIRAFIVE_KEY`, `VITE_MIRAFIVE_KEY`, `PUBLIC_MIRAFIVE_KEY` (Astro),
  `NUXT_PUBLIC_MIRAFIVE_KEY` or `MIRAFIVE_PUBLIC_KEY` (PHP templates).
- **Consent:** there are no modes any more. The browser SDK follows the site's consent banner
  (`consent: "auto"`) and collects what each tier allows: cookieless without consent, an
  anonymous id with analytics consent, a user with `identify`. Server events carry the consent
  they were collected under (default `not_applicable`).
- **Revenue:** `revenue()` on the server SDKs, in integer minor units with an ISO currency,
  `entryId` (replaces `payment_id`), `entryKind`, fees, tax, refunds and subscriptions. Revenue
  properties on plain events are no longer read.
- **Plugins:** the browser SDK has no plugins. Pageviews, SPA navigation, engagement, outbound
  clicks, downloads and form submits are on by default and switched with `autocapture`.
