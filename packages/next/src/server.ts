import { Mira, type EventMap, type MiraOptions } from "@mirafive/node";
/**
 * `@mirafive/next/server`: server events from Route Handlers, Server Actions, Server Components
 * and middleware, delivered after the response is sent.
 *
 * ```ts
 * import { mira } from "@mirafive/next/server";
 *
 * export async function POST(request: Request) {
 *   const order = await createOrder(request);
 *   mira().revenue({ userId: order.userId, amount: order.totalCents, currency: "EUR", entryId: `order:${order.id}` });
 *   return Response.json(order);
 * }
 * ```
 */
// By its file name: the Pages Router loads packages as native ES modules, and `next` has no
// `exports` that would resolve `next/server` for them.
import { after } from "next/server.js";
import * as React from "react";

export {
  eventIdFor,
  Mira,
  MiraError,
  type DeletePersonOptions,
  type EventMap,
  type GroupInput,
  type IdentifyInput,
  type MiraOptions,
  type PersonErasure,
  type RevenueInput,
  type TouchpointInput,
  type TrackInput,
} from "@mirafive/node";

if (typeof window !== "undefined") {
  throw new Error(
    "MIRA FIVE: @mirafive/next/server was imported in browser code. It holds the secret key: use it in Server Components, Route Handlers, Server Actions and middleware, and @mirafive/next in Client Components.",
  );
}

let client: Mira | undefined;

// React's cache is per request while Server Components render, so a page that calls mira() in
// many components schedules one flush. Elsewhere, and on React 18 (Pages Router), which has none,
// each call schedules its own: a flush with nothing queued sends nothing.
type Memoize = <A extends unknown[]>(action: (...args: A) => void) => (...args: A) => void;
const cache: Memoize = Reflect.get(React, "cache") ?? ((action) => action);
const flushAfterResponse = cache((instance: Mira): void => {
  try {
    after(() => instance.flush());
  } catch {
    // Not inside a request; the client's timer flushes.
  }
});

/**
 * The process-wide server client (secret key from `MIRAFIVE_SECRET_KEY`), flushed with `after()`
 * once the current response is sent, so no request waits for analytics. Outside a request
 * (scripts, module scope) its own timer sends.
 *
 * Options apply when the client is first made.
 */
export function mira<Events extends EventMap = EventMap>(options?: MiraOptions): Mira<Events>;
export function mira(options?: MiraOptions): Mira {
  client ??= new Mira(options);
  flushAfterResponse(client);
  return client;
}
