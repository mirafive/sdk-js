/**
 * Shopify mode as a script, built to `dist/mira-shopify.js` and served beside `mira.js` as
 * `/sdk/mira-shopify@<version>.js`: Shopify's consent, and the cookie and cart hook. The script tag
 * of the same release loads it for `data-consent="shopify"` (or `mira('consent', 'shopify')`); it
 * registers under that release's name and does nothing else.
 */
import { siblingSlot } from "../sibling";
import { VERSION } from "../version";
import { shopifyMode } from "./mode";

(globalThis as Record<symbol, unknown>)[siblingSlot("shopify", VERSION)] = shopifyMode;
