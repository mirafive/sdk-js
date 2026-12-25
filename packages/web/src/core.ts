import {
  cleanKnownExternalIds,
  cleanProperties,
  cutText,
  DEFAULT_HOST,
  LIMITS,
  touchpointChannels,
  trimHost,
  uuidv7,
  type ExternalIdType,
  type Properties,
  type TouchpointChannel,
  type WireEvent,
} from "@mirafive/protocol";

import { pageKey, samePath, type watchNavigation } from "./autocapture";
import type { Engagement, watchEngagement, watchInteractions } from "./behavior";
import { followBanners } from "./consent/follow";
import {
  fromChoice,
  UNKNOWN,
  type ConsentAdapter,
  type ConsentChoice,
  type ConsentStatus,
  type Host,
} from "./consent/types";
import { buildContext, readClientHints, type ClientHints, type PageInfo } from "./context";
import {
  CONTROL,
  type ExperimentsEnvironment,
  type ExperimentsFactory,
} from "./experiments/control";
import { field } from "./field";
import type { HandoffFactory, HandoffUpdate } from "./handoff/control";
import type { ReplayControl, ReplayEnvironment, ReplayFactory } from "./replay/control";
import type { Signals, SignalsEnvironment, SignalsFactory } from "./signals/control";
import { createStore, KEYS } from "./storage";
import { createTransport, type QueuedEvent, type Transport } from "./transport";

/**
 * Your events and their properties, for autocomplete and type checks:
 * `createMira<{ signup_started: { plan: "free" | "pro" } }>({ key })`.
 */
export type EventMap = Record<string, Record<string, unknown> | undefined>;

export interface MiraOptions {
  /** The project's public key (`mira_pk_…`). Never a secret key: those stay on your server. */
  key: string;
  /** Ingest origin. Default `https://events.mirafive.io`. */
  host?: string;
  /**
   * `'auto'` follows the CMP on the page (default); an object sets the state for custom banners.
   * `'shopify'` is for a Shopify storefront: it follows Shopify's Customer Privacy API (so the shop's
   * privacy settings and banner must be set up for its regions), switches to any other known
   * banner that appears, and shares the visitor's id with checkout (a cookie and the cart
   * attribute `_mira_aid`) when `window.Shopify` is there.
   */
  consent?: "auto" | "shopify" | ConsentChoice;
  /** What the SDK captures on its own; all on by default. `false` turns everything off. */
  autocapture?: boolean | AutocaptureOptions;
  /** The CMP adapters `'auto'` tries, in order. Pass a subset to keep the bundle small. */
  adapters?: readonly ConsentAdapter[];
  /** Logs dropped events and failed batches to the console. */
  debug?: boolean;
  /**
   * With analytics consent the visitor's id goes to embedded Calendly, Cal.com, Typeform and Tally
   * widgets and forms. `true` also puts it into plain links to these tools; off by default, since
   * a link can be copied and passed on with the id in it.
   */
  handoffLinks?: boolean;
  /**
   * For platform integrations (Shopify's cart attribute): called with the visitor's anonymous id
   * when analytics consent makes one or `reset` makes a new one, and with `undefined` whenever
   * consent is known not to be given, so an integration can remove what an earlier visit left.
   */
  onAnonymousId?: (anonymousId: string | undefined) => void;
}

export interface AutocaptureOptions {
  /** A pageview on load. */
  pageviews?: boolean;
  /** A pageview on each client-side navigation. */
  spa?: boolean;
  /** `$engagement` when the person leaves a page: engaged time and scroll depth. */
  engagement?: boolean;
  /** `$outbound_click` for links to other sites. */
  outbound?: boolean;
  /** `$file_download` for links to files (PDF, ZIP, …) and links with a `download` attribute. */
  downloads?: boolean;
  /** `$form_submit` with the form's id, name and action path. Never field values. */
  forms?: boolean;
  /**
   * Behavior signals (rage and dead clicks, abandoned forms, errors, slow pages) when the project
   * has them on: a file of their own, loaded only then.
   */
  signals?: boolean;
}

export interface IdentifyOptions {
  /** The person's ids in other systems, so connectors can link their money to this user. */
  externalIds?: Partial<Record<ExternalIdType, string>>;
}

export interface TrackOptions {
  /**
   * Report one fact from several places only once: the browser and your server send the event with
   * the same id, a UUID. `eventIdFor("order:123:paid")` makes a stable one from your own key.
   */
  eventId?: string;
}

/**
 * The answer to "How did you hear about us?", as a touchpoint the attribution models credit like
 * a visit. Needs a `channel` or a `source`.
 */
export interface SurveyInput {
  /** Where the person says they came from: `podcast`, `friend`, `instagram`. */
  source?: string;
  /** One of MIRA FIVE's channels, when your form maps answers to channels. */
  channel?: TouchpointChannel;
  medium?: string;
  campaign?: string;
  /** The answer as the person gave it, for example free text. It passes MIRA FIVE's PII guard. */
  answer?: string;
  /**
   * What the answer follows, when it is asked after the conversion: the `entryId` your server
   * sent with the order's revenue (`shop:order-1001`), or a Shopify order as `shopify:order-<id>`.
   * The answer then counts for that order although it came later.
   */
  externalRef?: string;
  properties?: Record<string, unknown>;
}

/** A location the site already has, for example from a "near me" search. */
export interface LocationInput {
  latitude: number;
  longitude: number;
}

export interface Mira<Events extends EventMap = EventMap> {
  init(options: MiraOptions): void;
  /** A manual pageview, for example `{ status: 404 }` on your not-found page. */
  page(properties?: Record<string, unknown>): void;
  /** A custom event. Names starting with `$` are reserved for MIRA FIVE. */
  track<Name extends keyof Events & string>(
    name: Name,
    properties?: Events[Name],
    options?: TrackOptions,
  ): void;
  /** `$non_interaction: true` marks an event the person did not cause: it starts no visit. */
  track<Name extends keyof Events & string>(
    name: Name,
    properties: Events[Name] & { $non_interaction?: boolean },
    options?: TrackOptions,
  ): void;
  /** A survey answer ("How did you hear about us?") as a touchpoint. */
  survey(input: SurveyInput): void;
  /**
   * Who is signed in, by your own user id. `null` says that nobody is: a user an earlier page named
   * is forgotten as on `reset()`, so a sign-out that loads a new page counts too; a visitor who
   * never signed in keeps their anonymous id. While your app still loads its session, call neither.
   */
  identify(
    userId: string | null,
    traits?: Record<string, unknown>,
    options?: IdentifyOptions,
  ): void;
  group(groupId: string, traits?: Record<string, unknown>): void;
  consent(choice: "auto" | "shopify" | ConsentChoice): void;
  /**
   * Which variant of an A/B test this visitor sees: `control`, or the key of another one. The test and
   * its variants are set up in MIRA FIVE; what a variant looks like is your code. It keeps its answer
   * for the visitor, never rejects, and is `control` when the test does not run or MIRA FIVE does not
   * answer within 0.8 seconds. `done` gets the answer too, for a page without promises. Call
   * `exposed` once the person can see it.
   */
  variant(key: string, done?: (variant: string) => void): Promise<string>;
  /**
   * The person sees the test now, in whichever variant, `control` included: from here on, what they do
   * counts for it. Reported once per page load, and not at all for who does not take part.
   */
  exposed(key: string): void;
  /**
   * A location the site already has (never one the SDK asks the browser for). Kept in memory and
   * sent only with analytics consent, rounded to 2 decimals (about 1 km). `null` forgets it.
   */
  setLocation(location: LocationInput | null): void;
  reset(): void;
  flush(): Promise<void>;
  /**
   * Ends this instance, for an app that unmounts it: what is waiting is sent as on a page hide,
   * then its listeners, timers, banner subscription and history patch are removed and a recording
   * stops. Every call after it is ignored.
   */
  destroy(): void;
  /** The consent the SDK currently works with (after Global Privacy Control). */
  readonly status: ConsentStatus;
  /**
   * This visitor's anonymous id, only with analytics consent (else `undefined`). Pass it to your
   * server, so server events (`@mirafive/node`, `anonymousId`) join this visitor's journey.
   */
  readonly anonymousId: string | undefined;
}

/** What Shopify mode gets from the instance. */
export interface ShopifyCore {
  /** The instance, for its `anonymousId`. */
  mira: Pick<Mira, "anonymousId">;
  /** Sets who hears the visitor's id, unless somebody does (the page's own hook). Returns who does. */
  hook: (hook?: MiraOptions["onAnonymousId"]) => MiraOptions["onAnonymousId"];
  /** Applies a consent. Never throws. */
  emit: (status: ConsentStatus) => void;
  adapters: readonly ConsentAdapter[];
  /** The core's banner follower, so Shopify's file of the script tag does not carry its own. */
  follow: typeof followBanners;
  warn: (message: string, error?: unknown) => void;
}

/** Shopify mode (`consent: 'shopify'`, `shopify/mode.ts`). Returns the function that ends it. */
export type ShopifyMode = (host: Host, core: ShopifyCore) => () => void;

/** What the SDK captures on its own besides pageviews. */
export interface CaptureParts {
  engagement: typeof watchEngagement;
  interactions: typeof watchInteractions;
  navigation: typeof watchNavigation;
}

/**
 * The parts an entry builds the SDK from, so each file carries only what it uses: the npm entry
 * passes them all, the script tag loads Shopify mode and the CMP adapters' subscriptions only
 * on a page that needs them, pixel mode passes neither nor autocapture. A missing part is a feature
 * the instance does not have.
 */
export interface Parts {
  /** The time an event gets. Pixel mode passes the time Shopify gave the event. */
  now?: () => Date;
  /**
   * Session recording: the script tag and the npm entry pass how they load the recorder file;
   * pixel mode passes none, so it never records.
   */
  replay?: ReplayFactory;
  /** Behavior signals: how the detector file loads; pixel mode passes none. */
  signals?: SignalsFactory;
  /** Handing the visitor's id to booking and form tools: how the handoff file loads. */
  handoff?: HandoffFactory;
  /** A/B tests: how the experiments file loads; without it every visitor sees `control`. */
  experiments?: ExperimentsFactory;
  /** The CMP adapters `consent: 'auto'` tries when the options name none. */
  adapters?: readonly ConsentAdapter[];
  /** Shopify mode: at hand (npm), or loaded the first time a page asks for it (script tag). */
  shopify?: () => ShopifyMode | Promise<ShopifyMode>;
  /** Engagement, SPA pageviews, outbound clicks, downloads and form submits. */
  capture?: CaptureParts;
}

/** How long the first automatic pageview waits for the CMP, so a returning visitor's pageview
 *  already carries their consent instead of a T0 pageview plus a `$consent_changed`. */
const CONSENT_WAIT_MS = 1_000;

/**
 * User and group ids: strings or numbers from the host page. One over 200 characters is refused,
 * never cut: a shorter id is someone else's.
 */
const idOf = (value: unknown) => {
  const id = typeof value === "string" || typeof value === "number" ? String(value) : "";
  return id.length > LIMITS.idLength ? "" : id;
};
const PERSIST_DELAY_MS = 500;
/**
 * Degrees within ±`max`, rounded to about 1 km as the ingest keeps them (docs/data-collection.md,
 * 2. Location), or NaN.
 */
const degrees = (value: unknown, max: number) =>
  typeof value === "number" && Math.abs(value) <= max ? Math.round(value * 100) / 100 : Number.NaN;
/** A page left within a second was not read; its `$engagement` would only be noise. */
const MIN_ENGAGED_MS = 1_000;

/**
 * Creates an SDK instance from its parts. Pass options to start it at once, or call `init` later;
 * calls made before `init` are kept and replayed. `host` is the window, injectable for tests.
 */
export function createCore<Events extends EventMap = EventMap>(
  options: MiraOptions | undefined,
  host: Host,
  parts: Parts,
): Mira<Events> {
  const { now = () => new Date(), replay: replayFactory, signals: signalsFactory, capture } = parts;
  let started = false;
  /** Destroyed: every call is ignored from now on. */
  let ended = false;
  let debug = false;
  /** Calls before `init`, replayed when it starts; capped, for a page that never calls it. */
  const early: (() => void)[] = [];
  /** Removes every listener the instance added, on `destroy()`. */
  const life = new AbortController();
  const { signal } = life;
  let transport: Transport | undefined;
  let replay: ReplayControl | undefined;
  let signals: Signals | undefined;
  let handoff: HandoffUpdate | undefined;
  /** Hands `variant` what `init` settles; a page may ask before. */
  let begun: ((environment: ExperimentsEnvironment) => void) | undefined;
  const experiments = parts.experiments?.(new Promise((resolve) => (begun = resolve)));

  let status: ConsentStatus = UNKNOWN;
  let anonymousId: string | undefined;
  /** The device keeps the ids, so the site's tabs share them. False where storage is blocked. */
  let shared = false;
  /** `null`: the page said that nobody is signed in, whoever an earlier page stored. */
  let userId: string | null | undefined;
  let groupId: string | undefined;
  /** What `identify` and `group` said before consent; sent once analytics consent arrives. */
  let unsaid: Partial<Record<"identify" | "group", Partial<WireEvent>>> = {};
  let location: LocationInput | undefined;
  /** Whether this page already sent something without consent (so a cookieless session exists to carry over). */
  let sentWithoutConsent = false;
  let page: PageInfo = { url: "", referrer: "" };
  let lastPageKey = "";
  /** The pageview that waits for the banner's answer: `page` and this are what the start saw. */
  let waiting: { properties: Properties; at: Date } | undefined;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  let stopAuto: (() => void) | undefined;
  let adapters = parts.adapters ?? [];
  /** Client hints, read once per analytics grant and kept in memory only. */
  let hints: ClientHints | undefined;
  let hintsAsked = false;
  let engagement: Engagement | undefined;
  /** The `event_id` of the current page's `$pageview`: its `$engagement` events name it. */
  let pageEventId: string | undefined;
  let onAnonymousId: MiraOptions["onAnonymousId"];
  /** A `consent` call made before `init`: it wins over the option, as it did when replayed after. */
  let pendingConsent: "auto" | "shopify" | ConsentChoice | undefined;
  /** Shopify mode, once it is at hand. */
  let shopify: ShopifyMode | undefined;

  const store = createStore(() => host.localStorage);
  const analytics = () => status.analytics === "granted";
  const warn = (message: string, error?: unknown) => {
    if (debug) console.warn(`MIRA FIVE: ${message}`, error ?? "");
  };

  const clean = (properties: unknown, max?: number) =>
    cleanProperties(properties, max, (key) => warn(`${key}: objects in a list are not sent`));

  /** Every public method goes through here: the SDK must never throw into the host page. */
  const guard = <A extends unknown[]>(name: string, action: (...args: A) => void) => {
    const run = (...args: A) => {
      try {
        if (ended) return;
        if (!started && name !== "init" && name !== "consent") {
          if (early.length < 1_000) early.push(() => run(...args));
          return;
        }
        action(...args);
      } catch (error) {
        warn(`${name} failed`, error);
      }
    };
    return run;
  };

  // Persisting the queue is batched: serialising up to 1000 events on every call would cost
  // main-thread time for nothing.
  let persistTimer: ReturnType<typeof setTimeout> | undefined;
  let persistNext: QueuedEvent[] = [];
  const persist = (events = persistNext) => {
    if (!store.open) return;
    persistNext = events;
    persistTimer ??= setTimeout(persistNow, PERSIST_DELAY_MS);
  };
  const persistNow = () => {
    if (persistTimer === undefined) return;
    clearTimeout(persistTimer);
    persistTimer = undefined;
    // What the person before said about themselves (email, name) leaves the device with them. Their
    // events wait without it; this page still sends them whole.
    // oxlint-disable-next-line oxc/no-map-spread -- a copy on purpose
    const events = persistNext.map((event) =>
      event.anonymous_id === anonymousId ? event : { ...event, traits: undefined },
    );
    store.set(KEYS.queue, events.length ? JSON.stringify(events) : undefined);
  };

  function enqueue(
    type: WireEvent["type"],
    event: string,
    extra: Partial<WireEvent> = {},
    at: PageInfo = pageNow(),
    time: Date = now(),
  ): string | undefined {
    if (!transport) return undefined;
    const consented = analytics();
    const queued: QueuedEvent = {
      event_id: uuidv7(),
      type,
      event,
      timestamp: time.toISOString(),
      properties: {},
      context: buildContext(host, at, consented ? { hints, location } : undefined),
      consent: { ...status },
      ...extra,
    };
    // Identifiers only with analytics consent (docs/integrity.md, guarantee 7).
    if (consented) {
      if (anonymousId) queued.anonymous_id = anonymousId;
      if (userId) queued.user_id = userId;
      if (groupId) queued.group_id = groupId;
    } else {
      sentWithoutConsent = true;
    }
    transport.enqueue(queued);
    return queued.event_id;
  }

  /**
   * The page an event happens on. Its referrer is the document referrer for the first page, and
   * the previous page's URL after an SPA navigation.
   */
  function pageNow(): PageInfo {
    const url = host.location.href;
    const before = pageKey(url) === lastPageKey ? page.referrer : page.url;
    return { url, referrer: page.url ? before : host.document.referrer };
  }

  /**
   * A page view begins: its address, referrer, title and time are taken now. `hold` delays only the
   * sending, until the banner answers, the wait is over or the page is left.
   */
  function capturePage(properties?: Record<string, unknown>, hold?: boolean) {
    const said = clean(properties);
    // `page()` for the view that still waits says more about it: one view, not two.
    if (waiting && pageKey(host.location.href) === lastPageKey) waiting.properties = said;
    else {
      releasePage();
      reportEngagement(false);
      page = { ...pageNow(), title: host.document.title || undefined };
      lastPageKey = pageKey(page.url);
      waiting = { properties: said, at: now() };
      engagement?.restart();
    }
    if (hold) waitTimer = setTimeout(releasePage, CONSENT_WAIT_MS);
    else releasePage();
  }

  /** Sends the pageview that waited, with the consent of now. */
  function releasePage() {
    if (!waiting) return;
    const { properties, at } = waiting;
    waiting = undefined;
    clearTimeout(waitTimer);
    pageEventId = enqueue("page", "$pageview", { properties }, page, at);
  }

  /**
   * `$engagement` for the page being left, with that page's context: before the next page's
   * `$pageview` on an SPA navigation, and before the beacon on page hide. If the person comes
   * back to a hidden tab, the next one carries only the time since, so `engaged_ms` adds up.
   */
  function reportEngagement(final: boolean) {
    if (!engagement || !page.url) return;
    const numbers = engagement.take(final);
    if (numbers.engaged_ms < MIN_ENGAGED_MS) return;
    // The server puts the engagement into its pageview's visit, even when the tab is shown again
    // an hour later. No identifier: the id of an event this page already sent.
    enqueue(
      "track",
      "$engagement",
      { properties: { ...numbers }, page_event_id: pageEventId },
      page,
    );
  }

  /**
   * Autocapture's entry: one pageview per distinct page, however many signals fired. A page that
   * only replaced the query of its own address (a search field, tags cleaned away) is still that page.
   */
  function autoPage(replaced?: boolean, hold?: boolean) {
    tellHandoff();
    const key = pageKey(host.location.href);
    if (key === lastPageKey) return;
    if (replaced && samePath(key, lastPageKey)) lastPageKey = key;
    else capturePage(undefined, hold);
  }

  /**
   * Applies a new consent state. This is where the tier changes (docs/consent.md, Upgrading and
   * downgrading within a session).
   */
  function applyConsent(next: ConsentStatus) {
    // Global Privacy Control is a legally binding opt-out of "selling or sharing" in several US
    // states (CCPA/CPRA and others). Marketing consent exists to share data with ad platforms, so
    // a GPC signal denies it. Analytics stays the CMP's decision: measuring one's own site is not
    // sharing. We deliberately do not read Do Not Track: it has no legal weight and the customer's
    // CMP is the place for that decision.
    if (
      (host.navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl ===
      true
    ) {
      next = { ...next, marketing: "denied" };
    }
    const before = status;
    status = next;
    const had = before.analytics === "granted";
    const has = analytics();
    const refused = next.analytics === "denied";
    // An engagement sent under the new tier must not point at a pageview of the old one: that
    // would tie an event without ids to one with them (or the other way round).
    if (had !== has) pageEventId = undefined;
    if (has && !had) upgrade();
    // A "no" removes what an earlier page or visit stored too, not only what this page did.
    if (!has && (had || refused)) downgrade();
    // Recording follows analytics consent: loaded at T1, stopped and withdrawn below it.
    if (had !== has || refused) replay?.consent(has);
    // After the tier switch, so a waiting first pageview carries the new anonymous id. A report that
    // still knows nothing (Shopify looking for its API, a banner whose script still loads) leaves it
    // waiting for the answer, up to CONSENT_WAIT_MS.
    if (next.analytics !== "unknown") releasePage();
  }

  function upgrade() {
    // Client hints are a device read, so they wait for consent. The answer is async: events from
    // now until it arrives go without them.
    if (!hintsAsked) {
      hintsAsked = true;
      void readClientHints(host).then((values) => {
        if (analytics()) hints = values;
      });
    }
    store.open = true;
    const stored = store.get(KEYS.userId) ?? undefined;
    // The page named somebody else, or nobody: whoever an earlier page stored signed out in between,
    // with a page load, and takes their ids along.
    const left = stored && userId !== undefined && userId !== stored;
    if (userId === undefined) userId = stored;
    groupId ??= (!left && store.get(KEYS.groupId)) || undefined;
    keepIds((!left && store.get(KEYS.anonymousId)) || uuidv7());
    shared = store.get(KEYS.anonymousId) === anonymousId;

    // Events a previous page could not deliver (stored only because consent was given then).
    try {
      const saved: unknown = JSON.parse(store.get(KEYS.queue) ?? "[]");
      if (Array.isArray(saved)) transport?.restore(saved);
    } catch {
      store.set(KEYS.queue, undefined);
    }

    // The server links the cookieless session of this visit to the new anonymous id, so the
    // visit that led to consent keeps its source.
    if (sentWithoutConsent) {
      enqueue("track", "$consent_changed", {
        properties: { analytics: status.analytics, marketing: status.marketing },
      });
    }
    const { identify, group } = unsaid;
    unsaid = {};
    if (identify) say("identify", identify);
    if (group) say("group", group);
  }

  function downgrade() {
    // Revoked, or refused from the start: everything MIRA stored on the device goes (deleting needs
    // no read), and the SDK is cookieless (again).
    store.clear();
    store.open = false;
    clearTimeout(persistTimer);
    persistTimer = undefined;
    anonymousId = undefined;
    hints = undefined;
    hintsAsked = false;
    // Told after every "no", so an integration removes what an earlier visit left (Shopify's cart).
    announceId();
  }

  /** `$identify` and `$group`: without consent the ingest drops the ids, so they wait for it. */
  function say(type: "identify" | "group", extra: Partial<WireEvent>) {
    if (analytics()) enqueue(type, `$${type}`, extra);
    else unsaid[type] = extra;
  }

  /** The ids of this page, on the device with consent. */
  function keepIds(id: string | undefined) {
    anonymousId = id;
    store.set(KEYS.anonymousId, id);
    store.set(KEYS.userId, userId ?? undefined);
    store.set(KEYS.groupId, groupId);
    announceId();
  }

  /** Nothing of the person before stays on this page. What is recorded leaves under their ids. */
  function leavePerson() {
    replay?.reset();
    userId = undefined;
    groupId = undefined;
    unsaid = {};
    location = undefined;
    // Nor through the page: an engagement after this must not name the previous person's pageview.
    pageEventId = undefined;
  }

  /** Logout on a shared device, or somebody else signs in: they must not be linked to the one before. */
  function nextPerson() {
    leavePerson();
    keepIds(analytics() ? uuidv7() : undefined);
    persist();
  }

  /**
   * The site's tabs share the ids, so what another one did counts here: a "no" there is one here,
   * and so are a sign-in and a sign-out.
   */
  function followTabs() {
    if (!analytics() || !shared) return;
    const id = store.get(KEYS.anonymousId);
    if (!id) return onConsent({ analytics: "denied", marketing: "denied" });
    if (id !== anonymousId) leavePerson();
    userId = store.get(KEYS.userId) ?? undefined;
    groupId = store.get(KEYS.groupId) ?? undefined;
    if (id === anonymousId) return;
    anonymousId = id;
    announceId();
  }

  function announceId() {
    tellHandoff();
    try {
      onAnonymousId?.(anonymousId);
    } catch (error) {
      warn("onAnonymousId failed", error);
    }
  }

  /** The handoff never throws: its control and its file catch for themselves. */
  function tellHandoff() {
    handoff?.(analytics() ? anonymousId : undefined);
  }

  /**
   * Starts Shopify mode: at once when it is at hand, otherwise when its file has loaded, unless the
   * page chose another mode by then. Until then the consent stays what it was, as while Shopify's
   * own consent API loads.
   */
  function startShopify(): () => void {
    let stop: (() => void) | undefined;
    let live = true;
    const begin = (mode: ShopifyMode) => {
      shopify = mode;
      if (!live) return;
      stop = mode(host, {
        mira: api,
        hook: (hook) => (onAnonymousId ??= hook),
        emit: onConsent,
        adapters,
        follow: followBanners,
        warn,
      });
    };
    const mode = shopify ?? parts.shopify?.();
    if (mode instanceof Promise) {
      mode.then(begin).catch((error: unknown) => warn("Shopify mode did not load", error));
    } else if (mode) begin(mode);
    return () => {
      live = false;
      stop?.();
    };
  }

  /** A banner's answer, often from inside the banner's own code: nothing may throw back into it. */
  function onConsent(next: ConsentStatus) {
    try {
      applyConsent(next);
    } catch (error) {
      warn("consent failed", error);
    }
  }

  function followConsent(choice: "auto" | "shopify" | ConsentChoice) {
    stopAuto?.();
    stopAuto = undefined;
    if (choice === "auto") {
      stopAuto = followBanners(host, onConsent, adapters);
    } else if (choice === "shopify") {
      stopAuto = startShopify();
    } else {
      onConsent(fromChoice(choice));
    }
  }

  /** Page hide is the last moment we can send. `left`: the page is gone, not only in the background. */
  function hide(left?: unknown) {
    // A pageview does not wait for the banner longer than the page is there. Then the signals: what
    // the page leaves behind (a form, a slow page) goes with the beacon.
    releasePage();
    signals?.hide(left);
    reportEngagement(true);
    transport?.beacon();
    persistNow();
    replay?.hide();
  }

  function start(settings: MiraOptions) {
    if (started) return warn("init called twice");
    if (!settings?.key) return warn("init needs the project's public key");
    if (settings.key.startsWith("mira_sk_")) {
      // Always loud, not only in debug: a secret key in a page is a leak to fix now.
      console.error(
        "MIRA FIVE: a secret key (mira_sk_…) must never be in a web page. Rotate it and use the public key (mira_pk_…).",
      );
      return;
    }
    debug = settings.debug === true;
    const choice = pendingConsent ?? settings.consent ?? "auto";
    pendingConsent = undefined;
    onAnonymousId = settings.onAnonymousId;
    adapters = settings.adapters ?? parts.adapters ?? [];
    /** What the parts need of this page and this instance: each takes its share. */
    const environment = {
      host,
      ingest: trimHost(settings.host ?? DEFAULT_HOST),
      key: settings.key,
      fetch: host.fetch.bind(host),
      beacon: host.navigator.sendBeacon
        ? (url: string, body: string | Blob) => host.navigator.sendBeacon(url, body)
        : undefined,
      query: () => ({
        consent_analytics: status.analytics,
        consent_marketing: status.marketing,
        anonymous_id: api.anonymousId,
        user_id: (analytics() && userId) || undefined,
      }),
      analytics,
      track: (name, properties, url?: string) =>
        void enqueue("track", name, { properties }, url ? { ...pageNow(), url } : undefined),
      warn,
      signal,
      store,
    } satisfies ReplayEnvironment & SignalsEnvironment & ExperimentsEnvironment;
    begun?.(environment);
    const autocapture = settings.autocapture ?? true;
    const on = (flag: keyof AutocaptureOptions) =>
      autocapture === true || (autocapture !== false && autocapture[flag] !== false);
    replay = replayFactory?.(environment);
    signals = on("signals") ? signalsFactory?.(environment) : undefined;
    handoff = parts.handoff?.(host, signal, !!settings.handoffLinks);
    transport = createTransport({
      ...environment,
      persist,
      onAnswer: (body) => {
        const rejected = field(body, "rejected");
        if (Array.isArray(rejected) && rejected.length) warn("the ingest refused events", rejected);
        replay?.answer(body);
        signals?.answer(body);
      },
      onError: warn,
    });
    started = true;

    // `pagehide` covers bfcache and Safari, where `visibilitychange` is not always fired on unload.
    host.document.addEventListener(
      "visibilitychange",
      () => {
        if (host.document.visibilityState === "hidden") hide();
        else transport?.shown();
      },
      { signal },
    );
    host.addEventListener("pagehide", hide, { signal });
    host.addEventListener(
      "pageshow",
      (event) => {
        if (!event.persisted) return;
        // Back from the back-forward cache, where a page hears nothing of the other tabs: a view of
        // its own, as when the browser had loaded it again.
        followTabs();
        if (on("pageviews")) capturePage();
        transport?.shown();
        replay?.shown(true);
      },
      { signal },
    );
    host.addEventListener(
      "storage",
      (event) => {
        // Only ids this SDK keeps: a site that clears its own storage withdraws nothing.
        if (/^mira_[aug]id$/.test(event.key ?? "")) followTabs();
      },
      { signal },
    );

    const begin = () => {
      // Before the replayed calls, so a queued `page()` already counts its engaged time.
      if (capture && on("engagement")) engagement = capture.engagement(host, signal);
      capture?.interactions(
        host,
        { outbound: on("outbound"), downloads: on("downloads"), forms: on("forms") },
        (name, properties) => enqueue("track", name, { properties: clean(properties) }),
        signal,
      );
      for (const call of early.splice(0)) call();
      if (on("spa")) capture?.navigation(host, autoPage, signal);
      // In auto mode, the first pageview waits briefly for the CMP's answer.
      if (on("pageviews")) autoPage(false, !!stopAuto && status.analytics === "unknown");
    };

    followConsent(choice);

    // A prerendered page may never be seen. Nothing is captured or sent until it is activated.
    if (Reflect.get(host.document, "prerendering")) {
      transport.pause();
      host.document.addEventListener(
        "prerenderingchange",
        () => {
          transport?.resume();
          begin();
        },
        { once: true, signal },
      );
    } else {
      begin();
    }
  }

  const api: Mira = {
    init: guard("init", start),
    page: guard("page", (properties?: Record<string, unknown>) => capturePage(properties)),
    track: guard(
      "track",
      (name: unknown, properties?: Record<string, unknown>, settings?: TrackOptions) => {
        if (typeof name !== "string" || !name || name.startsWith("$") || /\p{Cc}/u.test(name)) {
          return warn(`invalid event name "${String(name)}" ($ is reserved)`);
        }
        const id = settings?.eventId;
        // Not sent under another id: the fact would count twice, which is what the caller avoids. The
        // ingest checks the rest of the format.
        if (id !== undefined && !/^[\da-f-]{36}$/i.test(id)) return warn("eventId must be a UUID");
        enqueue("track", cutText(name, LIMITS.nameLength), {
          properties: clean(properties),
          ...(id ? { event_id: id.toLowerCase() } : {}),
        });
      },
    ),
    survey: guard("survey", (input: SurveyInput) => {
      const { channel, source, medium, campaign, answer, externalRef, properties } = input ?? {};
      const fields: Record<string, string> = { kind: "survey" };
      if (channel && touchpointChannels.includes(channel)) fields.channel = channel;
      const given = { source, medium, campaign, answer, external_ref: externalRef };
      for (const [name, value] of Object.entries(given)) {
        const text = typeof value === "string" ? value.trim() : "";
        if (text) fields[name] = text.slice(0, name === "answer" ? 500 : 200);
      }
      if (!fields.channel && !fields.source) return warn("survey needs a source or a channel");
      // The touchpoint's own fields count towards the 64 properties, so they always fit.
      enqueue("track", "$touchpoint", {
        properties: {
          ...clean(properties, LIMITS.propertyKeys - Object.keys(fields).length),
          ...fields,
        },
      });
    }),
    // Ids are typed `unknown` here because script-tag callers may pass numbers.
    identify: guard(
      "identify",
      (id: unknown, traits?: Record<string, unknown>, settings?: IdentifyOptions) => {
        const value = id === null ? null : idOf(id);
        if (value === "") return warn("identify needs a user id or null");
        if (userId && userId !== value) nextPerson();
        userId = value;
        if (!value) return;
        store.set(KEYS.userId, value);
        const external_ids = cleanKnownExternalIds(settings?.externalIds);
        say("identify", { traits: clean(traits), ...(external_ids ? { external_ids } : {}) });
      },
    ),
    group: guard("group", (id: unknown, traits?: Record<string, unknown>) => {
      const value = idOf(id);
      if (!value) return warn("group needs a group id");
      groupId = value;
      store.set(KEYS.groupId, value);
      say("group", { traits: clean(traits) });
    }),
    consent: guard("consent", (choice: "auto" | "shopify" | ConsentChoice) => {
      if (choice !== "auto" && choice !== "shopify" && (!choice || typeof choice !== "object")) {
        return warn("consent takes 'auto', 'shopify' or { analytics, marketing }");
      }
      if (!started) {
        // Before init the choice is kept and becomes init's own: applied after `init` started
        // with `auto`, the page would follow a CMP's or Consent Mode's grant first.
        pendingConsent = choice;
        return;
      }
      followConsent(choice);
    }),
    variant: (key, done) => {
      const answer = (!ended && experiments?.variant(key)) || Promise.resolve(CONTROL);
      if (done) void answer.then(done);
      return answer;
    },
    exposed: guard("exposed", (key: string) => experiments?.exposed(key)),
    setLocation: guard("setLocation", (next: LocationInput | null) => {
      if (next === null) {
        location = undefined;
        return;
      }
      // Rounded here, so a precise position never leaves the device.
      const latitude = degrees(next?.latitude, 90);
      const longitude = degrees(next?.longitude, 180);
      if (Number.isNaN(latitude + longitude)) {
        return warn("setLocation takes { latitude, longitude } or null");
      }
      location = { latitude, longitude };
    }),
    reset: guard("reset", nextPerson),
    flush: async () => {
      try {
        await transport?.flush();
      } catch {
        // Never into the page.
      }
    },
    destroy: () => {
      if (ended) return;
      try {
        hide();
      } catch (error) {
        warn("destroy failed", error);
      }
      ended = true;
      early.length = 0;
      clearTimeout(waitTimer);
      clearTimeout(persistTimer);
      life.abort();
      for (const stop of [stopAuto, () => transport?.pause(), () => replay?.stop()]) {
        try {
          stop?.();
        } catch {
          // Stopping one part must not keep the others running.
        }
      }
      transport = undefined;
    },
    get status() {
      return { ...status };
    },
    get anonymousId() {
      return analytics() ? anonymousId : undefined;
    },
  };

  if (options) api.init(options);
  return api;
}
