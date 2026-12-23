import {
  customIdType,
  externalIdTypes,
  LIMITS,
  type CustomIdType,
  type ExternalIds,
  type ExternalIdType,
  type OrderItem,
  type Properties,
  type Revenue,
} from "./wire";

const MAX_STRING = LIMITS.stringLength;
const MAX_KEY = LIMITS.propertyKeyLength;
const MAX_ARRAY = LIMITS.arrayLength;
const MAX_DEPTH = 3;

/**
 * At most `max` UTF-16 code units, as the ingest counts them, without splitting a character in
 * two: a lone surrogate half would reach the server as a broken character.
 */
export const cutText = (text: string, max: number): string =>
  text.length > max ? text.slice(0, max).replace(/[\ud800-\udbff]$/, "") : text;

type Scalar = string | number | boolean | null;

function scalar(value: unknown): Scalar | undefined {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return cutText(value, MAX_STRING);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  return undefined;
}

/**
 * Turns whatever the caller passes into properties the ingest accepts: nested objects are
 * flattened to dot keys (`plan.name`), dates become ISO strings, functions and `undefined` are
 * dropped, and every limit is applied here. The ingest validates each event on its own and
 * rejects the whole event on a violation, so trimming here keeps the rest of the data.
 *
 * `maxKeys` is lower than 64 when the caller adds properties of its own (a touchpoint's fields),
 * so the event still fits. `onDropped` hears the key of a list that held objects or lists: the wire
 * has no place for them, and `items: [{ … }]` would otherwise become an empty list without a word.
 */
export function cleanProperties(
  input: unknown,
  maxKeys: number = LIMITS.propertyKeys,
  onDropped?: (key: string) => void,
): Properties {
  const output: Properties = {};
  // NaN or more than 64 is 64.
  const limit = maxKeys < LIMITS.propertyKeys ? maxKeys : LIMITS.propertyKeys;
  let count = 0;

  const walk = (value: unknown, prefix: string, depth: number) => {
    if (!value || typeof value !== "object" || value instanceof Date) return;
    for (const [rawKey, item] of Object.entries(value)) {
      if (count >= limit) return;
      const key = cutText(prefix ? `${prefix}.${rawKey}` : rawKey, MAX_KEY);
      if (!key) continue;
      if (Array.isArray(item)) {
        const list = item
          .map(scalar)
          .filter(
            (entry): entry is string | number | boolean => entry !== undefined && entry !== null,
          );
        if (item.some((entry) => typeof entry === "object" && scalar(entry) === undefined)) {
          onDropped?.(key);
        }
        output[key] = list.slice(0, MAX_ARRAY);
        count += 1;
        continue;
      }
      const flat = scalar(item);
      if (flat !== undefined) {
        output[key] = flat;
        count += 1;
      } else if (item && typeof item === "object" && depth < MAX_DEPTH) {
        walk(item, key, depth + 1);
      }
    }
  };

  walk(input, "", 0);
  return output;
}

const isCustomIdType = (type: string): type is CustomIdType => customIdType.test(type);

/** An id the ingest takes: a string with more than whitespace, of at most 200 characters. */
const usableId = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "" && value.length <= LIMITS.idLength;

/**
 * The known types (`externalIdTypes`) with usable values only; `undefined` when nothing is left.
 * What the browser SDK sends: custom types come from servers.
 */
export function cleanKnownExternalIds(
  input: unknown,
): Partial<Record<ExternalIdType, string>> | undefined {
  if (!input || typeof input !== "object") return undefined;
  const ids: Partial<Record<ExternalIdType, string>> = {};
  let found = false;
  for (const type of externalIdTypes) {
    const value: unknown = Reflect.get(input, type);
    if (usableId(value)) {
      ids[type] = value;
      found = true;
    }
  }
  return found ? ids : undefined;
}

/**
 * Known types and `custom:` types (at most 10) with usable values only; `undefined` when nothing
 * is left. An id is never cut short or trimmed: a changed id would link the money to the wrong
 * person, so an unusable one is dropped.
 */
export function cleanExternalIds(input: unknown): ExternalIds | undefined {
  if (!input || typeof input !== "object") return undefined;
  const ids: ExternalIds = { ...cleanKnownExternalIds(input) };
  let found = Object.keys(ids).length > 0;
  let custom = 0;
  for (const [type, value] of Object.entries(input)) {
    if (custom < LIMITS.customIds && isCustomIdType(type) && usableId(value)) {
      ids[type] = value;
      custom += 1;
      found = true;
    }
  }
  return found ? ids : undefined;
}

/** An order's details as an SDK takes them: the wire's names, values not checked yet. */
export interface OrderInput {
  tax?: unknown;
  shipping?: unknown;
  discount?: unknown;
  items?: unknown;
}

export type Order = Pick<Revenue, "tax" | "shipping" | "discount" | "items">;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const MAX_QUANTITY = 1_000_000;

/** Minor units, 0 to 10^15. */
const price = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= LIMITS.maxMinor;

/**
 * An order's details (`tax`, `shipping`, `discount`, `items`) exactly as the ingest checks them,
 * ready for `revenue`, or the first problem. The ingest refuses the whole event for a broken
 * detail, so an SDK reports the problem and sends the money without the order. Missing values
 * (`undefined`, `null`, an empty list) are left out; `product` and `variant` are trimmed, an empty
 * `variant` is left out, and `quantity` is left out when not given (the ingest counts 1).
 */
export function cleanOrder(input: OrderInput): { order: Order } | { issue: string } {
  const order: Order = {};
  for (const field of ["tax", "shipping", "discount"] as const) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (!price(value))
      return { issue: `${field} must be an integer from 0 to 10^15 (minor units)` };
    order[field] = value;
  }
  const items = input.items;
  if (items === undefined || items === null) return { order };
  if (!Array.isArray(items) || items.length > LIMITS.orderItems) {
    return { issue: `items is a list of at most ${LIMITS.orderItems} order lines` };
  }
  if (!items.length) return { order };
  const lines: OrderItem[] = [];
  for (const [index, item] of items.entries()) {
    const at = `items.${index}`;
    if (!isRecord(item)) return { issue: `${at} must be an object with product and price` };
    const product = typeof item.product === "string" ? item.product.trim() : "";
    if (!product || product.length > MAX_STRING) {
      return { issue: `${at}.product is required, at most ${MAX_STRING} characters` };
    }
    let variant: string | undefined;
    if (item.variant !== undefined && item.variant !== null) {
      if (typeof item.variant !== "string") return { issue: `${at}.variant must be a string` };
      variant = item.variant.trim();
      if (variant.length > MAX_STRING) {
        return { issue: `${at}.variant has at most ${MAX_STRING} characters` };
      }
    }
    const quantity = item.quantity;
    if (
      quantity !== undefined &&
      quantity !== null &&
      (typeof quantity !== "number" ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > MAX_QUANTITY)
    ) {
      return { issue: `${at}.quantity must be an integer from 1 to ${MAX_QUANTITY}` };
    }
    if (!price(item.price)) {
      return { issue: `${at}.price is required, an integer from 0 to 10^15 (minor units)` };
    }
    lines.push({
      product,
      ...(variant ? { variant } : {}),
      ...(typeof quantity === "number" ? { quantity } : {}),
      price: item.price,
    });
  }
  order.items = lines;
  return { order };
}
