import type { Host } from "./consent/types";

/**
 * The part of a URL that makes it a different page. The hash is ignored, except for hash routers
 * (`#/route`, `#!/route`), where the hash is the route.
 */
export function pageKey(href: string): string {
  const hashAt = href.indexOf("#");
  if (hashAt === -1) return href;
  const hash = href.slice(hashAt);
  return hash.startsWith("#/") || hash.startsWith("#!") ? href : href.slice(0, hashAt);
}

/** The same page apart from its query, in the path and in a hash route alike. Takes page keys. */
export const samePath = (a: string, b: string) =>
  a.replace(/\?[^#]*/g, "") === b.replace(/\?[^#]*/g, "");

/** Wait after a navigation before reading the page: routers update the title after they render,
 *  and a redirect (push, then replace) collapses into one pageview. */
const SETTLE_MS = 100;

/**
 * Calls `onNavigate` after each client-side navigation of a single-page app, and says whether the
 * app only replaced its current history entry.
 *
 * Prefers the Navigation API (`navigatesuccess` fires once a navigation and its route handler have
 * finished; `currententrychange` also covers `pushState`). Without it, `history.pushState` and
 * `replaceState` are wrapped and `popstate` is watched. Deduplication of same-URL calls is the
 * caller's job, because several of these signals fire for one navigation. `signal` ends it all.
 */
export function watchNavigation(
  host: Host,
  onNavigate: (replaced: boolean) => void,
  signal?: AbortSignal,
): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** A new history entry, or a step to another one, since the last call. */
  let moved = false;
  const settle = (moves: boolean) => {
    moved ||= moves;
    clearTimeout(timer);
    timer = setTimeout(() => {
      onNavigate(!moved);
      moved = false;
    }, SETTLE_MS);
  };
  signal?.addEventListener("abort", () => clearTimeout(timer));

  const navigation = host.navigation as EventTarget | undefined;
  if (navigation?.addEventListener) {
    // Only `currententrychange` says what kind it was; the other one follows it.
    const heard = (event: Event) =>
      settle(/push|trav/.test(String(Reflect.get(event, "navigationType"))));
    for (const name of ["navigatesuccess", "currententrychange"]) {
      navigation.addEventListener(name, heard, { signal });
    }
    return;
  }

  const history = host.history;
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name];
    const wrapped = function (this: History, ...args: Parameters<History["pushState"]>) {
      const result = original.apply(this, args);
      settle(name === "pushState");
      return result;
    };
    history[name] = wrapped;
    signal?.addEventListener("abort", () => {
      // Only unwrap if no other script wrapped it after us; otherwise we would cut their chain.
      if (history[name] === wrapped) history[name] = original;
    });
  }
  host.addEventListener("popstate", () => settle(true), { signal });
}
