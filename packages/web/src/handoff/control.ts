/**
 * Handing the visitor's id to booking and form tools, the part in the base script: only a
 * detector. With an anonymous id, a page that embeds Calendly, Cal.com, Typeform or Tally (or links
 * to one, when the site turns links on) loads the handoff file, which does everything else
 * (`handoff.ts`) and watches the page from then on. A false positive costs one cached file; a page
 * without these tools never fetches it.
 */
import type { Host } from "../consent/types";

/** Gets the anonymous id, or `undefined` when there is none (any more). */
export type HandoffUpdate = (anonymousId: string | undefined) => void;
/** `links`: plain links to the tools get the id too, not only their embeds (`handoffLinks`). */
export type CreateHandoff = (host: Host, signal: AbortSignal, links: boolean) => HandoffUpdate;
export type HandoffFactory = (host: Host, signal: AbortSignal, links: boolean) => HandoffUpdate;

const TOOLS = ["calendly.com", "cal.com", "typeform.com", "tally.so"];

/** The control for a page, with the loader of its handoff file. */
export const handoffControl =
  (load: () => Promise<CreateHandoff>): HandoffFactory =>
  (host, signal, links) => {
    // A frame or an embed script that names one of the tools, and with `links` a link to one. The
    // placeholders their scripts read (`data-tf-*`, `data-cal-link`, `data-tally-src`) only work
    // beside the tool's embed script, which this finds by its `src`.
    const selector = TOOLS.map(
      (tool) => `[src*="${tool}"]` + (links ? `,[href*="${tool}"]` : ""),
    ).join();
    let id: string | undefined;
    let ready: Promise<HandoffUpdate> | undefined;
    const look = () => {
      if (id && !ready && host.document.querySelector(selector)) {
        ready = load().then(
          (create) => create(host, signal, links),
          () => () => {},
        );
      }
      void ready?.then((update) => update(id));
    };
    // A tool's script or link may come after the id: look again when the page has loaded.
    host.addEventListener("load", look, { signal });
    return (next) => {
      id = next;
      look();
    };
  };
