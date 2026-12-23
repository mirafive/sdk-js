/**
 * Shopify mode (`consent: 'shopify'`), all a storefront needs and no other page: Shopify's consent,
 * and the hook that shares the visitor's id with checkout (`storefront.ts`).
 *
 * The hook is wired once Shopify is there. An async script can run before Shopify's own head
 * scripts, so it is looked for at every consent the mode reports, before the core applies it, and
 * again when the page has loaded.
 */
import { followShopify } from "../consent/shopify";
import type { ConsentStatus } from "../consent/types";
import type { ShopifyMode } from "../core";
import { shopifyStorefront } from "./storefront";

export const shopifyMode: ShopifyMode = (host, core) => {
  const wire = (next?: ConsentStatus) => {
    if (core.hook() || !host.Shopify) return;
    const hook = shopifyStorefront(host, core.warn);
    core.hook(hook);
    // Consent may be given already (a banner's stored "yes"): tell the hook about the id it has not
    // heard of. Not when the change in hand is a "no": the clean-up that follows is all it needs.
    const id = core.mira.anonymousId;
    if (id && (!next || next.analytics === "granted")) hook(id);
  };
  const stopLooking = () => {
    host.document.removeEventListener("DOMContentLoaded", look);
    host.removeEventListener("load", look);
  };
  function look() {
    wire();
    if (core.hook()) stopLooking();
  }
  host.document.addEventListener("DOMContentLoaded", look);
  host.addEventListener("load", look);
  look();
  const stop = followShopify(
    host,
    (next) => {
      wire(next);
      core.emit(next);
    },
    core.adapters,
    core.follow,
  );
  return () => {
    stopLooking();
    stop();
  };
};
