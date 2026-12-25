/**
 * The MIRA FIVE wire format, as plain TypeScript: what every SDK sends to `/v1/batch`.
 *
 * The server validates it with Zod (`packages/schema` in the MIRA FIVE monorepo); `wire.test.ts`
 * proves both describe the same shape, so these types cannot drift from what the ingest accepts.
 * Keeping Zod out of here keeps every SDK free of runtime dependencies.
 */

/** The ingest every SDK talks to unless told otherwise. */
export const DEFAULT_HOST = "https://events.mirafive.io";

/** Limits the ingest enforces. SDKs apply them before sending, so one bad value never costs an event. */
export const LIMITS = {
  eventsPerBatch: 100,
  nameLength: 120,
  propertyKeys: 64,
  propertyKeyLength: 100,
  stringLength: 2048,
  arrayLength: 50,
  urlLength: 4096,
  idLength: 200,
  /** Lines of an order (`revenue.items`). */
  orderItems: 100,
  /** `custom:` external ids per event. */
  customIds: 10,
  /** Money in minor units, either way. */
  maxMinor: 1e15,
  /** Events older than this are rejected unless they come with a secret key (backfills). */
  maxClientAgeDays: 7,
  /** A larger request body, in UTF-8 bytes, is refused whole. */
  bodyBytes: 512 * 1024,
} as const;

/** Event names MIRA defines. Your own event names must not start with `$`. */
export const reservedEvents = [
  "$pageview",
  "$screen",
  "$identify",
  "$group",
  "$consent_changed",
  "$revenue",
  "$app_install",
  "$app_open",
  "$touchpoint",
  "$engagement",
  "$outbound_click",
  "$file_download",
  "$form_submit",
  "$retract",
  "$exposure",
] as const;
export type ReservedEvent = (typeof reservedEvents)[number];

/**
 * Why an event is withdrawn with `$retract`: a track event whose properties are
 * `{ event_id, reason? }`. Only a secret key may send it.
 */
export const retractReasons = ["duplicate", "spam", "test", "other"] as const;
export type RetractReason = (typeof retractReasons)[number];

/**
 * The keys of an A/B test and of its variants. An `$exposure`, a track event with the properties
 * `{ experiment, variant }`, says that the person sees that variant; the ingest adds `arm`
 * (`experiment:variant`) for reports.
 */
export const experimentKey = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** One purpose's state. `unknown`: the banner is still open, so the event is collected at tier 0. */
export const consentStates = ["granted", "denied", "unknown"] as const;
export type ConsentState = (typeof consentStates)[number];

/**
 * The consent an event was collected under. Server SDKs send `not_applicable` for facts only the
 * server knows, such as a paid invoice.
 */
export type Consent = { analytics: ConsentState; marketing?: ConsentState } | "not_applicable";

/** Property values: scalars, or arrays of scalars. SDKs flatten nested objects to dot keys. */
export type PropertyValue = string | number | boolean | null | (string | number | boolean)[];
export type Properties = Record<string, PropertyValue>;

/** Ids of the same person in other systems, so connectors can link their money to the user. */
export const externalIdTypes = [
  "stripe_customer",
  "revenuecat_app_user",
  "shopify_customer",
  "shopware_customer",
] as const;
export type ExternalIdType = (typeof externalIdTypes)[number];
/**
 * Your own id type for a person, such as a CRM's: `custom:` and a lowercase slug of 1 to 40
 * characters (`custom:hubspot`), matching `customIdType`. Never verified for money.
 */
export type CustomIdType = `custom:${string}`;
/** `custom:` and a lowercase slug: letters, digits, `_` and `-`, starting with a letter or digit. */
export const customIdType = /^custom:[a-z0-9][a-z0-9_-]{0,39}$/;
export type ExternalIds = Partial<Record<ExternalIdType | CustomIdType, string>>;

/** What a ledger entry is: one-time money, a subscription payment, or money taken back. */
export const revenueKinds = [
  "charge",
  "subscription_payment",
  "refund",
  "dispute",
  "dispute_won",
] as const;
export type RevenueKind = (typeof revenueKinds)[number];

/** How often a subscription bills: every `interval_count` days, weeks, months or years. */
export const billingIntervals = ["day", "week", "month", "year"] as const;
export type BillingInterval = (typeof billingIntervals)[number];

/** One line of an order. */
export interface OrderItem {
  /** The product's id or SKU. Trimmed; 1 to 2048 characters. */
  product: string;
  /** Trimmed; 1 to 2048 characters. Leave it out rather than sending it empty. */
  variant?: string;
  /** 1 to 1,000,000. Default 1. */
  quantity?: number;
  /** The price of one, in minor units, tax included, before the order's discount. 0 to 10^15. */
  price: number;
}

/** Money on an event, in integer minor units. Only secret keys may send it. */
export interface Revenue {
  /** What the customer paid, tax included. Negative for a refund or dispute. */
  amount: number;
  /** ISO 4217, for example `EUR`. */
  currency: string;
  /** The provider object (`stripe:ch_123`); the ledger keeps one entry per id. */
  entry_id?: string;
  kind?: RevenueKind;
  /** @deprecated Ignored by the server since 2.2.0, and removed in 3.0.0. */
  fee?: number;
  /** The tax (VAT) included in `amount`, in minor units, 0 to 10^15. An order detail. */
  tax?: number;
  /** The shipping included in `amount`, in minor units, 0 to 10^15. */
  shipping?: number;
  /** The discount already taken off `amount`, in minor units, 0 to 10^15. */
  discount?: number;
  /** The order's lines, at most 100. */
  items?: OrderItem[];
  refund_of?: string;
  product?: string;
  subscription?: {
    id: string;
    interval?: BillingInterval;
    interval_count?: number;
    period_start?: string;
    period_end?: string;
  };
}

/** Touchpoints that are not a visit: a survey answer, an offline contact, a redeemed code. */
export const touchpointKinds = ["survey", "offline", "code", "custom"] as const;
export type TouchpointKind = (typeof touchpointKinds)[number];

/** The kinds a public key (browser, app) may send. The others need a secret key. */
export const publicTouchpointKinds = ["survey"] as const satisfies readonly TouchpointKind[];

/** MIRA's channels a touchpoint may name. */
export const touchpointChannels = [
  "paid_search",
  "paid_social",
  "paid_other",
  "organic_search",
  "organic_social",
  "ai_assistant",
  "email",
  "affiliate",
  "display",
  "video",
  "qr",
  "app_store",
  "referral",
  "direct",
] as const;
export type TouchpointChannel = (typeof touchpointChannels)[number];

/** What the SDK knows about where and how the event happened. */
export interface EventContext {
  page?: { url?: string; referrer?: string; title?: string };
  app?: { name?: string; version?: string; build?: string; namespace?: string };
  device?: {
    type?: "desktop" | "mobile" | "tablet" | "tv" | "other";
    manufacturer?: string;
    model?: string;
  };
  os?: { name?: string; version?: string };
  screen?: { width?: number; height?: number; density?: number };
  viewport?: { width?: number; height?: number };
  locale?: string;
  languages?: string[];
  timezone?: string;
  /** A location the site or app already has. MIRA rounds it to 2 decimals (about 1 km). */
  location?: { latitude: number; longitude: number };
  library?: { name: string; version: string };
  /** Server SDKs only: the end user's IP and user agent, for geo and device. Never stored. */
  ip?: string;
  user_agent?: string;
}

/** One event on the wire. */
export interface WireEvent {
  /** UUIDv7 made by the SDK. The same id twice is one event. */
  event_id: string;
  type: "track" | "page" | "screen" | "identify" | "group";
  event: string;
  timestamp?: string;
  /** Only with analytics consent. */
  anonymous_id?: string;
  user_id?: string;
  session_id?: string;
  group_id?: string;
  /**
   * `$engagement` only: the `event_id` of the pageview it measures. The server attaches the
   * engagement to that pageview's visit for up to 24 hours (a tab shown again after an hour). Only a hint: the
   * server drops a malformed id and keeps the event, and older servers ignore the field.
   */
  page_event_id?: string;
  properties?: Properties;
  traits?: Properties;
  external_ids?: ExternalIds;
  revenue?: Revenue;
  context?: EventContext;
  consent?: Consent;
}

/** A batch, to `/v1/batch` (JSON) or `/v1/p` (`text/plain`, from `sendBeacon`). */
export interface WireBatch {
  key?: string;
  sent_at?: string;
  /** A random id per SDK instance, in memory only. */
  stream?: string;
  /** The stream's batch number from 1. A retry resends the same number. */
  seq?: number;
  events: WireEvent[];
}

/** The ingest's answer. Per-event problems are listed, never thrown. */
export interface BatchResult {
  accepted: number;
  duplicates: number;
  rejected: { index: number; reason: string }[];
}

/**
 * The answer to `DELETE /v1/persons/:userId` (GDPR Art. 17), which erases one person with a secret
 * key. The proof of the erasure, as MIRA FIVE's People page records it. Erasing a person nothing
 * is stored about, or one already erased, succeeds with zero rows, so a retry is always safe.
 * Events that name the erased person afterwards are refused for 30 days (`rejected` reason
 * starts with `erased:`).
 */
export interface PersonErasure {
  /** The deletion request, listed in the project's privacy log. */
  request_id: string;
  /** Rows deleted per table. */
  deleted: Record<string, number>;
  /** Revenue events kept without the person, so totals stay correct. */
  revenue_kept: number;
  /** ISO 8601. */
  completed_at: string;
}

/** The `error` of a non-2xx answer of `DELETE /v1/persons/:userId`. */
export type PersonErasureError =
  | "missing_key"
  | "unknown_key"
  | "secret_key_required"
  | "secret_key_in_browser"
  | "invalid_user_id"
  | "rate_limited"
  | "erasure_failed";

/** The path that erases a person; `userId` is encoded, so an email or a slash is safe. */
export const personErasurePath = (userId: string): string =>
  `/v1/persons/${encodeURIComponent(userId)}`;
