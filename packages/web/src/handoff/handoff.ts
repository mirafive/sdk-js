/**
 * Hands the visitor's anonymous id to the booking and form tools on the page, so the webhook a
 * tool sends carries it back. Frames and the placeholders the tools' scripts read get the id in the
 * tool's own place (`rewrite.ts`), when the page has them, when they are added later and when the
 * id changes; plain links only with `links`, since a link can be copied and passed on with the id
 * in it. Without an id (no analytics consent, `reset`) the links and placeholders lose it again. A
 * frame the visitor has used is never touched. It never throws into the page.
 */
import type { Host } from "../consent/types";
import type { HandoffUpdate } from "./control";
import { calConfig, hiddenFields, rewrite } from "./rewrite";

const TYPEFORM = ["widget", "popup", "slider", "popover", "sidetab", "live"].map(
  (kind) => `data-tf-${kind}`,
);
const URL_ATTRIBUTES = ["src", "data-url", "data-tally-src"];
const EMBEDS = ["data-url", "data-tally-src", "data-cal-link", ...TYPEFORM];
const WATCHED = [
  ...URL_ATTRIBUTES,
  ...TYPEFORM,
  "data-tf-hidden",
  "data-cal-link",
  "data-cal-config",
];
const EMBED_SELECTOR = ["iframe[src]", ...EMBEDS.map((name) => `[${name}]`)].join();

const isElement = (node: Node): node is Element => node.nodeType === 1;

export function createHandoff(host: Host, signal: AbortSignal, links: boolean): HandoffUpdate {
  if (signal.aborted) return () => {};
  const document = host.document;
  const attributes = links ? ["href", ...URL_ATTRIBUTES] : URL_ATTRIBUTES;
  const selector = links ? `a[href],${EMBED_SELECTOR}` : EMBED_SELECTOR;
  /** Every id this page handed out, so Calendly's parameter is told from the customer's own. */
  const ours = new Set<string>();
  /** Frames the visitor focused: their page is in use, a reload would lose it. */
  const used = new WeakSet<Element>();
  let id: string | undefined;
  let watching = false;

  function frame(element: Element, src: string, loaded: boolean) {
    if (document.activeElement === element) used.add(element);
    if (used.has(element)) return;
    if (!loaded) return element.setAttribute("src", src);
    // A changed `src` alone would not reload every tool (a Typeform only changes its fragment).
    const clone = element.cloneNode(false);
    if (!isElement(clone)) return;
    clone.setAttribute("src", src);
    element.replaceWith(clone);
  }

  /** `loaded`: the element was there before this; a frame then reloads as a clone. */
  function apply(element: Element, loaded: boolean) {
    const tag = element.tagName;
    for (const name of attributes) {
      if ((name === "href" && tag !== "A") || (name === "src" && tag !== "IFRAME")) continue;
      const value = element.getAttribute(name);
      const next = value === null ? undefined : rewrite(value, document.baseURI, id, ours);
      if (next === undefined) continue;
      if (name !== "src") element.setAttribute(name, next);
      // Frames keep what they have when the id goes away.
      else if (id !== undefined) frame(element, next, loaded);
    }
    if (TYPEFORM.some((name) => element.hasAttribute(name))) {
      const hidden = hiddenFields(element.getAttribute("data-tf-hidden"), id);
      if (hidden === undefined) return;
      if (hidden) element.setAttribute("data-tf-hidden", hidden);
      else element.removeAttribute("data-tf-hidden");
    }
    if (element.hasAttribute("data-cal-link")) {
      const config = calConfig(element.getAttribute("data-cal-config"), id);
      if (config !== undefined) element.setAttribute("data-cal-config", config);
    }
  }

  function scan(root: Document | Element, loaded: boolean) {
    if (isElement(root) && root.matches(selector)) apply(root, loaded);
    for (const element of root.querySelectorAll(selector)) apply(element, loaded);
  }

  function changed(records: MutationRecord[]) {
    try {
      for (const record of records) {
        if (record.type === "attributes") {
          if (isElement(record.target)) apply(record.target, false);
          continue;
        }
        for (const node of record.addedNodes) if (isElement(node)) scan(node, false);
      }
    } catch {
      // Never into the page.
    }
  }

  function watch() {
    watching = true;
    const observer = new host.MutationObserver(changed);
    observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: links ? ["href", ...WATCHED] : WATCHED,
    });
    // Focus moving into a frame blurs the window; the frame is then `document.activeElement`.
    host.addEventListener(
      "blur",
      () => {
        const active = document.activeElement;
        if (active?.tagName === "IFRAME") used.add(active);
      },
      { signal },
    );
    signal.addEventListener("abort", () => {
      observer.disconnect();
      id = undefined;
    });
  }

  return (next) => {
    try {
      const before = id;
      id = next;
      if (next) ours.add(next);
      if (!watching) watch();
      if (next !== before) scan(document, true);
    } catch {
      // Never into the page.
    }
  };
}
