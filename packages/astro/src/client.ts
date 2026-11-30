/**
 * `@mirafive/astro/client`: the page's MIRA FIVE client, for your own scripts. The integration
 * starts it; calls made before that are kept and replayed.
 *
 * ```astro
 * <script>
 *   import { mira } from "@mirafive/astro/client";
 *   document.querySelector("#signup")?.addEventListener("click", () => mira.track("signup_clicked"));
 * </script>
 * ```
 */
import { createMira, createNoopMira, type Mira, type MiraOptions } from "@mirafive/web";

import { followClientRouter, usesClientRouter, withClientRouter } from "./router";

/** The page's client. Imported during server rendering, a stand-in that keeps nothing. */
export const mira: Mira = typeof window === "undefined" ? createNoopMira() : createMira();

/**
 * Starts the page's client: what the integration's script calls on every page. With
 * `<ClientRouter />`, each navigation's pageview comes from `astro:page-load`.
 */
export function start(options: MiraOptions): void {
  if (typeof window === "undefined") return;
  const router = usesClientRouter(window) ? withClientRouter(options) : undefined;
  mira.init(router?.options ?? options);
  // A secret key is refused by init; nothing would send the pageviews.
  if (router?.follow && !options.key.startsWith("mira_sk_")) {
    followClientRouter(window, () => mira.page());
  }
}

export { eventIdFor } from "@mirafive/web";
export type { EventMap, IdentifyOptions, Mira, MiraOptions, SurveyInput } from "@mirafive/web";
