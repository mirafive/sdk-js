/**
 * Handing the visitor's id to booking and form tools, the part in the base script: only a
 * detector. With an anonymous id, a page that names Calendly, Cal.com, Typeform or Tally loads the
 * handoff file, which does everything else (`handoff.ts`) and watches the page from then on. A
 * false positive costs one cached file; a page without these tools never fetches it.
 */
import type { Host } from "../consent/types";

/** Gets the anonymous id, or `undefined` when there is none (any more). */
export type HandoffUpdate = (anonymousId: string | undefined) => void;
export type CreateHandoff = (host: Host, signal: AbortSignal) => HandoffUpdate;
export type HandoffFactory = (host: Host, signal: AbortSignal) => HandoffUpdate;

/**
 * Any link, frame or script that names one of the four tools. The placeholders their scripts read
 * (`data-tf-*`, `data-cal-link`, `data-tally-src`) are not listed: each only works beside its
 * tool's embed script, which this matches by its `src`.
 */
export const HANDOFF_SELECTOR = ["calendly.com", "cal.com", "typeform.com", "tally.so"]
  .flatMap((tool) => [`[href*="${tool}"]`, `[src*="${tool}"]`])
  .join();

/** The control for a page, with the loader of its handoff file. */
export const handoffControl =
  (load: () => Promise<CreateHandoff>): HandoffFactory =>
  (host, signal) => {
    let id: string | undefined;
    let ready: Promise<HandoffUpdate> | undefined;
    const look = () => {
      if (id && !ready && host.document.querySelector(HANDOFF_SELECTOR)) {
        ready = load().then(
          (create) => create(host, signal),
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
