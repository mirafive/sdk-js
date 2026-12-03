/**
 * What each tool takes the visitor's id in, as pure functions on strings: a tool sends the value
 * back with its webhook, where MIRA FIVE finds the visitor by it. Calendly has a parameter for it
 * (`salesforce_uuid`), Cal.com a metadata key, Typeform a hidden field in the fragment, Tally a
 * hidden field in the query.
 */
import { isRecord } from "../field";

/** Typeform's and Tally's hidden field, the name the customer adds to the form. */
export const FIELD = "mira_aid";
const CAL_KEY = "metadata[mira_aid]";
const CALENDLY_KEY = "salesforce_uuid";

/** The host itself or a subdomain, never a substring (`notcal.com`). */
const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

export type Tool = "calendly" | "cal" | "typeform" | "tally";

/** `assets.calendly.com` and `embed.typeform.com` serve the tools' scripts, not their pages. */
export function toolOf(host: string): Tool | undefined {
  if (within(host, "calendly.com")) return host === "assets.calendly.com" ? undefined : "calendly";
  if (within(host, "cal.com")) return "cal";
  if (within(host, "typeform.com")) return host === "embed.typeform.com" ? undefined : "typeform";
  if (within(host, "tally.so")) return "tally";
  return undefined;
}

/**
 * `list` with the pair `key=…` set to `entry`, or without it when `entry` is `undefined`; other
 * pairs stay as they are, in order.
 */
export function setPair(list: string, separator: string, key: string, entry: string | undefined) {
  const pairs = list.split(separator).filter(Boolean);
  const at = pairs.findIndex((pair) => pair === key || pair.startsWith(`${key}=`));
  if (entry === undefined) {
    if (at !== -1) pairs.splice(at, 1);
  } else if (at === -1) pairs.push(entry);
  else pairs[at] = entry;
  return pairs.join(separator);
}

/** A query parameter set or removed, touching the query only when something changes. */
function setParam(params: URLSearchParams, key: string, value: string | undefined) {
  if (value === undefined) {
    if (params.has(key)) params.delete(key);
  } else if (params.get(key) !== value) params.set(key, value);
}

/**
 * The URL with the visitor's id in the tool's own place, or without it when `id` is `undefined`.
 * `undefined` when the URL is no tool's or nothing changes. Calendly's `salesforce_uuid` is the
 * customer's when it holds a value that is not one of `ours` (ids this page handed out): it stays.
 */
export function rewrite(
  value: string,
  base: string,
  id: string | undefined,
  ours: ReadonlySet<string>,
): string | undefined {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const tool = toolOf(url.hostname);
  if (!tool) return undefined;
  const before = url.href;
  const params = url.searchParams;
  if (tool === "calendly") {
    const have = params.get(CALENDLY_KEY);
    const mine = id === undefined ? !!have && ours.has(have) : !have || ours.has(have);
    if (mine) setParam(params, CALENDLY_KEY, id);
  } else if (tool === "cal") setParam(params, CAL_KEY, id);
  else if (tool === "tally") setParam(params, FIELD, id);
  else {
    const hash = setPair(
      url.hash.slice(1),
      "&",
      FIELD,
      id === undefined ? undefined : `${FIELD}=${encodeURIComponent(id)}`,
    );
    if (hash !== url.hash.slice(1)) url.hash = hash;
  }
  return url.href === before ? undefined : url.href;
}

/**
 * Typeform's `data-tf-hidden` (`a=1,b=2`) with the id in it, or without it. `undefined` when
 * nothing changes.
 */
export function hiddenFields(list: string | null, id: string | undefined): string | undefined {
  const before = list ?? "";
  const next = setPair(before, ",", FIELD, id === undefined ? undefined : `${FIELD}=${id}`);
  return next === before ? undefined : next;
}

/**
 * Cal.com's `data-cal-config` (JSON) with the id in its metadata key, created when missing, other
 * keys kept; or without it. `undefined` when nothing changes or the JSON is not an object.
 */
export function calConfig(json: string | null, id: string | undefined): string | undefined {
  let config: Record<string, unknown> = {};
  if (json?.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return undefined;
    }
    if (!isRecord(parsed) || Array.isArray(parsed)) return undefined;
    config = parsed;
  }
  if (id === undefined) {
    if (!(CAL_KEY in config)) return undefined;
    const { [CAL_KEY]: _removed, ...rest } = config;
    return JSON.stringify(rest);
  }
  if (config[CAL_KEY] === id) return undefined;
  return JSON.stringify({ ...config, [CAL_KEY]: id });
}
