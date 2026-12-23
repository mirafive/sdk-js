import type { WireEvent } from "@mirafive/protocol";
import { retryAfterMs, uuidv7 } from "@mirafive/protocol";

import { field } from "./field";

/** An event as the SDK queues it: id and timestamp are always set before it enters the queue. */
export type QueuedEvent = WireEvent & { event_id: string; timestamp: string };

/** A formed batch. Once it has a number its events never change, so a retry is the same batch. */
interface Batch {
  seq: number;
  events: QueuedEvent[];
}

export interface TransportOptions {
  /** Ingest origin, for example `https://events.mirafive.io`. */
  ingest: string;
  key: string;
  fetch: typeof fetch;
  /** `navigator.sendBeacon`, bound; missing in old browsers and non-browser runtimes. */
  beacon?: (url: string, body: string) => boolean;
  /** Called after every queue change with all events not yet confirmed; the core decides whether it may store them. */
  persist?: (events: QueuedEvent[]) => void;
  /** The body of a `202`: the server's answer, with its `replay` field when it records the session. */
  onAnswer?: (body: unknown) => void;
  onError?: (message: string) => void;
}

export const LIMITS = {
  /** Events per request. The ingest takes up to 100. */
  batchSize: 50,
  batchDelayMs: 2_000,
  maxQueue: 1_000,
  maxAgeMs: 24 * 60 * 60 * 1000,
  maxBackoffMs: 5 * 60 * 1000,
  requestTimeoutMs: 10_000,
  /** Browsers cap all in-flight keepalive and beacon bodies together at 64 KiB, in UTF-8 bytes. */
  keepaliveBytes: 64_000,
  /**
   * A batch's events, so that with its envelope it stays below that, and far below the 512 KiB the
   * ingest takes. An event that is larger on its own goes alone.
   */
  batchBytes: 60_000,
} as const;

/** An event a previous page stored: read back as data, so checked before it is queued again. */
const isQueued = (event: unknown): event is QueuedEvent =>
  typeof field(event, "event_id") === "string" && typeof field(event, "timestamp") === "string";

/** A body's size as browsers count it for keepalive and beacons: UTF-8 bytes, not characters. */
const bytes = (text: string) => new TextEncoder().encode(text).length;

type Outcome = "sent" | "drop" | "retry";

/**
 * In-memory queue with batching and retry (docs/architecture.md, SDK design).
 *
 * - A batch leaves when 50 events are waiting or 2 s after the first one, and holds at most 60 kB.
 * - Every batch carries this instance's `stream` id and a `seq` that counts batches from 1
 *   (docs/integrity.md, Reconciliation). The ingest counts missing numbers as lost batches.
 * - Network errors, 5xx, 408 and 429 are retried with exponential backoff and full jitter. The
 *   failed batch is kept as it is and sent again with the same events and the same `seq`, so the
 *   ingest deduplicates it by `event_id` and sees no gap.
 * - Other 4xx answers (bad request, unknown key, 402 paused plan, 413) are final: retrying would
 *   only fail again, so the batch is dropped. Its number stays used: the gap is the lost batch.
 * - A beacon gets no answer, and an offline browser takes it all the same. What one took is kept
 *   (`taken`) until the events went once more, on this page or, with consent, on the next one: the
 *   ingest knows their ids.
 * - Queue size and event age are capped, so a site that is offline for a day cannot fill memory.
 */
export interface Transport {
  enqueue(event: QueuedEvent): void;
  /** Adds events restored from storage, skipping any that are already queued. */
  restore(events: readonly unknown[]): void;
  /** Sends everything now (respecting a pending backoff). Resolves when the queue is empty or a send failed. */
  flush(): Promise<void>;
  /**
   * Last chance on page hide: hand the queue to `sendBeacon`, which survives the page. The beacon
   * goes to `/v1/p` as `text/plain`, a "simple" request without a CORS preflight.
   */
  beacon(): void;
  /** The page is shown again: what beacons took goes once more, with the next batch. */
  shown(): void;
  /** Holds every event while the page is prerendered: nothing leaves before the person sees it. */
  pause(): void;
  resume(): void;
  /** Events not yet confirmed. */
  readonly size: number;
}

export function createTransport(options: TransportOptions): Transport {
  let queue: QueuedEvent[] = [];
  /** What beacons took on a page hide, delivered or not: nobody says. */
  let taken: QueuedEvent[] = [];
  /** The batch in flight, or the failed one waiting for its retry. */
  let held: Batch | undefined;
  let inFlight = false;
  /** Random per SDK instance (one page load), memory only: never stored, never on an event. */
  const stream = uuidv7();
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let retryAt = 0;
  let running: Promise<void> | undefined;
  let paused = false;

  /** Every event not yet confirmed, in order. */
  const pending = (): QueuedEvent[] => [...taken, ...(held?.events ?? []), ...queue];
  const changed = () => options.persist?.(pending());

  const body = (batch: Batch) =>
    JSON.stringify({
      key: options.key,
      sent_at: new Date().toISOString(),
      stream,
      seq: batch.seq,
      events: batch.events,
    });

  /**
   * Takes the next batch from the queue and numbers it; events that are too old are given up. For a
   * beacon, one that is too large for it stays in the queue and does not hold back the others.
   */
  function next(forBeacon?: boolean): Batch | undefined {
    const oldest = Date.now() - LIMITS.maxAgeMs;
    const events: QueuedEvent[] = [];
    let room: number = LIMITS.batchBytes;
    queue = queue.filter((event) => {
      if (Date.parse(event.timestamp) < oldest) return false;
      if (!room) return true;
      const size = bytes(JSON.stringify(event)) + 1;
      if (forBeacon && size > LIMITS.batchBytes) return true;
      if (events.length === LIMITS.batchSize || (events.length && size > room)) {
        // Full: this one and all behind it wait, so their order is kept.
        room = 0;
        return true;
      }
      room -= size;
      events.push(event);
      return false;
    });
    return events.length ? { seq: (seq += 1), events } : undefined;
  }

  function schedule(delay: number) {
    if (paused) return;
    const at = Math.max(Date.now() + delay, retryAt);
    if (timer !== undefined) {
      // Never postpone an earlier send; only bring a later one forward (when the batch filled up).
      if (delay > 0) return;
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = undefined;
      void flush();
    }, at - Date.now());
  }

  /** Exponential backoff with full jitter, at least what the server asked for in `retry-after`. */
  function backoff(minimumMs: number): Outcome {
    failures += 1;
    const ceiling = Math.min(LIMITS.maxBackoffMs, 1000 * 2 ** failures);
    retryAt = Date.now() + Math.max(minimumMs, Math.random() * ceiling);
    return "retry";
  }

  async function send(batch: Batch): Promise<Outcome> {
    const text = body(batch);
    try {
      const response = await options.fetch(`${options.ingest}/v1/batch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: text,
        // `keepalive` lets the request finish when the page navigates away mid-send.
        keepalive: bytes(text) <= LIMITS.keepaliveBytes,
        credentials: "omit",
        signal: AbortSignal.timeout?.(LIMITS.requestTimeoutMs),
      });
      if (response.ok) {
        failures = 0;
        retryAt = 0;
        if (response.status === 202 && options.onAnswer) {
          // The answer only steers recording: a body that cannot be read, or a hook that throws,
          // never turns a delivered batch into a retry.
          const answer: unknown = await response.json().catch(() => undefined);
          try {
            options.onAnswer(answer);
          } catch {
            // Swallowed: recording is never in the way of events.
          }
        }
        return "sent";
      }
      if (response.status === 429 || response.status === 408 || response.status >= 500) {
        // Seconds or an HTTP date, and never longer than the longest backoff.
        return backoff(
          Math.min(retryAfterMs(response.headers.get("retry-after")), LIMITS.maxBackoffMs),
        );
      }
      options.onError?.(`batch dropped (${response.status})`);
      return "drop";
    } catch {
      return backoff(0);
    }
  }

  /** Hands one batch to `sendBeacon`; false when the browser refused it. */
  function sendBeacon(batch: Batch): boolean {
    try {
      return options.beacon?.(`${options.ingest}/v1/p`, body(batch)) === true;
    } catch {
      return false;
    }
  }

  async function drain() {
    while (held || queue.length) {
      if (paused) return;
      if (Date.now() < retryAt) {
        schedule(0);
        return;
      }
      held ??= next();
      if (!held) return changed(); // all were too old
      const batch = held;
      inFlight = true;
      // One request at a time, on purpose: order is kept and a failing ingest is not hammered.
      // oxlint-disable-next-line no-await-in-loop
      const outcome = await send(batch);
      inFlight = false;
      if (outcome === "retry") {
        changed();
        schedule(0);
        return;
      }
      // Sent, or dropped for good.
      held = undefined;
      changed();
    }
  }

  function flush(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    running ??= drain().finally(() => {
      running = undefined;
    });
    return running;
  }

  return {
    enqueue(event) {
      queue.push(event);
      // The oldest goes first, and what a beacon took before what never left.
      if (pending().length > LIMITS.maxQueue) (taken.length ? taken : queue).shift();
      changed();
      schedule(queue.length >= LIMITS.batchSize ? 0 : LIMITS.batchDelayMs);
    },
    restore(events) {
      const known = new Set(pending().map((event) => event.event_id));
      const fresh = events.filter(
        (event): event is QueuedEvent => isQueued(event) && !known.has(event.event_id),
      );
      if (!fresh.length) return;
      queue = [...fresh, ...queue].slice(-LIMITS.maxQueue);
      changed();
      schedule(LIMITS.batchDelayMs);
    },
    flush,
    beacon() {
      if (paused || !options.beacon) return;
      // A failed batch waiting for its retry goes first, with its own number, unless it is too large.
      // A batch in flight is left to its keepalive fetch.
      const ready = held && !inFlight && bytes(body(held)) <= LIMITS.keepaliveBytes;
      for (let batch = ready ? held : next(true); batch; batch = next(true)) {
        if (!sendBeacon(batch)) {
          // The browser refused (quota full): the rest waits, and the number stays free, so a refusal
          // leaves no gap.
          if (batch !== held) {
            seq -= 1;
            queue.unshift(...batch.events);
          }
          break;
        }
        if (batch === held) held = undefined;
        taken.push(...batch.events);
      }
      changed();
    },
    shown() {
      queue.unshift(...taken.splice(0));
      if (queue.length) schedule(LIMITS.batchDelayMs);
    },
    pause() {
      paused = true;
      clearTimeout(timer);
      timer = undefined;
    },
    resume() {
      paused = false;
      if (pending().length) schedule(0);
    },
    get size() {
      return pending().length;
    },
  };
}
