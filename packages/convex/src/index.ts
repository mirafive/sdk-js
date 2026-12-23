/**
 * `@mirafive/convex`: MIRA FIVE events from Convex mutations and actions.
 *
 * Mutations are transactional and cannot use the network, so an event is scheduled with
 * `ctx.scheduler` in the same transaction and delivered by an internal action right after it
 * commits. A mutation that rolls back sends nothing, so an order that never happened is never
 * counted. While the ingest cannot be reached, the delivery schedules itself again, for about a
 * day. No dependency on `convex`; it runs in Convex's default runtime (no `"use node"`).
 *
 * ```ts
 * // convex/mira.ts
 * import { MiraConvex } from "@mirafive/convex";
 * import { v } from "convex/values";
 * import { internal } from "./_generated/api";
 * import { internalAction } from "./_generated/server";
 *
 * // The `: MiraConvex` annotation is required: it breaks the type cycle through `internal`.
 * export const mira: MiraConvex = new MiraConvex(internal.mira.deliver);
 *
 * export const deliver = internalAction({
 *   args: { events: v.array(v.any()) },
 *   handler: (ctx, { events }) => mira.deliver(events, ctx),
 * });
 *
 * // convex/orders.ts, in a mutation
 * await mira.revenue(ctx, { userId, amount: 4900, currency: "EUR", dedupeKey: `order:${id}:paid` });
 * ```
 */
import {
  eventIdFor,
  Mira,
  MiraError,
  uuidv7,
  type DeletePersonOptions,
  type EventMap,
  type GroupInput,
  type IdentifyInput,
  type MiraOptions,
  type PersonErasure,
  type RetractReason,
  type RevenueInput,
  type TouchpointInput,
  type TrackInput,
} from "@mirafive/node";

export { eventIdFor, MiraError } from "@mirafive/node";
export type {
  DeletePersonOptions,
  EventMap,
  GroupInput,
  IdentifyInput,
  MiraOptions,
  PersonErasure,
  RetractReason,
  RevenueInput,
  TouchpointInput,
  TrackInput,
} from "@mirafive/node";

/** A stable key (`order:123:paid`) that becomes the event id, so a retried mutation counts once. */
interface Dedupe {
  dedupeKey?: string;
}

/** One event as it travels through `ctx.scheduler`: the method, its input and a dedupe key. */
export type MiraEvent = (
  | ({ method: "track" } & TrackInput & Dedupe)
  | ({ method: "identify" } & IdentifyInput & Dedupe)
  | ({ method: "group" } & GroupInput & Dedupe)
  | ({ method: "revenue" } & RevenueInput & Dedupe)
  | ({ method: "touchpoint" } & TouchpointInput & Dedupe)
  | {
      method: "retract";
      /** The `event_id` of the event to withdraw. */
      target: string;
      reason?: RetractReason;
      eventId?: undefined;
      dedupeKey?: undefined;
    }
) & {
  /** How often `deliver` has scheduled it again. */
  attempt?: number;
};

/** The part of a Convex mutation or action context this package uses. */
export interface SchedulerCtx {
  scheduler: { runAfter: (delayMs: number, fn: never, args: never) => Promise<unknown> };
}

export interface DeliverResult {
  /** Events the ingest accepted. */
  sent: number;
  /** Events refused before sending, refused by the ingest, or finally not delivered. */
  failed: number;
  /** Events the ingest could not take now: scheduled again. */
  rescheduled: number;
  errors: string[];
}

/** How often an event is scheduled again before it is given up: about a day in all. */
const MAX_ATTEMPTS = 36;
/** Twice as long each time, from about 15 s to an hour, spread so that deliveries do not queue up. */
const retryDelayMs = (attempt: number) =>
  Math.round(Math.min(3_600_000, 15_000 * 2 ** attempt) * (0.5 + Math.random() / 2));

/**
 * Makes an event a Convex value: `Date`s become ISO strings, `bigint`s decimal strings (as
 * `cleanProperties` sends them) and `undefined` fields disappear, so `ctx.scheduler` accepts it.
 */
const toConvexValue = (event: MiraEvent): unknown =>
  JSON.parse(
    JSON.stringify(event, (_key, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value,
    ),
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The `method` of whatever arrived, for the message about an unknown one. */
const methodOf = (item: unknown): unknown =>
  typeof item === "object" && item !== null ? Reflect.get(item, "method") : item;

/** An event's input for the node client: without the fields only this package reads. */
function inputOf<T extends { method: string; dedupeKey?: string; attempt?: number }>(
  item: T,
): Omit<T, "method" | "dedupeKey" | "attempt"> {
  const { method: _method, dedupeKey: _dedupeKey, attempt: _attempt, ...input } = item;
  return input;
}

/**
 * The event with its id and time, which it keeps through every delivery: one that runs twice, or
 * again after its answer was lost, still counts once. A `dedupeKey` is its id already.
 */
function stamped(item: MiraEvent): MiraEvent {
  // Scheduled arguments are `v.any()`: anything may arrive.
  if (!item || typeof item !== "object" || item.method === "retract") return item;
  const timestamp = item.timestamp ?? new Date().toISOString();
  if (typeof item.eventId === "string" || item.dedupeKey) return { ...item, timestamp };
  try {
    return { ...item, timestamp, eventId: uuidv7() };
  } catch {
    // No randomness where this runs: the delivery makes the id.
    return { ...item, timestamp };
  }
}

export class MiraConvex<Events extends EventMap = EventMap> {
  /**
   * @param deliverFunction The internal action that calls `mira.deliver(events)`, for example
   *   `internal.mira.deliver`.
   * @param options Delivery options. The key defaults to the deployment's `MIRAFIVE_SECRET_KEY`
   *   (`npx convex env set MIRAFIVE_SECRET_KEY mira_sk_…`) and the host to `MIRAFIVE_HOST`.
   */
  private readonly deliverFunction: unknown;
  private readonly options: MiraOptions;

  constructor(deliverFunction: unknown, options: MiraOptions = {}) {
    this.deliverFunction = deliverFunction;
    this.options = options;
  }

  /** A custom event, sent after the current mutation commits. */
  track<Name extends keyof Events & string>(
    ctx: SchedulerCtx,
    input: TrackInput<Events, Name> & Dedupe,
  ): Promise<void> {
    const { properties, ...rest } = input;
    return this.schedule(ctx, [
      { method: "track", ...rest, ...(isRecord(properties) ? { properties } : {}) },
    ]);
  }

  identify(ctx: SchedulerCtx, input: IdentifyInput & Dedupe): Promise<void> {
    return this.schedule(ctx, [{ method: "identify", ...input }]);
  }

  group(ctx: SchedulerCtx, input: GroupInput & Dedupe): Promise<void> {
    return this.schedule(ctx, [{ method: "group", ...input }]);
  }

  /** Money for the revenue ledger. Give it a `dedupeKey` or `entryId`, so a retry counts once. */
  revenue(ctx: SchedulerCtx, input: RevenueInput & Dedupe): Promise<void> {
    return this.schedule(ctx, [{ method: "revenue", ...input }]);
  }

  touchpoint(ctx: SchedulerCtx, input: TouchpointInput & Dedupe): Promise<void> {
    return this.schedule(ctx, [{ method: "touchpoint", ...input }]);
  }

  /** Withdraws an event sent before (a lead your CRM marked as spam), after the mutation commits. */
  retract(ctx: SchedulerCtx, eventId: string, reason?: RetractReason): Promise<void> {
    return this.schedule(ctx, [{ method: "retract", target: eventId, reason }]);
  }

  /** Several events in one scheduled delivery. */
  async schedule(ctx: SchedulerCtx, events: MiraEvent[]): Promise<void> {
    if (!events.length) return;
    try {
      await this.runAfter(ctx, 0, events.map(stamped));
    } catch (error) {
      // Analytics must never fail the mutation that records the real fact.
      this.report(new MiraError("dropped", "could not schedule delivery", { cause: error }));
    }
  }

  private async runAfter(ctx: SchedulerCtx, delayMs: number, events: MiraEvent[]) {
    // `runAfter`'s parameters are `never` so that Convex's own generic scheduler fits the type.
    await Reflect.apply(ctx.scheduler.runAfter, ctx.scheduler, [
      delayMs,
      this.deliverFunction,
      { events: events.map(toConvexValue) },
    ]);
  }

  /** A throwing `onError` must not reach the mutation either: it would roll it back. */
  private report(error: MiraError) {
    try {
      this.options.onError?.(error);
    } catch {
      // Swallowed on purpose.
    }
  }

  /**
   * Erases one person (GDPR Art. 17) with the same effect as the dashboard's People page, and
   * resolves with the proof (`request_id`, rows `deleted` per table). Call it from an action
   * (a mutation cannot use the network), for example an internal action that a mutation
   * schedules, or one that runs in a workpool.
   *
   * Unlike the event methods it does not queue and it throws a `MiraError`: `retryable` is true
   * for a busy or unreachable ingest (`rate_limited`, `unavailable`), so let the workpool retry
   * those; `config` (no, wrong or public key) and `invalid_input` (a bad id) will not succeed.
   * The erasure is idempotent: an unknown or already erased person resolves with zero rows, so a
   * retry is always safe. Events for the person that arrive afterwards are refused for 30 days.
   */
  async deletePerson(userId: string, options?: DeletePersonOptions): Promise<PersonErasure> {
    const mira = new Mira({ ...this.options, onError: (error) => this.report(error) });
    return mira.deletePerson(userId, options);
  }

  /**
   * Sends events now and waits for delivery. The internal action's handler calls it; never call
   * it from a mutation or query (they cannot use the network). Never throws: a MIRA FIVE outage
   * must not fail your action. Problems are in `errors`.
   *
   * Pass the action's `ctx`: what the ingest cannot take now is then scheduled again, with the same
   * ids and times, later each time and for about a day. Convex itself runs an action once.
   */
  async deliver(events: MiraEvent[], ctx?: SchedulerCtx): Promise<DeliverResult> {
    const errors: string[] = [];
    const failedIds = new Set<string>();
    /** The ids of what was still waiting when the client gave up for now, and why. */
    let waiting: string[] = [];
    let cause: MiraError | undefined;

    const mira = new Mira({
      // Actions have a time limit; fewer retries keep them short.
      maxRetries: 3,
      ...this.options,
      flushAt: 100,
      onError: (error: MiraError) => {
        // A failed attempt says so first; at its shutdown the client names what still waits.
        if (error.code === "unavailable") {
          cause = error;
          return;
        }
        if (error.code === "dropped" && error.status === undefined) {
          waiting = error.eventIds;
          return;
        }
        errors.push(error.message);
        for (const id of error.eventIds) failedIds.add(id);
        this.report(error);
      },
    });
    if (errors.length) return { sent: 0, failed: events.length, rescheduled: 0, errors };

    // Every event gets its id here, so each outcome the client reports names its event.
    const ids: string[] = [];
    /** What the client took, in order. */
    const accepted: MiraEvent[] = [];
    let unknown = 0;
    let refusedRetracts = 0;
    for (const given of events) {
      const item = stamped(given);
      if (item?.method === "retract") {
        const before = { waiting: mira.pending, errors: errors.length };
        mira.retract(item.target, item.reason);
        if (errors.length > before.errors) refusedRetracts += 1;
        else if (mira.pending > before.waiting) accepted.push(item);
        continue;
      }
      const eventId =
        typeof item?.eventId === "string"
          ? item.eventId
          : typeof item?.dedupeKey === "string" && item.dedupeKey
            ? await eventIdFor(item.dedupeKey)
            : uuidv7();
      ids.push(eventId.toLowerCase());
      const before = mira.pending;
      switch (item?.method) {
        case "track":
          mira.track({ ...inputOf(item), eventId });
          break;
        case "identify":
          mira.identify({ ...inputOf(item), eventId });
          break;
        case "group":
          mira.group({ ...inputOf(item), eventId });
          break;
        case "revenue":
          mira.revenue({ ...inputOf(item), eventId });
          break;
        case "touchpoint":
          mira.touchpoint({ ...inputOf(item), eventId });
          break;
        default:
          // Scheduled arguments are `v.any()`: anything may arrive.
          unknown += 1;
          errors.push(`MIRA FIVE: unknown method: ${String(methodOf(item))}`);
      }
      if (mira.pending > before) accepted.push({ ...item, eventId });
    }

    await mira.shutdown();
    // Batches go in order, so what still waits is the end of what was taken.
    const left = waiting.length ? accepted.slice(-waiting.length) : [];
    const rescheduled = await this.sendLater(ctx, left, waiting, cause, errors);
    const lost = left.length - rescheduled;

    const known = new Set(ids);
    // The client gives a retraction its own id, so a failed id this loop never assigned is one.
    const failedRetracts = [...failedIds].filter((id) => !known.has(id)).length;
    const failed =
      unknown +
      refusedRetracts +
      failedRetracts +
      ids.filter((id) => failedIds.has(id)).length +
      lost;
    // A disabled client checks its input and sends nothing.
    const sent =
      this.options.enabled === false ? 0 : Math.max(0, events.length - failed - rescheduled);
    return { sent, failed, rescheduled, errors };
  }

  /** Schedules again what the ingest could not take. Returns how many that were; the rest is lost. */
  private async sendLater(
    ctx: SchedulerCtx | undefined,
    left: MiraEvent[],
    eventIds: string[],
    cause: MiraError | undefined,
    errors: string[],
  ): Promise<number> {
    if (!left.length) return 0;
    const attempt = Math.max(...left.map((item) => item.attempt ?? 0));
    let why = `after ${attempt} more deliveries`;
    if (!ctx) why = "and nothing sends them again: call mira.deliver(events, ctx) in the action";
    else if (attempt < MAX_ATTEMPTS) {
      try {
        const delayMs = retryDelayMs(attempt);
        await this.runAfter(
          ctx,
          delayMs,
          left.map((item) => ({ ...item, attempt: attempt + 1 })),
        );
        this.report(
          new MiraError(
            "unavailable",
            `${left.length} event(s) not delivered yet, scheduled again in ${Math.round(delayMs / 1000)} s`,
            { eventIds, status: cause?.status, cause },
          ),
        );
        return left.length;
      } catch (error) {
        why = `and could not be scheduled again (${String(error)})`;
      }
    }
    const lost = new MiraError("dropped", `${left.length} event(s) not delivered ${why}`, {
      eventIds,
      status: cause?.status,
      cause,
    });
    errors.push(lost.message);
    this.report(lost);
    return 0;
  }
}
