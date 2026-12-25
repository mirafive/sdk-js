/**
 * The script-tag entry, built to `dist/mira.js` and served at `/sdk/mira.js`.
 *
 * ```html
 * <script>
 *   window.mira = window.mira || function () { (mira.q = mira.q || []).push(arguments) };
 * </script>
 * <script async src="https://cdn.mirafive.io/sdk/mira.js" data-host="https://events.mirafive.io" data-key="mira_pk_…"></script>
 * ```
 *
 * Attributes on the script tag:
 * - `data-key` (required unless `mira('init', {...})` is queued): the project's public key.
 * - `data-host`: the ingest origin. Default: the origin the script was loaded from, so a
 *   first-party proxy works without extra settings.
 * - `data-consent`: `auto` (default, follow the CMP), `granted`, `denied`, or `analytics`
 *   (analytics granted, marketing denied).
 * - `data-consent="shopify"` on a Shopify storefront follows Shopify's consent (and any other
 *   banner that appears) and, with analytics consent, writes the visitor's id to a cookie and the
 *   cart attribute `_mira_aid`. Without it a Shopify page behaves like any other.
 * - `data-autocapture="false"`: turn off all autocapture. `data-spa`, `data-engagement`,
 *   `data-outbound`, `data-downloads`, `data-forms` set to `"false"` turn off one part. Behavior
 *   signals follow the project's setting; `data-autocapture="false"` turns them off too.
 * - `data-handoff-links="true"`: the visitor's id also goes into plain links to Calendly, Cal.com,
 *   Typeform and Tally, not only into their embeds (`handoffLinks`).
 *
 * What only some pages need is a file of its own beside this one, of the same release, cached for a
 * year and loaded only on a page that needs it: the CMP adapters' subscriptions once a banner is
 * detected, Shopify mode for `data-consent="shopify"`, the recorder for a recorded session,
 * the signals detector for a project that detects them, the experiments file for a page that asks for
 * the variant of an A/B test and the visitor id handoff for a page that
 * embeds Calendly, Cal.com, Typeform or Tally.
 */
import { watchNavigation } from "./autocapture";
import { watchEngagement, watchInteractions } from "./behavior";
import { lazyAdapters, type ConsentFile } from "./consent/lazy";
import type { ConsentChoice, Host } from "./consent/types";
import { createCore, type Mira, type MiraOptions, type ShopifyMode } from "./core";
import { type CreateExperiments, experimentsControl } from "./experiments/control";
import { type CreateHandoff, handoffControl } from "./handoff/control";
import { replayControl } from "./replay/control";
import { scriptLoader } from "./replay/script-loader";
import { siblingLoader, type Tag } from "./sibling";
import { type CreateSignals, signalsControl } from "./signals/control";

type Command =
  | "init"
  | "page"
  | "track"
  | "survey"
  | "identify"
  | "group"
  | "consent"
  | "variant"
  | "exposed"
  | "setLocation"
  | "reset"
  | "flush";
type Stub = ((...args: unknown[]) => unknown) & { q?: ArrayLike<unknown>[] };

const CONSENT: Record<string, "auto" | "shopify" | ConsentChoice> = {
  auto: "auto",
  granted: { analytics: true, marketing: true },
  denied: { analytics: false, marketing: false },
  analytics: { analytics: true, marketing: false },
  shopify: "shopify",
};

function optionsFromScript(script: HTMLScriptElement | null): MiraOptions | undefined {
  const data = script?.dataset;
  if (!data?.key) return undefined;
  let origin: string | undefined;
  try {
    // An inline script has no `src`, and `new URL("")` throws.
    origin = new URL(script?.src ?? "").origin;
  } catch {}
  return {
    key: data.key,
    host: data.host || origin,
    consent: CONSENT[data.consent ?? "auto"] ?? "auto",
    autocapture:
      data.autocapture === "false"
        ? false
        : Object.fromEntries(
            ["spa", "engagement", "outbound", "downloads", "forms"].map((part) => [
              part,
              data[part] !== "false",
            ]),
          ),
    debug: data.debug === "true",
    handoffLinks: data.handoffLinks === "true",
  };
}

function boot() {
  const host = window as unknown as Record<string, unknown>;
  // Loaded twice (two tags, a tag manager replaying it): keep the first instance.
  if ((host.mira as { loaded?: boolean } | undefined)?.loaded) return;

  const stubQueue = Array.from((host.mira as Stub | undefined)?.q ?? []);
  // Only while this script runs for the first time does the page say where it came from.
  const script = document.currentScript as HTMLScriptElement | null;
  const tag: Tag = { src: script?.src, nonce: script?.nonce };
  // The files of this release beside this script, each loaded the first time it is needed.
  const instance: Mira = createCore(undefined, window as unknown as Host, {
    replay: replayControl(scriptLoader(tag, document)),
    signals: signalsControl(siblingLoader<CreateSignals>(tag, document, "signals")),
    handoff: handoffControl(siblingLoader<CreateHandoff>(tag, document, "handoff")),
    experiments: experimentsControl(siblingLoader<CreateExperiments>(tag, document, "experiments")),
    adapters: lazyAdapters(siblingLoader<ConsentFile>(tag, document, "consent")),
    shopify: siblingLoader<ShopifyMode>(tag, document, "shopify"),
    capture: {
      engagement: watchEngagement,
      interactions: watchInteractions,
      navigation: watchNavigation,
    },
  });

  const mira = (command: Command, ...args: unknown[]): unknown => {
    const call = instance[command] as ((...values: unknown[]) => unknown) | undefined;
    return typeof call === "function" ? call(...args) : undefined;
  };
  // What a page reads rather than calls, such as the visitor's id for its order; `undefined` on the
  // stub, before this script has loaded.
  host.mira = Object.defineProperties(mira, {
    loaded: { value: true },
    anonymousId: { get: () => instance.anonymousId },
    status: { get: () => instance.status },
  });

  // Calls made before the script loaded, in order. `consent` and `init` from the stub queue still
  // win over the script attributes, because the instance applies them when it starts.
  let queuedInit: unknown;
  for (const entry of stubQueue) {
    const [command, ...args] = Array.from(entry);
    if (command !== "init") mira(command as Command, ...args);
    else if (!queuedInit) queuedInit = args[0];
  }
  const options = (queuedInit as MiraOptions | undefined) ?? optionsFromScript(script);
  if (options) {
    instance.init(options);
  }
}

try {
  boot();
} catch {
  // Never break the host page.
}
