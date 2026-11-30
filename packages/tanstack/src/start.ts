import type { Mira, MiraOptions } from "@mirafive/node";
/**
 * `@mirafive/tanstack/start`: request middleware for TanStack Start that puts a server client on
 * `context.mira` and sends its events once the response is ready.
 *
 * ```ts
 * // src/start.ts
 * import { createStart } from "@tanstack/react-start";
 * import { miraMiddleware } from "@mirafive/tanstack/start";
 *
 * export const startInstance = createStart(() => ({ requestMiddleware: [miraMiddleware()] }));
 *
 * // in a server function or route handler
 * context.mira.revenue({ userId, amount: 4900, currency: "EUR", entryId: `order:${id}` });
 * ```
 */
import { createMiddleware } from "@tanstack/react-start";

import { sharedClient, withClient } from "./request";

export { eventIdFor, MiraError } from "@mirafive/node";
export type {
  DeletePersonOptions,
  EventMap,
  GroupInput,
  IdentifyInput,
  Mira,
  MiraOptions,
  PersonErasure,
  RevenueInput,
  TouchpointInput,
  TrackInput,
} from "@mirafive/node";

export interface MiraMiddlewareOptions extends MiraOptions {
  /**
   * The platform's `waitUntil` (Cloudflare `ctx.waitUntil`, `@vercel/functions`). With it, a
   * request that used `context.mira` flushes its events once the response is ready, and delivery
   * outlives the response. Without it (a long-running server) events go in batches, by
   * `flushAt` and `flushIntervalMs`.
   */
  waitUntil?: (promise: Promise<unknown>) => void;
}

/** What `miraMiddleware()` adds to `context`. */
export interface MiraContext {
  mira: Mira;
}

/**
 * The middleware. The secret key defaults to `MIRAFIVE_SECRET_KEY` and the host to
 * `MIRAFIVE_HOST`; calling it per request costs nothing.
 */
export function miraMiddleware({ waitUntil, ...options }: MiraMiddlewareOptions = {}) {
  return createMiddleware().server(async ({ next }) =>
    withClient(await sharedClient(options), waitUntil, (mira) =>
      next({ context: { mira } satisfies MiraContext }),
    ),
  );
}
