/**
 * The queue behind a client and its scopes, and how it leaves: in numbered batches, one at a time,
 * with retries. While the process lives, an event the ingest may still take is never dropped, up to
 * a bounded memory; what is finally lost is reported.
 */
import { backoffMs, LIMITS, retryable, retryAfterMs } from "@mirafive/protocol";

import { MiraError } from "./error";

/** Events kept in memory while the ingest is unreachable. Beyond it the oldest go, money last. */
const MAX_PENDING = 10_000;
/** After a batch could not be delivered, how long the network is left alone (see `flushDeadlineMs`). */
const PAUSE_MS = 30_000;
/** What the events of one request may weigh: the ingest's limit, with room for the envelope. */
export const MAX_EVENTS_BYTES = LIMITS.bodyBytes - 1_024;
/** The longest a timer can wait in every runtime (a signed 32-bit number of milliseconds). */
export const MAX_DELAY_MS = 2_147_483_647;
/** A flush that sends gives a sign of life this often. */
const BEAT_MS = 100;
/** One that gave none while another waited this long is gone. */
const SILENT_MS = 500;

/** An event as it waits: encoded once, when it was accepted. */
export interface Encoded {
  id: string;
  json: string;
  /** Its size in UTF-8 bytes. */
  bytes: number;
  /** It carries money, so it is the last to go when the memory is full. */
  money: boolean;
}
/** `at`: its place among all events of the client. */
type Waiting = Encoded & { at: number };

/** Once it has a number its events never change, so a retry is the same batch. */
interface Batch {
  seq: number;
  events: Waiting[];
}

/** The flush that sends. One at a time: order is kept and a struggling ingest is not hammered. */
interface Sender {
  /** The batch on its way. */
  batch?: Batch;
  /**
   * Its signs of life, counted. Where work stops with the request that started it (Cloudflare
   * Workers), a flush can end without a word: its promise never settles and its timers never fire.
   * Nobody may wait for that one, and its batch is anyone's to send again.
   */
  beats: number;
  done: Promise<void>;
}

export interface DeliveryOptions {
  /** Sends a batch's body to the ingest. */
  post: (body: string, timeoutMs: number) => Promise<Response>;
  report: (error: MiraError) => void;
  flushAt: number;
  flushIntervalMs: number;
  maxRetries: number;
  timeoutMs: number;
  flushDeadlineMs: number;
  maxRetryAfterMs: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Do not keep a Node or Bun process alive just for a timer; `shutdown()` does the last flush. */
function unref(timer: unknown) {
  if (isRecord(timer) && typeof timer.unref === "function") timer.unref();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for the promise, but no longer than `ms`. */
const within = (promise: Promise<void>, ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    void promise.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The `BatchResult` fields a client reads, from an answer body of any shape. */
function rejectedOf(body: unknown): { index: number; reason: string }[] {
  const list = isRecord(body) ? body.rejected : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown) =>
    isRecord(item) && typeof item.index === "number"
      ? [{ index: item.index, reason: String(item.reason) }]
      : [],
  );
}

export class Delivery {
  private readonly options: DeliveryOptions;
  private queue: Waiting[] = [];
  /** Batches that could not be delivered yet, oldest first. They go before the queue. */
  private kept: Batch[] = [];
  private sender: Sender | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Events accepted so far. */
  private count = 0;
  /**
   * A random stream per client, memory only, and its batch count from 1 (lost-batch detection). Made
   * with the first batch: Workers forbid randomness where a module-level client is made.
   */
  private stream: string | undefined;
  private seq = 0;
  /** Until when the network is left alone after a failed batch (epoch ms). */
  private pausedUntil = 0;
  /** How often a batch could not be delivered. */
  private failures = 0;
  /** Events dropped for the memory in this turn of the event loop, for one report. */
  private crowdedOut: string[] = [];
  private shut = false;

  constructor(options: DeliveryOptions) {
    this.options = options;
  }

  get closed(): boolean {
    return this.shut;
  }

  /** Events accepted and neither delivered nor given up yet. */
  get pending(): number {
    const kept = this.kept.reduce((sum, batch) => sum + batch.events.length, 0);
    return this.queue.length + kept + (this.sender?.batch?.events.length ?? 0);
  }

  push(event: Encoded): void {
    this.count += 1;
    this.queue.push({ ...event, at: this.count });
    if (this.pending > MAX_PENDING) this.dropOldest();
    const full = this.queue.length >= this.options.flushAt;
    // A flush that is sending takes it along.
    if (full && !this.sender && Date.now() >= this.pausedUntil) void this.flush();
    else this.schedule(this.options.flushIntervalMs);
  }

  /**
   * Sends what waits now. Resolves once each of these events is delivered, refused or kept for a
   * later try. `last`: also while the network is left alone, and until a batch fails.
   */
  async flush(last = false): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const upTo = this.count;
    const { failures } = this;
    while (this.waits(upTo) && this.failures === failures) {
      if (this.sender && !(await this.gone(this.sender))) continue;
      if (!last && Date.now() < this.pausedUntil) break;
      await this.drain(last);
      if (!last) break;
    }
    if (this.pending) this.schedule(0);
  }

  /** The last flush; then nothing is taken any more, and what is left is reported. */
  async shutdown(): Promise<void> {
    this.shut = true;
    await this.flush(true);
    const left = [...this.kept.splice(0).flatMap((batch) => batch.events), ...this.queue.splice(0)];
    if (!left.length) return;
    this.options.report(
      new MiraError("dropped", `${plural(left.length, "event")} not sent before shutdown`, {
        eventIds: left.map((event) => event.id),
      }),
    );
  }

  /**
   * Waits a moment for the flush that sends. True when it gave no sign of life meanwhile: its timers
   * would have run like ours, so the request it belonged to has ended.
   */
  private async gone(sender: Sender): Promise<boolean> {
    const { beats } = sender;
    await within(sender.done, SILENT_MS);
    return this.sender === sender && sender.beats === beats;
  }

  /** Whether an event accepted up to `at` still waits or is on its way: each list is in order. */
  private waits(at: number): boolean {
    return [this.sender?.batch?.events[0], this.kept[0]?.events[0], this.queue[0]].some(
      (event) => event !== undefined && event.at <= at,
    );
  }

  /** The memory is full: the oldest waiting event goes, one with money only when there is no other. */
  private dropOldest() {
    const index = Math.max(
      0,
      this.queue.findIndex((event) => !event.money),
    );
    for (const event of this.queue.splice(index, 1)) this.crowdedOut.push(event.id);
    if (this.crowdedOut.length !== 1) return;
    // A loop over many events is one report, not one per event.
    queueMicrotask(() => {
      const eventIds = this.crowdedOut.splice(0);
      this.options.report(
        new MiraError(
          "queue_full",
          `queue full (${MAX_PENDING} events), the oldest ${plural(eventIds.length, "event")} dropped; in a loop over many events, await flush() now and then`,
          { eventIds },
        ),
      );
    });
  }

  private schedule(delayMs: number) {
    if (this.timer !== undefined || this.shut) return;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        void this.flush();
      },
      Math.min(Math.max(delayMs, this.pausedUntil - Date.now()), MAX_DELAY_MS),
    );
    unref(this.timer);
  }

  /** The next batch from the queue, numbered: within `flushAt` and the size of a request. */
  private next(): Batch | undefined {
    let bytes = 0;
    let count = 0;
    for (const event of this.queue) {
      bytes += event.bytes + 1;
      if (count === this.options.flushAt || (count && bytes > MAX_EVENTS_BYTES)) break;
      count += 1;
    }
    if (!count) return undefined;
    // Numbered when formed, so a batch dropped for good leaves a gap the server can count.
    this.seq += 1;
    return { seq: this.seq, events: this.queue.splice(0, count) };
  }

  /** Becomes the sender and sends batch after batch, until nothing waits, one fails or time is up. */
  private async drain(last: boolean): Promise<void> {
    // The batch of a sender that never came back goes first; the ingest knows its ids if it arrived.
    if (this.sender?.batch) this.kept.unshift(this.sender.batch);
    let finish!: () => void;
    const me: Sender = {
      beats: 0,
      done: new Promise<void>((resolve) => {
        finish = resolve;
      }),
    };
    this.sender = me;
    const pulse = setInterval(() => {
      me.beats += 1;
    }, BEAT_MS);
    unref(pulse);
    let deadline = Date.now() + this.options.flushDeadlineMs;
    try {
      while (Date.now() < deadline) {
        me.batch = this.kept.shift() ?? this.next();
        if (!me.batch) return;
        const wait = await this.send(me.batch, deadline);
        // Taken for gone (a frozen process, say): another flush has the batch now.
        if (this.sender !== me) return;
        if (wait !== undefined) {
          this.kept.unshift(me.batch);
          this.failures += 1;
          this.pausedUntil = Date.now() + Math.max(PAUSE_MS, wait);
          return;
        }
        // At the end everything goes as long as the ingest takes it; the deadline is for failures.
        if (last) deadline = Date.now() + this.options.flushDeadlineMs;
      }
    } finally {
      clearInterval(pulse);
      if (this.sender === me) this.sender = undefined;
      finish();
    }
  }

  /**
   * One batch with retries: the same events, ids and `seq` every time; the ingest deduplicates.
   * Resolves with nothing once the ingest has taken or refused it, else with how long the ingest
   * asked to be left alone (ms): the batch must be sent again later.
   */
  private async send(batch: Batch, deadline: number): Promise<number | undefined> {
    const { maxRetries, maxRetryAfterMs, post, report, timeoutMs } = this.options;
    const eventIds = batch.events.map((event) => event.id);
    this.stream ??= crypto.randomUUID();
    const rest = `"stream":"${this.stream}","seq":${batch.seq},"events":[${batch.events.map((event) => event.json).join()}]}`;
    for (let attempt = 0; ; attempt += 1) {
      let status: number | undefined;
      let wait = 0;
      let cause: unknown;
      try {
        const response = await post(
          `{"sent_at":"${new Date().toISOString()}",${rest}`,
          Math.max(1, Math.min(timeoutMs, deadline - Date.now())),
        );
        status = response.status;
        if (response.ok) {
          const rejected = rejectedOf(await response.json().catch(() => undefined));
          if (rejected.length) {
            report(
              new MiraError(
                "rejected",
                `${rejected.length} event(s) rejected: ${rejected[0]?.reason}`,
                { status, eventIds: rejected.map((item) => eventIds[item.index] ?? "") },
              ),
            );
          }
          return undefined;
        }
        wait = retryAfterMs(response.headers.get("retry-after"));
        if (!retryable(status)) {
          const hint =
            status === 401 || status === 403
              ? " (check the secret key)"
              : status === 402
                ? " (the project's plan is paused)"
                : "";
          report(
            new MiraError("dropped", `batch refused: HTTP ${status}${hint}`, { status, eventIds }),
          );
          return undefined;
        }
      } catch (error) {
        cause = error;
      }
      const delay = backoffMs(attempt, wait);
      let why: string | undefined;
      if (wait > maxRetryAfterMs) why = `: the ingest asked to wait ${Math.ceil(wait / 1000)} s`;
      else if (attempt >= maxRetries) why = "";
      else if (delay >= deadline - Date.now()) why = ": the flush deadline passed";
      if (why !== undefined) {
        report(
          new MiraError(
            "unavailable",
            `not delivered after ${plural(attempt + 1, "attempt")}${why}; ${plural(eventIds.length, "event")} kept for a later try`,
            { status, eventIds, cause },
          ),
        );
        return wait;
      }
      await sleep(delay);
    }
  }
}
