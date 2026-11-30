/**
 * `@mirafive/node`: the MIRA FIVE server SDK for Node, Bun, Deno, Convex and edge runtimes.
 *
 * Only web platform APIs are used (`fetch`, Web Crypto, `AbortSignal.timeout`), so it runs
 * anywhere. Sessions, identity and attribution happen on the MIRA FIVE server; this SDK delivers
 * events reliably, and at most once per `event_id`.
 */
import {
  backoffMs,
  billingIntervals,
  cleanExternalIds,
  cleanOrder,
  cleanProperties,
  cutText,
  DEFAULT_HOST,
  isUuid,
  keyKind,
  LIMITS,
  personErasurePath,
  retractReasons,
  retryable,
  retryAfterMs,
  revenueKinds,
  toConsent,
  touchpointChannels,
  touchpointKinds,
  trimHost,
  uuidv7,
  type BillingInterval,
  type ConsentInput as PurposeInput,
  type EventContext,
  type ExternalIds,
  type OrderItem,
  type PersonErasure,
  type RetractReason,
  type Revenue,
  type RevenueKind,
  type TouchpointChannel,
  type TouchpointKind,
  type WireEvent,
} from "@mirafive/protocol";

import { VERSION } from "./version";

export { eventIdFor, uuidv7 } from "@mirafive/protocol";
export type {
  BillingInterval,
  CustomIdType,
  ExternalIds,
  ExternalIdType,
  OrderItem,
  PersonErasure,
  PersonErasureError,
  RetractReason,
  RevenueKind,
  TouchpointChannel,
  TouchpointKind,
} from "@mirafive/protocol";
export { VERSION } from "./version";

export const LIBRARY = { name: "@mirafive/node", version: VERSION } as const;

/** Events kept in memory while the ingest is unreachable; the oldest are dropped beyond this. */
const MAX_QUEUE = 10_000;
/** After a batch failed for good, how long the network is left alone (see `flushDeadlineMs`). */
const BREAKER_MS = 30_000;
/** The longest a timer can wait in every runtime (a signed 32-bit number of milliseconds). */
const MAX_DELAY_MS = 2_147_483_647;

/**
 * Your events and their properties, for autocomplete and type checks:
 * `new Mira<{ report_exported: { format: "csv" | "pdf" } }>()`.
 */
export type EventMap = Record<string, Record<string, unknown> | undefined>;

/** The `fetch` the client sends with: the global one, or yours (tests, proxies). */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface MiraOptions {
  /**
   * The project's secret key (`mira_sk_…`). Default: the `MIRAFIVE_SECRET_KEY` environment
   * variable. Never ship it to a browser or an app.
   */
  secretKey?: string;
  /** Ingest origin. Default: `MIRAFIVE_HOST`, else `https://events.mirafive.io`. */
  host?: string;
  /** `false` sends nothing and needs no key; input is still checked. For tests and local runs. */
  enabled?: boolean;
  /** Send as soon as this many events are waiting, 1 to 100 per request. Default 50. */
  flushAt?: number;
  /** Send waiting events at least this often. Default 2000 ms. */
  flushIntervalMs?: number;
  /** Retries per batch on network errors, 408, 429 and 5xx, 0 to 10. Default 5. */
  maxRetries?: number;
  /** Timeout per request. Default 10 000 ms. */
  timeoutMs?: number;
  /**
   * What one flush may spend on attempts and waits together. A batch whose retries would pass it
   * is reported as dropped, like one whose retries are used up; then the network is left alone
   * for 30 s and the other events wait in the queue. Default 30 000 ms.
   */
  flushDeadlineMs?: number;
  /** A longer `Retry-After` is not waited for: the batch is reported instead. Default 30 000 ms. */
  maxRetryAfterMs?: number;
  /** Receives every problem. Default: `console.error`. The event methods never throw. */
  onError?: (error: MiraError) => void;
  /** A custom `fetch` (tests, proxies). Default: the global one, looked up on every request. */
  fetch?: Fetch;
}

/**
 * What went wrong, for `onError`:
 * - `config`: a missing or wrong key, the client cannot send
 * - `invalid_input`: an event was not queued, or one of its details was dropped; `message` says which field
 * - `rejected`: the ingest refused single events of a batch (see `eventIds`)
 * - `dropped`: a batch was given up after retries or refused as a whole (`status`)
 * - `queue_full`: the ingest was unreachable for long; the oldest events were dropped
 * - `shut_down`: an event arrived after `shutdown()`
 *
 * `checkConnection` and `deletePerson` throw, with `config` (the key is missing, wrong or public:
 * do not retry), `invalid_input` (the user id is not usable: do not retry), `rate_limited` and
 * `unavailable` (the ingest or the network failed: retry later, see `MiraError.retryable`).
 */
export type MiraErrorCode =
  | "config"
  | "invalid_input"
  | "rejected"
  | "dropped"
  | "queue_full"
  | "shut_down"
  | "rate_limited"
  | "unavailable";

export class MiraError extends Error {
  override readonly name = "MiraError";
  readonly code: MiraErrorCode;
  /** The HTTP status of the answer, when there was one. */
  readonly status: number | undefined;
  /** The `event_id`s that were not delivered. */
  readonly eventIds: string[];

  constructor(
    code: MiraErrorCode,
    message: string,
    options: { status?: number; eventIds?: string[]; cause?: unknown } = {},
  ) {
    super(`MIRA FIVE: ${message}`, { cause: options.cause });
    this.code = code;
    this.status = options.status;
    this.eventIds = options.eventIds ?? [];
  }

  /** Whether the same call may succeed later: a busy or unreachable ingest, not a wrong key or id. */
  get retryable(): boolean {
    return this.code === "rate_limited" || this.code === "unavailable";
  }
}

/** Options of `deletePerson`. */
export interface DeletePersonOptions {
  /** Retries on network errors, 408, 429 and 5xx (the erasure is idempotent), 0 to 10. Default 2. */
  maxRetries?: number;
}

/**
 * Consent as stamped on a server event. Facts only your server knows (a paid invoice) are
 * `not_applicable`, the default. For what a visitor did, pass what your banner recorded.
 */
export type ConsentInput = "not_applicable" | { analytics: PurposeInput; marketing?: PurposeInput };

/** When something happened. Past values are fine with a secret key (backfills). */
export type TimeInput = Date | string | number;

/** What the end user's request tells about where and how the event happened. */
export interface ContextInput {
  /** The end user's IP, for geo. Used at ingest and never stored. */
  ip?: string;
  /** The end user's user agent, for the device. */
  userAgent?: string;
  page?: { url?: string; referrer?: string; title?: string };
  /** Your app's name and version, for events from an app backend. */
  app?: { name?: string; version?: string; build?: string; namespace?: string };
  /** The end user's locale (`de-DE`) and IANA time zone (`Europe/Berlin`). */
  locale?: string;
  timezone?: string;
  /** A location your app already has. Only with analytics consent; rounded to about 1 km. */
  location?: { latitude: number; longitude: number };
}

/** Fields every event takes. */
export interface Common {
  /**
   * Your user id. Pseudonymous: your own id, never an email address. Sent exactly as given; one
   * over 200 characters refuses the event, since a shorter id would be someone else's.
   */
  userId?: string;
  /**
   * The browser's anonymous id (`mira.anonymousId` in `@mirafive/web`), so this server event
   * joins that visitor's journey and its sources.
   */
  anonymousId?: string;
  /**
   * Report one fact from several places only once: the browser and your server both send
   * `purchase` with the same id. `eventIdFor("order:123:paid")` makes a stable one.
   */
  eventId?: string;
  timestamp?: TimeInput;
  consent?: ConsentInput;
  context?: ContextInput;
}

/** Values a scoped client (`mira.with(...)`) fills in for every event. */
export interface Scope {
  userId?: string;
  anonymousId?: string;
  consent?: ConsentInput;
  /** Merged with each call's own context, which wins. */
  context?: ContextInput;
}

/** `$non_interaction: true` marks an event the person did not cause: it starts no visit. */
export interface NonInteraction {
  $non_interaction?: boolean;
}

/** An event's properties as `Events` declares them, plus `$non_interaction`. */
export type TrackProperties<Properties> = [Properties] extends [undefined]
  ? NonInteraction
  : NonNullable<Properties> & NonInteraction;

export type TrackInput<
  Events extends EventMap = EventMap,
  Name extends keyof Events & string = keyof Events & string,
> = Common & { event: Name; properties?: TrackProperties<Events[Name]> };

export interface IdentifyInput extends Common {
  userId: string;
  /** Traits such as `plan`. PII traits (`email`, `name`, `phone`, …) are encrypted at rest. */
  traits?: Record<string, unknown>;
  /**
   * The person's ids in other systems, so connectors link their money to this user:
   * `stripe_customer`, `revenuecat_app_user`, `shopify_customer`, `shopware_customer`, and up to
   * 10 of your own as `custom:` and a lowercase slug (`custom:hubspot`). Unusable ones are
   * reported and dropped.
   */
  externalIds?: ExternalIds;
}

export interface GroupInput extends Common {
  /** The company or account, for B2B. At most 200 characters. */
  groupId: string;
  traits?: Record<string, unknown>;
}

export interface RevenueInput extends Common {
  /** Integer minor units, tax included: `1999` is 19.99 EUR, `500` is 500 JPY. At most 10^15. */
  amount: number;
  /** ISO 4217, for example `EUR`. */
  currency: string;
  /**
   * The provider object this money belongs to (`stripe:in_123`, `crm:case-81`). The ledger keeps
   * one entry per id, so the same money sent twice, or also by a connector, counts once.
   */
  entryId?: string;
  /**
   * `charge` (one-time, the default), `subscription_payment` (the default with `subscription`),
   * `refund` (the default for a negative amount), `dispute` or `dispute_won`.
   */
  entryKind?: RevenueKind;
  /** @deprecated Not sent since 2.2.0: MIRA FIVE counts what the customer paid. Removed in 3.0.0. */
  fee?: number;
  /** The tax (VAT) included in `amount`, in minor units, 0 or more. An order detail. */
  tax?: number;
  /** The shipping included in `amount`, in minor units, 0 or more. */
  shipping?: number;
  /** The discount already taken off `amount`, in minor units, 0 or more. */
  discount?: number;
  /**
   * The order's lines, at most 100: `product` (id or SKU), `variant`, `quantity` (default 1) and
   * `price`, the price of one in minor units, tax included, before the order's discount. A broken
   * order detail is reported and every order detail is dropped; the money is still sent.
   */
  items?: OrderItem[];
  /** For a refund or dispute: the `entryId` of the money it takes back. */
  refundOf?: string;
  /** The product or plan, for example `premium_monthly`. */
  product?: string;
  /** The subscription this payment renews, and the period it pays for. */
  subscription?: {
    id: string;
    /** Default `month`. */
    interval?: BillingInterval;
    /** Default 1: `{ interval: "month", intervalCount: 3 }` bills quarterly. 1 to 36. */
    intervalCount?: number;
    /** Default: the event's time and one interval later. */
    periodStart?: TimeInput;
    periodEnd?: TimeInput;
  };
  properties?: Record<string, unknown>;
}

/**
 * A touchpoint that is not a visit: the answer to "How did you hear about us?", a trade fair
 * contact, a redeemed code. The attribution models credit it like a visit. It needs a `userId`
 * or an `anonymousId`, and a `channel` or a `source`.
 */
export interface TouchpointInput extends Common {
  kind: TouchpointKind;
  /** One of MIRA FIVE's channels. Without it, `source`, `medium` and `campaign` decide, like UTMs. */
  channel?: TouchpointChannel;
  /** Where it came from: `podcast`, `instagram`, `trade_fair_2026`, a partner. */
  source?: string;
  medium?: string;
  campaign?: string;
  /** The ad or creative, as `utm_content` names it for a visit. */
  content?: string;
  campaignId?: string;
  adGroupId?: string;
  adId?: string;
  /** The discount or partner code. */
  code?: string;
  /** The survey answer as the person gave it. It passes MIRA FIVE's PII guard. */
  answer?: string;
  /** The record in your system, such as a CRM contact (`hubspot:123`). */
  externalRef?: string;
  properties?: Record<string, unknown>;
}

type QueuedEvent = WireEvent & { event_id: string };

/** The buffer and delivery state a client shares with every scope made by `with()`. */
interface State {
  queue: QueuedEvent[];
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The running flush; flushes are serialised so batches keep their order. */
  flushing: Promise<void>;
  closed: boolean;
  seq: number;
  /** Until when the network is left alone after a failed batch (epoch ms). */
  openUntil: number;
}

/** A whole number within bounds, or the fallback for anything else (NaN, Infinity, a string). */
function bounded(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(min, Math.floor(value)), max);
}

function toIso(value: TimeInput | undefined): string {
  if (value === undefined) return new Date().toISOString();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new MiraError("invalid_input", `invalid timestamp: ${String(value)}`);
  }
  return date.toISOString();
}

const validLocation = (value: { latitude: unknown; longitude: unknown }) =>
  typeof value.latitude === "number" &&
  typeof value.longitude === "number" &&
  Number.isFinite(value.latitude) &&
  Number.isFinite(value.longitude) &&
  Math.abs(value.latitude) <= 90 &&
  Math.abs(value.longitude) <= 180;

/**
 * An id as the ingest takes it: never trimmed or cut, since a changed id is someone else's.
 * Counted in UTF-16 code units, never fewer than the ingest counts.
 */
function id(event: string, field: string, given: unknown): string | undefined {
  // Plain JavaScript callers may pass a numeric id, as they always could.
  const value = typeof given === "number" && Number.isFinite(given) ? String(given) : given;
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > LIMITS.idLength) {
    throw new MiraError(
      "invalid_input",
      `${event}: ${field} must be a string of at most ${LIMITS.idLength} characters`,
    );
  }
  return value;
}

/** Text as the ingest takes it, cut to its limit; anything else is left out. */
const text = (value: unknown, max: number) =>
  typeof value === "string" && value ? cutText(value, max) : undefined;

function texts<Key extends string>(
  value: unknown,
  limits: Record<Key, number>,
): Partial<Record<Key, string>> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const part: Partial<Record<Key, string>> = {};
  let found = false;
  for (const [key, max] of Object.entries<number>(limits)) {
    const cut = text(Reflect.get(value, key), max);
    if (cut === undefined) continue;
    Object.assign(part, { [key]: cut });
    found = true;
  }
  return found ? part : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const oneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  values.some((known) => known === value);

/** The `BatchResult` fields a client reads, from an answer body of any shape. */
function rejectedOf(body: unknown): { index: number; reason: string }[] {
  const list = isRecord(body) ? body.rejected : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown) =>
    isRecord(item) && typeof item.index === "number"
      ? [{ index: item.index, reason: String(item.reason) }]
      : [],
  );
}

function isErasure(body: unknown): body is PersonErasure {
  return isRecord(body) && typeof body.request_id === "string" && isRecord(body.deleted);
}

/** Environment variables where the runtime has them (Node, Bun, Deno, Convex), else undefined. */
function env(name: string): string | undefined {
  const process: unknown = Reflect.get(globalThis, "process");
  const vars: unknown = isRecord(process) ? process.env : undefined;
  const value: unknown = isRecord(vars) ? vars[name] : undefined;
  return typeof value === "string" && value ? value : undefined;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The server client. One per process is enough; it batches and retries on its own.
 *
 * ```ts
 * import { Mira } from "@mirafive/node";
 *
 * const mira = new Mira(); // reads MIRAFIVE_SECRET_KEY
 * mira.track({ event: "report_exported", userId: "user_42" });
 * await mira.shutdown(); // before the process exits, or `await using mira = new Mira()`
 * ```
 */
export class Mira<Events extends EventMap = EventMap> implements AsyncDisposable {
  private readonly key: string;
  private readonly host: string;
  private readonly endpoint: string;
  private readonly enabled: boolean;
  private readonly flushAt: number;
  private readonly flushIntervalMs: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly flushDeadlineMs: number;
  private readonly maxRetryAfterMs: number;
  private readonly onError: (error: MiraError) => void;
  private readonly customFetch: Fetch | undefined;
  private readonly state: State = {
    queue: [],
    timer: undefined,
    flushing: Promise.resolve(),
    closed: false,
    seq: 0,
    openUntil: 0,
  };
  /** A random stream per client, memory only, and its batch count from 1 (lost-batch detection). */
  private readonly stream = crypto.randomUUID();
  /** What `with()` fills in; shared state stays in `state`. */
  private scope: Scope = {};

  constructor(options: MiraOptions = {}) {
    this.key = options.secretKey ?? env("MIRAFIVE_SECRET_KEY") ?? "";
    this.host = trimHost(options.host ?? env("MIRAFIVE_HOST") ?? DEFAULT_HOST);
    this.endpoint = `${this.host}/v1/batch`;
    this.flushAt = bounded(options.flushAt, 50, 1, LIMITS.eventsPerBatch);
    this.flushIntervalMs = bounded(options.flushIntervalMs, 2_000, 0, MAX_DELAY_MS);
    this.maxRetries = bounded(options.maxRetries, 5, 0, 10);
    this.timeoutMs = bounded(options.timeoutMs, 10_000, 1, MAX_DELAY_MS);
    this.flushDeadlineMs = bounded(options.flushDeadlineMs, 30_000, 1, MAX_DELAY_MS);
    this.maxRetryAfterMs = bounded(options.maxRetryAfterMs, 30_000, 0, MAX_DELAY_MS);
    this.onError = options.onError ?? ((error) => console.error(error));
    this.customFetch = options.fetch;

    let enabled = options.enabled ?? true;
    if (enabled && !this.key) {
      this.report(
        new MiraError(
          "config",
          "no secret key: set MIRAFIVE_SECRET_KEY or pass { secretKey }. Events are dropped.",
        ),
      );
      enabled = false;
    } else if (enabled && keyKind(this.key) === "public") {
      this.report(
        new MiraError(
          "config",
          "this is a public key (mira_pk_…). The server SDK needs the project's secret key (mira_sk_…); public keys belong in @mirafive/web. Events are dropped.",
        ),
      );
      enabled = false;
    }
    this.enabled = enabled;
  }

  /**
   * A client that fills in these values for every event it sends, for one request or one user;
   * each call's own values win, and `context` is merged. It shares the queue, the delivery and
   * `flush()` with this client.
   */
  with(scope: Scope): Mira<Events> {
    // Inherits everything from this client; only `scope` is its own, and `state` stays shared.
    const scoped: Mira<Events> = Object.create(this);
    scoped.scope = {
      ...this.scope,
      ...scope,
      context: scope.context ? { ...this.scope.context, ...scope.context } : this.scope.context,
    };
    return scoped;
  }

  /** A custom event. Names starting with `$` are reserved for MIRA FIVE. */
  track<Name extends keyof Events & string>(input: TrackInput<Events, Name>): void {
    this.safely(input, () => {
      const name: unknown = input?.event;
      if (typeof name !== "string" || !name.trim()) {
        throw new MiraError("invalid_input", "track: event is required");
      }
      if (name.startsWith("$")) {
        throw new MiraError(
          "invalid_input",
          `track: "${name}" is reserved (names starting with $)`,
        );
      }
      if (name.length > LIMITS.nameLength || /\p{Cc}/u.test(name)) {
        throw new MiraError(
          "invalid_input",
          `track: event names have at most ${LIMITS.nameLength} characters and no control characters`,
        );
      }
      this.push(
        { type: "track", event: name, properties: cleanProperties(input.properties) },
        input,
      );
    });
  }

  /** Who the user is, with traits and ids in other systems. */
  identify(input: IdentifyInput): void {
    this.safely(input, () => {
      if (!input?.userId) throw new MiraError("invalid_input", "identify: userId is required");
      const externalIds = cleanExternalIds(input.externalIds);
      if (isRecord(input.externalIds)) {
        for (const [type, value] of Object.entries(input.externalIds)) {
          if (value === undefined || value === null || value === "") continue;
          if (externalIds && Reflect.has(externalIds, type)) continue;
          this.report(
            new MiraError(
              "invalid_input",
              `identify: external id ${type.slice(0, 60)} dropped (a known type or custom:<slug>, at most 10 custom ones; a string of 1 to ${LIMITS.idLength} characters)`,
            ),
          );
        }
      }
      this.push(
        {
          type: "identify",
          event: "$identify",
          traits: cleanProperties(input.traits),
          ...(externalIds ? { external_ids: externalIds } : {}),
        },
        input,
      );
    });
  }

  /** The company or account a user belongs to (B2B), with its traits: name, size, plan. */
  group(input: GroupInput): void {
    this.safely(input, () => {
      const groupId = id("group", "groupId", input?.groupId);
      if (!groupId) throw new MiraError("invalid_input", "group: groupId is required");
      this.push(
        {
          type: "group",
          event: "$group",
          group_id: groupId,
          traits: cleanProperties(input.traits),
        },
        input,
      );
    });
  }

  /**
   * Money, as `$revenue`: one entry in the project's revenue ledger. Pass `entryId` when the same
   * money also arrives through a connector (Stripe, RevenueCat), so it counts once.
   */
  revenue(input: RevenueInput): void {
    this.safely(input, () => {
      const amount: unknown = input?.amount;
      if (
        typeof amount !== "number" ||
        !Number.isInteger(amount) ||
        Math.abs(amount) > LIMITS.maxMinor
      ) {
        throw new MiraError(
          "invalid_input",
          "revenue: amount must be an integer in minor units (1999 for 19.99), at most 10^15 either way",
        );
      }
      if (!/^[A-Za-z]{3}$/.test(input.currency ?? "")) {
        throw new MiraError("invalid_input", "revenue: currency must be an ISO 4217 code (EUR)");
      }
      const kind: unknown = input.entryKind;
      if (kind !== undefined && !oneOf(revenueKinds, kind)) {
        throw new MiraError(
          "invalid_input",
          `revenue: entryKind must be one of ${revenueKinds.join(", ")}`,
        );
      }
      const entryId = id("revenue", "entryId", input.entryId);
      const refundOf = id("revenue", "refundOf", input.refundOf);
      const product = id("revenue", "product", input.product);
      const subscription = input.subscription === undefined ? undefined : this.subscription(input);
      let order = cleanOrder(input);
      // A broken order detail must not cost the money: the ingest would refuse the whole event.
      if ("issue" in order) {
        this.report(
          new MiraError(
            "invalid_input",
            `revenue: ${order.issue}; the order details were dropped, the revenue is sent`,
          ),
        );
        order = { order: {} };
      }
      this.push(
        {
          type: "track",
          event: "$revenue",
          properties: cleanProperties(input.properties),
          revenue: {
            amount,
            currency: input.currency.toUpperCase(),
            ...(entryId ? { entry_id: entryId } : {}),
            ...(kind ? { kind } : {}),
            ...(refundOf ? { refund_of: refundOf } : {}),
            ...(product ? { product } : {}),
            ...(subscription ? { subscription } : {}),
            ...order.order,
          },
        },
        input,
      );
    });
  }

  /**
   * A touchpoint that is not a visit, as `$touchpoint`. With `eventIdFor("survey:" + responseId)`
   * a re-sent answer counts once.
   */
  touchpoint(input: TouchpointInput): void {
    this.safely(input, () => {
      const kind: unknown = input?.kind;
      if (!oneOf(touchpointKinds, kind)) {
        throw new MiraError(
          "invalid_input",
          `touchpoint: kind must be one of ${touchpointKinds.join(", ")}`,
        );
      }
      const channel: unknown = input.channel;
      if (channel && !oneOf(touchpointChannels, channel)) {
        throw new MiraError(
          "invalid_input",
          `touchpoint: channel must be one of ${touchpointChannels.join(", ")}`,
        );
      }
      if (!channel && !(typeof input.source === "string" && input.source.trim())) {
        throw new MiraError("invalid_input", "touchpoint: a channel or a source is required");
      }
      if (!(input.userId ?? this.scope.userId) && !(input.anonymousId ?? this.scope.anonymousId)) {
        throw new MiraError("invalid_input", "touchpoint: a userId or an anonymousId is required");
      }
      const given: Record<string, unknown> = {
        kind,
        channel,
        source: input.source,
        medium: input.medium,
        campaign: input.campaign,
        content: input.content,
        campaign_id: input.campaignId,
        ad_group_id: input.adGroupId,
        ad_id: input.adId,
        code: input.code,
        answer: input.answer,
        external_ref: input.externalRef,
      };
      // The ingest trims these and refuses longer ones; the answer is free text and may be longer.
      const fields: Record<string, string> = {};
      for (const [name, value] of Object.entries(given)) {
        if (typeof value !== "string") continue;
        const field = cutText(value.trim(), name === "answer" ? 500 : 200);
        if (field) fields[name] = field;
      }
      // The touchpoint's own fields count towards the 64 properties, so they always fit.
      const properties = cleanProperties(
        input.properties,
        LIMITS.propertyKeys - Object.keys(fields).length,
      );
      this.push(
        { type: "track", event: "$touchpoint", properties: { ...properties, ...fields } },
        input,
      );
    });
  }

  /**
   * Withdraws an event sent before, as `$retract`: a lead your CRM deleted or marked as spam. Every
   * report then reads as if the event was never sent. Pass the `eventId` the event was sent with.
   */
  retract(eventId: string, reason?: RetractReason): void {
    this.safely(undefined, () => {
      if (!isUuid(eventId)) {
        throw new MiraError(
          "invalid_input",
          "retract: eventId must be the UUID of the event to withdraw",
        );
      }
      if (reason !== undefined && !oneOf(retractReasons, reason)) {
        throw new MiraError(
          "invalid_input",
          `retract: reason must be one of ${retractReasons.join(", ")}`,
        );
      }
      // A withdrawal names an event, not a person: a scope's user, consent and context stay off.
      this.push(
        {
          type: "track",
          event: "$retract",
          properties: { event_id: eventId.toLowerCase(), ...(reason ? { reason } : {}) },
        },
        {},
        {},
      );
    });
  }

  /**
   * Whether the key and host work, without sending an event: for setup scripts, deploy checks and
   * health endpoints. Resolves with the key's kind; rejects with a `MiraError` (`config`) that
   * says what to fix.
   */
  async checkConnection(): Promise<{ key: "public" | "secret" }> {
    if (!this.key) {
      throw new MiraError("config", "no secret key: set MIRAFIVE_SECRET_KEY or pass { secretKey }");
    }
    const url = `${this.host}/v1/check`;
    let response: Response;
    try {
      response = await this.request(url, {
        headers: {
          authorization: `Bearer ${this.key}`,
          "user-agent": `${LIBRARY.name}/${LIBRARY.version}`,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new MiraError("config", `cannot reach ${url}: is MIRAFIVE_HOST right?`, {
        cause: error,
      });
    }
    const body: unknown = await response.json().catch(() => undefined);
    const kind = isRecord(body) ? body.key : undefined;
    if (response.ok && isRecord(body) && body.ok && (kind === "public" || kind === "secret")) {
      return { key: kind };
    }
    if (response.status === 401) {
      const reason = isRecord(body) && typeof body.error === "string" ? body.error : "HTTP 401";
      throw new MiraError(
        "config",
        `the ingest refused the key (${reason}): check MIRAFIVE_SECRET_KEY`,
        { status: 401 },
      );
    }
    throw new MiraError(
      "config",
      `${url} answered HTTP ${response.status}, not like a MIRA FIVE ingest: is MIRAFIVE_HOST right?`,
      { status: response.status },
    );
  }

  /**
   * Erases one person (GDPR Art. 17) with the same effect as the dashboard's People page: their
   * events, devices, traits, ids in other systems and touchpoints. Revenue stays in the totals,
   * without the person. Unlike the event methods this one is synchronous and throws: it resolves
   * with the proof (`request_id`, rows `deleted` per table) once the person is gone, or rejects
   * with a `MiraError` (see `retryable`).
   *
   * Idempotent: a person nothing is stored about, or one already erased, resolves with zero rows,
   * so call it again after any failure. Events that name the person afterwards are refused for 30
   * days (`onError` reports them as `rejected`): stop sending them from your side.
   *
   * `userId` is the id you send in events, exactly: it is never trimmed, and an id longer than 200
   * characters is refused, never cut, so the wrong person is never erased.
   */
  async deletePerson(userId: string, options: DeletePersonOptions = {}): Promise<PersonErasure> {
    if (this.state.closed) {
      throw new MiraError("shut_down", "deletePerson: the client was shut down");
    }
    if (typeof userId !== "string" || !userId) {
      throw new MiraError("invalid_input", "deletePerson: userId is required");
    }
    // URL clients fold these out of a path (even as %2e), so the request would not name the person.
    if (userId === "." || userId === "..") {
      throw new MiraError("invalid_input", 'deletePerson: userId cannot be "." or ".."');
    }
    // Exactly the id your events carry: never trimmed or cut, or another person would be erased.
    if (userId.length > LIMITS.idLength) {
      throw new MiraError(
        "invalid_input",
        `deletePerson: userId has more than ${LIMITS.idLength} characters`,
      );
    }
    if (!this.key || keyKind(this.key) === "public") {
      throw new MiraError(
        "config",
        "deletePerson needs the project's secret key (mira_sk_…): set MIRAFIVE_SECRET_KEY or pass { secretKey }",
      );
    }
    if (!this.enabled) {
      throw new MiraError("config", "deletePerson: the client is disabled, nothing was erased");
    }
    const url = `${this.host}${personErasurePath(userId)}`;
    // The user id may be personal data: it stays out of error messages (and so out of logs).
    const where = `${this.host}/v1/persons/:userId`;
    const maxRetries = bounded(options.maxRetries, 2, 0, 10);
    for (let attempt = 0; ; attempt += 1) {
      let failure: MiraError;
      let wait = 0;
      try {
        const response = await this.request(url, {
          method: "DELETE",
          headers: {
            authorization: `Bearer ${this.key}`,
            "user-agent": `${LIBRARY.name}/${LIBRARY.version}`,
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const status = response.status;
        const body: unknown = await response.json().catch(() => undefined);
        if (response.ok) {
          if (isErasure(body)) return body;
          failure = new MiraError(
            "unavailable",
            `${where} answered HTTP ${status}, not like a MIRA FIVE ingest: is MIRAFIVE_HOST right?`,
            { status },
          );
        } else {
          wait = retryAfterMs(response.headers.get("retry-after"));
          const reason =
            isRecord(body) && typeof body.error === "string" ? body.error : `HTTP ${status}`;
          if (status === 429) {
            failure = new MiraError("rate_limited", `erasure rate limited (${reason})`, { status });
          } else if (retryable(status)) {
            failure = new MiraError("unavailable", `erasure failed (${reason})`, { status });
          } else if (status === 400) {
            failure = new MiraError("invalid_input", `erasure refused: ${reason}`, { status });
          } else {
            const hint =
              reason === "secret_key_required"
                ? " (this is a public key)"
                : status === 401 || status === 403
                  ? " (check the secret key)"
                  : "";
            failure = new MiraError("config", `erasure refused: ${reason}${hint}`, { status });
          }
        }
      } catch (error) {
        failure = new MiraError("unavailable", `cannot reach ${where}`, { cause: error });
      }
      // A longer wait than allowed is the caller's to schedule: the error stays retryable.
      if (!failure.retryable || attempt >= maxRetries || wait > this.maxRetryAfterMs) {
        throw failure;
      }
      await sleep(backoffMs(attempt, wait));
    }
  }

  /** Sends everything waiting. Resolves once delivered or given up (see `onError`); never rejects. */
  flush(): Promise<void> {
    const state = this.state;
    clearTimeout(state.timer);
    state.timer = undefined;
    state.flushing = state.flushing
      .then(() => this.drain())
      .catch((error: unknown) => {
        this.report(new MiraError("dropped", "flush failed", { cause: error }));
      });
    return state.flushing;
  }

  /**
   * Flushes, stops the timer and refuses new events. Call it before the process exits. Events
   * that could not be sent within the flush deadline are reported as `dropped`.
   */
  async shutdown(): Promise<void> {
    const state = this.state;
    state.closed = true;
    await this.flush();
    clearTimeout(state.timer);
    state.timer = undefined;
    const left = state.queue.splice(0);
    if (left.length) {
      this.report(
        new MiraError("dropped", `${left.length} event(s) not sent before shutdown`, {
          eventIds: left.map((event) => event.event_id),
        }),
      );
    }
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.shutdown();
  }

  private request(url: string, init: RequestInit): Promise<Response> {
    // Looked up on every request, so a `fetch` replaced after this client was made is used.
    return this.customFetch ? this.customFetch(url, init) : globalThis.fetch(url, init);
  }

  private subscription(input: RevenueInput): NonNullable<Revenue["subscription"]> {
    const given: unknown = input.subscription;
    const subscriptionId = isRecord(given) ? id("revenue", "subscription.id", given.id) : undefined;
    if (!isRecord(given) || !subscriptionId) {
      throw new MiraError("invalid_input", "revenue: subscription.id is required");
    }
    const interval = given.interval;
    if (interval !== undefined && !oneOf(billingIntervals, interval)) {
      throw new MiraError(
        "invalid_input",
        `revenue: subscription.interval must be one of ${billingIntervals.join(", ")}`,
      );
    }
    const count = given.intervalCount;
    if (
      count !== undefined &&
      (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 36)
    ) {
      throw new MiraError(
        "invalid_input",
        "revenue: subscription.intervalCount must be an integer from 1 to 36",
      );
    }
    const { periodStart, periodEnd } = input.subscription ?? {};
    return {
      id: subscriptionId,
      ...(interval ? { interval } : {}),
      ...(typeof count === "number" ? { interval_count: count } : {}),
      ...(periodStart !== undefined ? { period_start: toIso(periodStart) } : {}),
      ...(periodEnd !== undefined ? { period_end: toIso(periodEnd) } : {}),
    };
  }

  private context(event: string, given: ContextInput | undefined): EventContext {
    const context: EventContext = { library: LIBRARY };
    if (!given) return context;
    if (typeof given.ip === "string" && given.ip) {
      // A cut address would be someone else's.
      if (given.ip.length <= 45) context.ip = given.ip;
      else
        this.report(
          new MiraError("invalid_input", `${event}: context.ip dropped (at most 45 characters)`),
        );
    }
    const userAgent = text(given.userAgent, 1024);
    if (userAgent) context.user_agent = userAgent;
    const page = texts(given.page, {
      url: LIMITS.urlLength,
      referrer: LIMITS.urlLength,
      title: LIMITS.stringLength,
    });
    if (page) context.page = page;
    const max = LIMITS.stringLength;
    const app = texts(given.app, { name: max, version: max, build: max, namespace: max });
    if (app) context.app = app;
    const locale = text(given.locale, 35);
    if (locale) context.locale = locale;
    const timezone = text(given.timezone, 64);
    if (timezone) context.timezone = timezone;
    if (given.location) {
      // A bad location would make the ingest refuse the whole event: drop only the location.
      if (validLocation(given.location)) {
        context.location = {
          latitude: given.location.latitude,
          longitude: given.location.longitude,
        };
      } else {
        this.report(
          new MiraError(
            "invalid_input",
            `${event}: location dropped (latitude -90..90, longitude -180..180)`,
          ),
        );
      }
    }
    return context;
  }

  private push(
    base: Pick<QueuedEvent, "type" | "event"> & Partial<QueuedEvent>,
    input: Common,
    scope: Scope = this.scope,
  ) {
    const state = this.state;
    if (state.closed) throw new MiraError("shut_down", `${base.event}: the client was shut down`);
    if (input.eventId !== undefined && !isUuid(input.eventId)) {
      throw new MiraError(
        "invalid_input",
        `${base.event}: eventId must be a UUID (see eventIdFor)`,
      );
    }
    const userId = id(base.event, "userId", input.userId ?? scope.userId);
    const anonymousId = id(base.event, "anonymousId", input.anonymousId ?? scope.anonymousId);
    const given =
      input.context && scope.context
        ? { ...scope.context, ...input.context }
        : (input.context ?? scope.context);
    const event: QueuedEvent = {
      ...base,
      event_id: input.eventId?.toLowerCase() ?? uuidv7(),
      timestamp: toIso(input.timestamp),
      context: this.context(base.event, given),
      consent: toConsent(input.consent ?? scope.consent),
    };
    if (userId) event.user_id = userId;
    if (anonymousId) event.anonymous_id = anonymousId;

    if (!this.enabled) return;
    state.queue.push(event);
    if (state.queue.length > MAX_QUEUE) {
      const dropped = state.queue.splice(0, state.queue.length - MAX_QUEUE);
      this.report(
        new MiraError("queue_full", "queue full, oldest events dropped", {
          eventIds: dropped.map((item) => item.event_id),
        }),
      );
    }
    if (state.queue.length >= this.flushAt && Date.now() >= state.openUntil) void this.flush();
    else this.schedule(this.flushIntervalMs);
  }

  private schedule(delayMs: number) {
    const state = this.state;
    if (state.timer !== undefined || state.closed) return;
    const timer = setTimeout(
      () => {
        state.timer = undefined;
        void this.flush();
      },
      Math.min(Math.max(delayMs, state.openUntil - Date.now()), MAX_DELAY_MS),
    );
    // Do not keep a Node or Bun process alive just for the timer; `shutdown()` does the last flush.
    if (isRecord(timer) && typeof timer.unref === "function") timer.unref();
    state.timer = timer;
  }

  private async drain() {
    const state = this.state;
    const deadline = Date.now() + this.flushDeadlineMs;
    while (state.queue.length) {
      // The ingest failed a moment ago, or this flush had its time: the events wait for the timer.
      if (Date.now() < state.openUntil || Date.now() >= deadline) {
        this.schedule(0);
        return;
      }
      const batch = state.queue.splice(0, this.flushAt);
      // Numbered when formed, so a batch dropped for good leaves a gap the server can count.
      state.seq += 1;
      // One batch at a time, on purpose: order is kept and a struggling ingest is not hammered.
      if (!(await this.send(batch, state.seq, deadline))) {
        state.openUntil = Date.now() + BREAKER_MS;
        if (state.queue.length) this.schedule(0);
        return;
      }
    }
  }

  /**
   * One batch with retries: the same events, ids and `seq` every time; the ingest deduplicates.
   * False when it was given up although a later try might work, so the network is left alone.
   */
  private async send(batch: QueuedEvent[], seq: number, deadline: number): Promise<boolean> {
    const eventIds = batch.map((event) => event.event_id);
    for (let attempt = 0; ; attempt += 1) {
      let status: number | undefined;
      let wait = 0;
      let cause: unknown;
      try {
        const response = await this.request(this.endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.key}`,
            "user-agent": `${LIBRARY.name}/${LIBRARY.version}`,
          },
          body: JSON.stringify({
            sent_at: new Date().toISOString(),
            stream: this.stream,
            seq,
            events: batch,
          }),
          signal: AbortSignal.timeout(Math.max(1, Math.min(this.timeoutMs, deadline - Date.now()))),
        });
        status = response.status;
        if (response.ok) {
          const rejected = rejectedOf(await response.json().catch(() => undefined));
          if (rejected.length) {
            this.report(
              new MiraError(
                "rejected",
                `${rejected.length} event(s) rejected: ${rejected[0]?.reason}`,
                { status, eventIds: rejected.map((item) => eventIds[item.index] ?? "") },
              ),
            );
          }
          return true;
        }
        wait = retryAfterMs(response.headers.get("retry-after"));
        if (!retryable(status)) {
          const hint =
            status === 401 || status === 403
              ? " (check the secret key)"
              : status === 402
                ? " (the project's plan is paused)"
                : "";
          this.report(
            new MiraError("dropped", `batch refused: HTTP ${status}${hint}`, { status, eventIds }),
          );
          return true;
        }
      } catch (error) {
        cause = error;
      }
      const delay = backoffMs(attempt, wait);
      let why: string | undefined;
      if (wait > this.maxRetryAfterMs)
        why = `: the ingest asked to wait ${Math.ceil(wait / 1000)} s`;
      else if (attempt >= this.maxRetries) why = "";
      else if (delay >= deadline - Date.now()) why = ": the flush deadline passed";
      if (why !== undefined) {
        this.report(
          new MiraError(
            "dropped",
            `batch dropped after ${attempt + 1} attempt${attempt ? "s" : ""}${why}`,
            { status, eventIds, cause },
          ),
        );
        return false;
      }
      await sleep(delay);
    }
  }

  /** Runs an event method; a refused event is reported with the `eventId` it was given. */
  private safely(input: { eventId?: unknown } | undefined, action: () => void) {
    try {
      action();
    } catch (thrown) {
      const error =
        thrown instanceof MiraError
          ? thrown
          : new MiraError("invalid_input", "unexpected error", { cause: thrown });
      const eventId: unknown = isRecord(input) ? input.eventId : undefined;
      if (typeof eventId === "string" && !error.eventIds.length) {
        error.eventIds.push(eventId.toLowerCase());
      }
      this.report(error);
    }
  }

  private report(error: MiraError) {
    try {
      this.onError(error);
    } catch {
      // A throwing error handler must not break the caller either.
    }
  }
}
