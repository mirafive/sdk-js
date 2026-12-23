/**
 * The script tag's CMP adapters: each one's detection is in `mira.js`, its subscription in the
 * consent file of the same release (`consent-script.ts`), which loads only once a banner is
 * detected. A page without one of these banners never fetches it.
 */
import { detectBorlabs } from "./borlabs";
import { detectCcm19 } from "./ccm19";
import { detectConsentMode } from "./consent-mode";
import { detectConsentmanager } from "./consentmanager";
import { detectCookiebot } from "./cookiebot";
import { detectTcf } from "./tcf";
import type { ConsentAdapter, Host } from "./types";
import { detectUsercentrics } from "./usercentrics";

/** The consent file's adapters, by name. */
export type ConsentFile = Readonly<Record<string, ConsentAdapter>>;

/**
 * An adapter that detects here and subscribes with the consent file's adapter of the same name,
 * once the file is there. Until then the consent stays what it was, as while the banner's own
 * script loads; a file that cannot be loaded leaves it there, so nothing is stored.
 */
export const lazyAdapter = (
  name: string,
  detect: (host: Host) => boolean,
  load: () => Promise<ConsentFile>,
): ConsentAdapter => ({
  name,
  // Google Consent Mode is the one a real banner outranks.
  fallback: detect === detectConsentMode,
  detect,
  subscribe(host, emit) {
    let stop: (() => void) | undefined;
    let live = true;
    load()
      .then((file) => {
        if (live) stop = file[name]?.subscribe(host, emit);
      })
      // A broken CMP or a missing file must never break the host page or the SDK.
      .catch(() => {});
    return () => {
      live = false;
      stop?.();
    };
  },
});

/** `defaultAdapters`, in the same order, each subscribing from the consent file. */
export const lazyAdapters = (load: () => Promise<ConsentFile>): ConsentAdapter[] =>
  Object.entries({
    usercentrics: detectUsercentrics,
    cookiebot: detectCookiebot,
    consentmanager: detectConsentmanager,
    ccm19: detectCcm19,
    borlabs: detectBorlabs,
    tcf: detectTcf,
    "consent-mode": detectConsentMode,
  }).map(([name, detect]) => lazyAdapter(name, detect, load));
