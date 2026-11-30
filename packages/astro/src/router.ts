import type { MiraOptions } from "@mirafive/web";

/** The parts of the page the router needs. */
export interface PageHost {
  document: {
    querySelector(selector: string): unknown;
    addEventListener(type: string, listener: () => void): void;
  };
  location: { href: string };
}

/** Whether `<ClientRouter />` (`<ViewTransitions />` before Astro 5) runs on this page. */
export const usesClientRouter = (host: PageHost) =>
  host.document.querySelector('meta[name="astro-view-transitions-enabled"]') !== null;

const page = (href: string) => href.split("#")[0];

/**
 * Calls `onPage` after each `<ClientRouter />` navigation to another page, once the new page is
 * shown. `astro:page-load` also fires for the first load, which the SDK counts itself.
 */
export function followClientRouter(host: PageHost, onPage: () => void): void {
  let last = page(host.location.href);
  host.document.addEventListener("astro:page-load", () => {
    const now = page(host.location.href);
    if (now === last) return;
    last = now;
    onPage();
  });
}

/**
 * The options for a page with `<ClientRouter />`: when SPA pageviews are on, they come from
 * `astro:page-load` instead of the SDK's history watcher, so a navigation counts once.
 */
export function withClientRouter(options: MiraOptions): { options: MiraOptions; follow: boolean } {
  const { autocapture = true } = options;
  if (autocapture === false || (autocapture !== true && autocapture.spa === false)) {
    return { options, follow: false };
  }
  const flags = autocapture === true ? {} : autocapture;
  return { options: { ...options, autocapture: { ...flags, spa: false } }, follow: true };
}
