/**
 * `@mirafive/convex`: MIRA FIVE events from Convex mutations and actions.
 *
 * Mutations are transactional and cannot use the network, so an event is scheduled with
 * `ctx.scheduler` in the same transaction and delivered by an internal action right after it
 * commits. A mutation that rolls back sends nothing, so an order that never happened is never
 * counted. No dependency on `convex`; it runs in Convex's default runtime (no `"use node"`).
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
 *   handler: (_ctx, { events }) => mira.deliver(events),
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
export type MiraEvent =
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
    };

/** The part of a Convex mutation or action context this package uses. */
export interface SchedulerCtx {
  scheduler: { runAfter: (delayMs: number, fn: never, args: never) => Promise<unknown> };
}

export interface DeliverResult {
  /** Events the ingest accepted. */
  sent: number;
  /** Events refused before sending, refused by the ingest, or not delivered. */
  failed: number;
  errors: string[];
}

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
function inputOf<T extends { method: string; dedupeKey?: string }>(
  item: T,
): Omit<T, "method" | "dedupeKey"> {
  const { method: _method, dedupeKey: _dedupeKey, ...input } = item;
  return input;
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
      // `runAfter`'s parameters are `never` so that Convex's own generic scheduler fits the type.
      await Reflect.apply(ctx.scheduler.runAfter, ctx.scheduler, [
        0,
        this.deliverFunction,
        { events: events.map(toConvexValue) },
      ]);
    } catch (error) {
      // Analytics must never fail the mutation that records the real fact.
      this.report(new MiraError("dropped", "could not schedule delivery", { cause: error }));
    }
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
   */
  async deliver(events: MiraEvent[]): Promise<DeliverResult> {
    const errors: string[] = [];
    const failedIds = new Set<string>();

    const mira = new Mira({
      // Actions have a time limit; fewer retries keep them short.
      maxRetries: 3,
      ...this.options,
      flushAt: 100,
      onError: (error: MiraError) => {
        errors.push(error.message);
        for (const id of error.eventIds) failedIds.add(id);
        this.report(error);
      },
    });
    if (errors.length) return { sent: 0, failed: events.length, errors };

    // Every event gets its id here, so each outcome the client reports names its event.
    const ids: string[] = [];
    let unknown = 0;
    let refusedRetracts = 0;
    for (const item of events) {
      if (item?.method === "retract") {
        const before = errors.length;
        mira.retract(item.target, item.reason);
        if (errors.length > before) refusedRetracts += 1;
        continue;
      }
      const given: unknown = item?.eventId;
      const eventId =
        typeof given === "string"
          ? given
          : typeof item?.dedupeKey === "string" && item.dedupeKey
            ? await eventIdFor(item.dedupeKey)
            : uuidv7();
      ids.push(eventId.toLowerCase());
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
    }

    await mira.shutdown();
    const known = new Set(ids);
    // The client gives a retraction its own id, so a failed id this loop never assigned is one.
    const failedRetracts = [...failedIds].filter((id) => !known.has(id)).length;
    const failed =
      unknown + refusedRetracts + failedRetracts + ids.filter((id) => failedIds.has(id)).length;
    // A disabled client checks its input and sends nothing.
    const sent = this.options.enabled === false ? 0 : Math.max(0, events.length - failed);
    return { sent, failed, errors };
  }
}
