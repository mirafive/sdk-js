import { Mira } from "@mirafive/node";

import { useRuntimeConfig } from "#imports";

import { field } from "./config";

export { eventIdFor, MiraError } from "@mirafive/node";

interface Holder {
  client?: Mira;
  used: WeakSet<object>;
}

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

// The app renderer and Nitro may load this file twice; both share one client per process.
const KEY = Symbol.for("mirafive.server");
const isHolder = (value: unknown): value is Holder => field(value, "used") instanceof WeakSet;
const found: unknown = Reflect.get(globalThis, KEY);
const holder: Holder = isHolder(found) ? found : { used: new WeakSet() };
Reflect.set(globalThis, KEY, holder);

/**
 * The process-wide server client (secret key from `NUXT_MIRAFIVE_SECRET_KEY`, else
 * `MIRAFIVE_SECRET_KEY`). Its events are sent after the response, through `event.waitUntil`.
 *
 * ```ts
 * export default defineEventHandler((event) => {
 *   useServerMira(event).track({ event: "report_exported", userId: "user_42" });
 * });
 * ```
 */
export function useServerMira(event: object): Mira {
  const config = useRuntimeConfig(event);
  holder.client ??= new Mira({
    secretKey: text(field(field(config, "mirafive"), "secretKey")),
    host: text(field(field(field(config, "public"), "mirafive"), "host")),
  });
  holder.used.add(event);
  return holder.client;
}

/** For the Nitro plugin: the client, if a handler used it. */
export const usedClient = (event: object) => (holder.used.has(event) ? holder.client : undefined);
