import type { ConsentState } from "@mirafive/protocol";

import { isRecord } from "../field";
import type { ConsentAdapter, ConsentStatus, Host } from "./types";

/**
 * Google Consent Mode v2, read from the `dataLayer` (fallback when no CMP is detected).
 *
 * `gtag('consent', 'default' | 'update', {...})` pushes its `arguments` object onto `window.dataLayer`
 * (Google's gtag.js and Consent Mode docs). We replay every consent command in order and wrap
 * `dataLayer.push` to see later updates. GTM and gtag.js keep a previously installed `push` in
 * their own wrapper, so the order in which scripts load does not matter.
 *
 * Mapping: `analytics_storage` → analytics; `ad_storage` and `ad_user_data` (both granted) →
 * marketing. A purpose that only has a `default` of `denied` reads as `unknown`: the default is
 * the site's state before the person answered, not an answer. So does one with a default for some
 * regions (`region: ["DE", "AT"]`): which one is this visitor's depends on where they are, and the
 * page does not know it. An `update` is the answer, and no default takes it back.
 */
type Signal = "granted" | "denied";
interface Seen {
  value: Signal;
  updated: boolean;
  regional: boolean;
}

/** `gtag('consent', 'default' | 'update', {...})`, as it lies in the layer. */
const isCommand = (entry: unknown): entry is ArrayLike<unknown> =>
  isRecord(entry) &&
  entry[0] === "consent" &&
  (entry[1] === "default" || entry[1] === "update") &&
  Boolean(entry[2]);

/** The page's `dataLayer`, whose `push` gtag and GTM call. */
type Layer = unknown[] & { push: (...items: unknown[]) => number };
const isLayer = (value: unknown): value is Layer => Array.isArray(value);

export function fromDataLayer(entries: ArrayLike<unknown>): ConsentStatus | undefined {
  const seen: Record<string, Seen> = {};
  let found = false;
  for (const entry of Array.from(entries)) {
    if (!isCommand(entry)) continue;
    const updated = entry[1] === "update";
    const values = entry[2];
    if (!isRecord(values)) continue;
    found = true;
    for (const [key, value] of Object.entries(values)) {
      const before = seen[key];
      if ((value !== "granted" && value !== "denied") || (before?.updated && !updated)) continue;
      const regional = !updated && (before?.regional === true || values.region !== undefined);
      seen[key] = { value, updated, regional };
    }
  }
  if (!found) return undefined;

  const read = (...keys: string[]): ConsentState => {
    const signals = keys.map((key) => seen[key]);
    if (signals.every((signal) => signal?.value === "granted" && !signal.regional)) {
      return "granted";
    }
    // A denial counts only once the person (or the CMP for them) updated it.
    return signals.some((signal) => signal?.value === "denied" && signal.updated)
      ? "denied"
      : "unknown";
  };
  return { analytics: read("analytics_storage"), marketing: read("ad_storage", "ad_user_data") };
}

/** The page's `dataLayer` holds a consent command (what `fromDataLayer` reads). */
export const detectConsentMode = (host: Host) =>
  isLayer(host.dataLayer) && host.dataLayer.some(isCommand);

export const consentMode: ConsentAdapter = {
  name: "consent-mode",
  fallback: true,
  detect: detectConsentMode,
  subscribe(host, emit) {
    const layer = host.dataLayer;
    if (!isLayer(layer)) return () => {};
    // Runs inside the page's own `dataLayer.push`: nothing may throw back into gtag or GTM.
    const report = () => {
      try {
        const status = fromDataLayer(layer);
        if (status) emit(status);
      } catch {
        // A malformed command: the consent stays what it was.
      }
    };
    const original = layer.push;
    const wrapped = function (this: unknown, ...items: unknown[]) {
      const result = original.apply(this, items);
      if (items.some(isCommand)) report();
      return result;
    };
    layer.push = wrapped;
    report();
    return () => {
      // Only unwrap if nobody wrapped us in the meantime; otherwise their chain would break.
      if (layer.push === wrapped) layer.push = original;
    };
  },
};
