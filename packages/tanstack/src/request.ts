import type { Mira, MiraOptions } from "@mirafive/node";

// createStart() runs its factory per request, so one client per settings for the process. The
// function options (`onError`, `fetch`) are those of the first call with these settings.
const clients = new Map<string, Promise<Mira>>();

/** The process's client for these options, made on first use. */
export function sharedClient(options: MiraOptions): Promise<Mira> {
  // Every setting there is, so one added later cannot be forgotten here.
  const id = JSON.stringify(
    Object.entries(options)
      .filter(([, value]) => value !== undefined && typeof value !== "function")
      .toSorted(([a], [b]) => a.localeCompare(b)),
  );
  let client = clients.get(id);
  if (!client) {
    // Imported on first use: `start.ts` is also bundled for the browser, the server SDK is not.
    client = import("@mirafive/node").then((server) => new server.Mira(options));
    clients.set(id, client);
    client.catch(() => clients.delete(id));
  }
  return client;
}

/**
 * Runs one request's handler with the client. With `waitUntil` (serverless platforms) a request
 * that used the client flushes once it is done, also when the handler throws, and the platform
 * keeps running until delivery. Without it (a long-running server) events go in batches, by
 * `flushAt` and `flushIntervalMs`.
 */
export async function withClient<T>(
  client: Mira,
  waitUntil: ((promise: Promise<unknown>) => void) | undefined,
  handler: (mira: Mira) => T | PromiseLike<T>,
): Promise<T> {
  let used = false;
  const mira = new Proxy(client, {
    get(target, property) {
      used = true;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  try {
    return await handler(mira);
  } finally {
    if (waitUntil && used) waitUntil(client.flush());
  }
}
