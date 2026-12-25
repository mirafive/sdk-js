/**
 * Validates events and batches exactly as the MIRA FIVE ingest does, without dependencies. For
 * SDK test suites, for integrations in other languages (`mirafive-validate`, see `cli.ts`), and
 * for checking an event before sending it.
 *
 * The rules mirror the ingest's own schema; the MIRA FIVE monorepo runs the same inputs through
 * both on every build and fails when they disagree.
 */
import {
  billingIntervals,
  consentStates,
  customIdType,
  externalIdTypes,
  LIMITS,
  experimentKey,
  retractReasons,
  revenueKinds,
  touchpointChannels,
  touchpointKinds,
} from "./wire";

/** One problem: where (`events.0.revenue.amount`) and what. */
export interface Issue {
  path: string;
  message: string;
}

type Check = (value: unknown, path: string, issues: Issue[]) => void;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const join = (path: string, key: string | number) => (path ? `${path}.${key}` : String(key));

/** A UUID as the ingest's schema accepts it (Zod's `uuid`): version 1 to 8, nil and max. */
export const UUID =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
const DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|([+-])(\d{2}):(\d{2}))$/;

/** ISO 8601 date and time with `Z` or an offset, as the ingest accepts it. */
export function isDateTime(value: string): boolean {
  const match = DATETIME.exec(value);
  if (!match) return false;
  const [, year, month, day, hour, minute, second, , offsetHour, offsetMinute] = match;
  const days = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  return (
    Number(month) >= 1 &&
    Number(month) <= 12 &&
    Number(day) >= 1 &&
    Number(day) <= days &&
    Number(hour) <= 23 &&
    Number(minute) <= 59 &&
    Number(second) <= 59 &&
    (offsetHour === undefined || (Number(offsetHour) <= 23 && Number(offsetMinute) <= 59))
  );
}

/**
 * A string's length as the ingest's schema counts it (Zod 4.6): in code points, so a surrogate
 * pair (an emoji) is one character. SDKs cut in UTF-16 code units, which is never less.
 */
function codePoints(text: string): number {
  let count = text.length;
  for (let index = 0; index < text.length - 1; index += 1) {
    if (
      (text.charCodeAt(index) & 0xfc00) === 0xd800 &&
      (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00
    ) {
      count -= 1;
      index += 1;
    }
  }
  return count;
}

const string =
  (options: {
    min?: number;
    max: number;
    trim?: boolean;
    pattern?: RegExp;
    hint?: string;
  }): Check =>
  (value, path, issues) => {
    if (typeof value !== "string") {
      issues.push({ path, message: "expected a string" });
      return;
    }
    const text = options.trim ? value.trim() : value;
    const length = codePoints(text);
    if (options.min !== undefined && length < options.min) {
      issues.push({ path, message: `at least ${options.min} character(s)` });
    } else if (length > options.max) {
      issues.push({ path, message: `at most ${options.max} characters` });
    }
    if (options.pattern && !options.pattern.test(text)) {
      issues.push({ path, message: options.hint ?? "invalid format" });
    }
  };

const dateTime: Check = (value, path, issues) => {
  if (typeof value !== "string" || !isDateTime(value)) {
    issues.push({ path, message: "expected an ISO 8601 date and time with Z or an offset" });
  }
};

const oneOf =
  (values: readonly string[]): Check =>
  (value, path, issues) => {
    if (typeof value !== "string" || !values.includes(value)) {
      issues.push({ path, message: `expected one of ${values.join(", ")}` });
    }
  };

const integer =
  (min: number, max: number): Check =>
  (value, path, issues) => {
    if (typeof value !== "number" || !Number.isInteger(value)) {
      {
        issues.push({ path, message: "expected an integer" });
        return;
      }
    }
    if (value < min || value > max) issues.push({ path, message: `expected ${min} to ${max}` });
  };

const number =
  (options: { min?: number; max?: number; positive?: boolean; int?: boolean }): Check =>
  (value, path, issues) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      {
        issues.push({ path, message: "expected a number" });
        return;
      }
    }
    if (options.int && !Number.isInteger(value))
      issues.push({ path, message: "expected an integer" });
    if (options.positive && value <= 0)
      issues.push({ path, message: "expected a positive number" });
    if (options.min !== undefined && value < options.min) {
      issues.push({ path, message: `at least ${options.min}` });
    }
    if (options.max !== undefined && value > options.max) {
      issues.push({ path, message: `at most ${options.max}` });
    }
  };

/** An object with optional fields; unknown fields are allowed (the ingest ignores them). */
const object =
  (fields: Record<string, Check>, required: string[] = []): Check =>
  (value, path, issues) => {
    if (!isObject(value)) {
      issues.push({ path, message: "expected an object" });
      return;
    }
    for (const [key, check] of Object.entries(fields)) {
      if (value[key] === undefined) {
        if (required.includes(key)) issues.push({ path: join(path, key), message: "required" });
        continue;
      }
      check(value[key], join(path, key), issues);
    }
  };

const scalar = (value: unknown) =>
  typeof value === "boolean" ||
  (typeof value === "number" && Number.isFinite(value)) ||
  (typeof value === "string" && codePoints(value) <= LIMITS.stringLength);

const properties: Check = (value, path, issues) => {
  if (!isObject(value)) {
    issues.push({ path, message: "expected an object" });
    return;
  }
  const keys = Object.keys(value);
  for (const key of keys) {
    const at = join(path, key);
    if (key.length < 1 || codePoints(key) > LIMITS.propertyKeyLength) {
      issues.push({ path: at, message: `keys have 1 to ${LIMITS.propertyKeyLength} characters` });
    }
    const item = value[key];
    if (item === null || scalar(item)) continue;
    if (Array.isArray(item)) {
      if (item.length > LIMITS.arrayLength) {
        issues.push({ path: at, message: `at most ${LIMITS.arrayLength} items` });
      }
      item.forEach((entry, index) => {
        if (!scalar(entry)) {
          issues.push({ path: join(at, index), message: "expected a string, number or boolean" });
        }
      });
      continue;
    }
    issues.push({
      path: at,
      message:
        typeof item === "string"
          ? `at most ${LIMITS.stringLength} characters`
          : "expected a string, number, boolean, null or a list of them (nested objects are flattened by the SDKs)",
    });
  }
  if (keys.length > LIMITS.propertyKeys) {
    issues.push({ path, message: `at most ${LIMITS.propertyKeys} properties per event` });
  }
};

/**
 * The rules, built on first use: nothing runs when the module loads, so bundlers drop the
 * validator from apps that never call it (the browser SDK's script tag, for one).
 */
let built: { event: Check; touchpoint: Check; retract: Check; exposure: Check } | undefined;
function rules() {
  if (built) return built;
  const short = string({ max: LIMITS.stringLength });
  const url = string({ max: LIMITS.urlLength });
  const size = integer(0, 20_000);

  const context = object({
    page: object({ url, referrer: url, title: short }),
    app: object({ name: short, version: short, build: short, namespace: short }),
    device: object({
      type: oneOf(["desktop", "mobile", "tablet", "tv", "other"]),
      manufacturer: short,
      model: short,
    }),
    os: object({ name: short, version: short }),
    screen: object({ width: size, height: size, density: number({ positive: true, max: 10 }) }),
    viewport: object({ width: size, height: size }),
    locale: string({ max: 35 }),
    languages: (value, path, issues) => {
      if (!Array.isArray(value)) {
        issues.push({ path, message: "expected a list" });
        return;
      }
      if (value.length > 10) issues.push({ path, message: "at most 10 languages" });
      value.forEach((entry, index) => string({ max: 35 })(entry, join(path, index), issues));
    },
    timezone: string({ max: 64 }),
    location: object(
      {
        latitude: number({ min: -90, max: 90 }),
        longitude: number({ min: -180, max: 180 }),
      },
      ["latitude", "longitude"],
    ),
    library: object({ name: string({ max: 50 }), version: string({ max: 30 }) }, [
      "name",
      "version",
    ]),
    ip: string({ max: 45 }),
    user_agent: string({ max: 1024 }),
  });

  const consentState = oneOf(consentStates);
  const consent: Check = (value, path, issues) => {
    if (value === "not_applicable") return;
    if (!isObject(value)) {
      {
        issues.push({ path, message: 'expected { analytics, marketing } or "not_applicable"' });
        return;
      }
    }
    object({ analytics: consentState, marketing: consentState }, ["analytics"])(
      value,
      path,
      issues,
    );
  };

  const minor = integer(-LIMITS.maxMinor, LIMITS.maxMinor);
  const price = integer(0, LIMITS.maxMinor);
  const id = string({ max: LIMITS.idLength });
  const text = string({ min: 1, max: LIMITS.stringLength, trim: true });
  const line = object({ product: text, variant: text, quantity: integer(1, 1_000_000), price }, [
    "product",
    "price",
  ]);
  const revenue = object(
    {
      amount: minor,
      currency: string({ min: 3, max: 3, hint: "an ISO 4217 code" }),
      entry_id: id,
      kind: oneOf(revenueKinds),
      // `fee` is deprecated: unchecked and ignored, like any other unknown key.
      tax: price,
      shipping: price,
      discount: price,
      items: (value, path, issues) => {
        if (!Array.isArray(value)) {
          issues.push({ path, message: "expected a list" });
          return;
        }
        if (value.length > LIMITS.orderItems) {
          issues.push({ path, message: `at most ${LIMITS.orderItems} order lines` });
        }
        value.forEach((entry, index) => line(entry, join(path, index), issues));
      },
      refund_of: id,
      product: id,
      subscription: object(
        {
          id: string({ min: 1, max: LIMITS.idLength }),
          interval: oneOf(billingIntervals),
          interval_count: integer(1, 36),
          period_start: dateTime,
          period_end: dateTime,
        },
        ["id"],
      ),
    },
    ["amount", "currency"],
  );

  // Custom types as the ingest checks them: untrimmed values, at most 10 of them.
  const externalIds: Check = (value, path, issues) => {
    if (!isObject(value)) {
      issues.push({ path, message: "expected an object" });
      return;
    }
    let custom = 0;
    for (const [key, item] of Object.entries(value)) {
      const at = join(path, key);
      if (key.startsWith("custom:")) {
        custom += 1;
        if (!customIdType.test(key)) {
          issues.push({
            path: at,
            message: "a custom type is custom: and a lowercase slug of up to 40 characters",
          });
        } else if (typeof item !== "string") {
          if (item !== undefined) issues.push({ path: at, message: "expected a string" });
        } else if (!item.trim()) {
          issues.push({ path: at, message: "at least 1 character besides whitespace" });
        } else if (item.length > LIMITS.idLength) {
          // Unlike the schema's own strings, the ingest counts a custom id in UTF-16 code units.
          issues.push({ path: at, message: `at most ${LIMITS.idLength} UTF-16 code units` });
        }
      } else if (!(externalIdTypes as readonly string[]).includes(key)) {
        issues.push({
          path: at,
          message: `expected one of ${externalIdTypes.join(", ")}, or custom:<slug>`,
        });
      } else if (item !== undefined) {
        string({ min: 1, max: LIMITS.idLength })(item, at, issues);
      }
    }
    if (custom > LIMITS.customIds) {
      issues.push({ path, message: `at most ${LIMITS.customIds} custom ids per event` });
    }
  };

  const field = string({ max: 200, trim: true });
  const touchpoint = object(
    {
      kind: oneOf(touchpointKinds),
      channel: oneOf(touchpointChannels),
      source: field,
      medium: field,
      campaign: field,
      content: field,
      campaign_id: field,
      ad_group_id: field,
      ad_id: field,
      code: field,
      answer: string({ max: 500, trim: true }),
      external_ref: field,
    },
    ["kind"],
  );

  const eventId = string({ max: 36, pattern: UUID, hint: "expected a UUID" });
  const retractFields = { event_id: eventId, reason: oneOf(retractReasons) };
  // The ingest's parser drops an own `__proto__` key before it checks for unknown ones.
  const unknownRetractKey = (key: string) =>
    key !== "__proto__" && !Object.hasOwn(retractFields, key);
  const retractKnown = object(retractFields, ["event_id"]);
  const retract: Check = (value, path, issues) => {
    retractKnown(value, path, issues);
    if (isObject(value) && Object.keys(value).some(unknownRetractKey)) {
      issues.push({ path, message: "only event_id and reason" });
    }
  };

  const slug = string({
    max: 60,
    pattern: experimentKey,
    hint: "1 to 60 lowercase letters, digits and hyphens",
  });
  const exposure = object({ experiment: slug, variant: slug }, ["experiment", "variant"]);

  const event = object(
    {
      event_id: eventId,
      type: oneOf(["track", "page", "screen", "identify", "group"]),
      event: string({
        min: 1,
        max: LIMITS.nameLength,
        pattern: /^\P{Cc}+$/u,
        hint: "no control characters",
      }),
      timestamp: dateTime,
      anonymous_id: id,
      user_id: id,
      session_id: id,
      group_id: id,
      properties,
      traits: properties,
      external_ids: externalIds,
      revenue,
      context,
      consent,
    },
    ["event_id", "type", "event"],
  );

  built = { event, touchpoint, retract, exposure };
  return built;
}

/** Every problem the ingest would reject this event for; an empty list means it is accepted. */
export function validateEvent(value: unknown, path = ""): Issue[] {
  const issues: Issue[] = [];
  const { event, touchpoint, retract, exposure } = rules();
  event(value, path, issues);
  if (isObject(value) && value.event === "$retract") {
    if (value.type !== "track") {
      issues.push({ path: join(path, "type"), message: "$retract is a track event" });
    }
    retract(isObject(value.properties) ? value.properties : {}, join(path, "properties"), issues);
  }
  if (isObject(value) && value.event === "$exposure") {
    if (value.type !== "track") {
      issues.push({ path: join(path, "type"), message: "$exposure is a track event" });
    }
    exposure(isObject(value.properties) ? value.properties : {}, join(path, "properties"), issues);
  }
  if (isObject(value) && value.event === "$touchpoint") {
    if (value.type !== "track") {
      issues.push({ path: join(path, "type"), message: "$touchpoint is a track event" });
    }
    const props = isObject(value.properties) ? value.properties : {};
    const before = issues.length;
    touchpoint(props, join(path, "properties"), issues);
    const source = typeof props.source === "string" ? props.source.trim() : "";
    if (issues.length === before && !props.channel && !source) {
      issues.push({
        path: join(path, "properties.source"),
        message: "a touchpoint needs a channel or a source",
      });
    }
  }
  return issues;
}

const kib = (bytes: number) => `${Math.ceil(bytes / 1024)} KiB`;

/**
 * Problems with the batch envelope (key, sent_at, stream, seq, 1 to 100 events) and with each
 * event. The ingest rejects a bad envelope as a whole and a bad event on its own.
 */
export function validateBatch(value: unknown): Issue[] {
  const issues: Issue[] = [];
  object({
    key: string({ max: 100 }),
    sent_at: dateTime,
    stream: string({ min: 1, max: 64 }),
    seq: integer(1, 2_147_483_647),
  })(value, "", issues);
  if (!isObject(value)) return issues;
  const events = value.events;
  if (!Array.isArray(events)) {
    issues.push({ path: "events", message: "expected a list of events" });
    return issues;
  }
  if (events.length < 1 || events.length > LIMITS.eventsPerBatch) {
    issues.push({ path: "events", message: `1 to ${LIMITS.eventsPerBatch} events per batch` });
  }
  events.forEach((item, index) => issues.push(...validateEvent(item, join("events", index))));
  // The ingest refuses the whole body by its size; only a batch that is fine otherwise is weighed.
  if (!issues.length) {
    const size = new TextEncoder().encode(JSON.stringify(value)).length;
    if (size > LIMITS.bodyBytes) {
      issues.push({
        path: "",
        message: `a batch is at most ${kib(LIMITS.bodyBytes)}, this one has ${kib(size)}`,
      });
    }
  }
  return issues;
}
