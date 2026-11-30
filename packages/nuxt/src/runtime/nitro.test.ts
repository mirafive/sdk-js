import { afterAll, describe, expect, mock, spyOn, test } from "bun:test";

// A local ingest: the names of the events each batch carries.
const batches: string[][] = [];
const ingest = Bun.serve({
  port: 0,
  async fetch(request) {
    const body: { events: { event: string }[] } = await request.json();
    batches.push(body.events.map((event) => event.event));
    return Response.json({ accepted: 1, duplicates: 0, rejected: [] }, { status: 202 });
  },
});
afterAll(() => ingest.stop(true));

// Nitro's runtime config: a shared one, and a copy per request as Nitro makes it.
let settings: Record<string, unknown> = {};
const shared = () => ({
  mirafive: { secretKey: "mira_sk_server" },
  public: { mirafive: { ...settings } },
});
void mock.module("#imports", () => ({
  useRuntimeConfig: (event?: { context: Record<string, unknown> }) => {
    if (!event) return shared();
    event.context.config ??= shared();
    return event.context.config;
  },
}));

const { default: plugin } = await import("./nitro");
const { useServerMira } = await import("./server");
const { useRuntimeConfig } = await import("#imports");

type Hook = (event: Event) => void;
interface Event {
  context: Record<string, unknown>;
  waitUntil?: (promise: Promise<unknown>) => void;
}

function start() {
  const hooks = new Map<string, Hook>();
  plugin({ hooks: { hook: (name, handler) => hooks.set(name, handler) } });
  return hooks;
}

describe("the Nitro plugin", () => {
  test("keeps a secret key in the public runtime config out of every page", () => {
    settings = { key: "mira_sk_leaked", host: ingest.url.origin };
    const error = spyOn(console, "error").mockImplementation(() => {});
    const hooks = start();
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("NUXT_PUBLIC_MIRAFIVE_KEY");
    expect(String(error.mock.calls[0]?.[0])).not.toContain("mira_sk_leaked");
    error.mockRestore();

    const event: Event = { context: {} };
    hooks.get("request")?.(event);
    expect(JSON.stringify(useRuntimeConfig(event))).not.toContain("mira_sk_leaked");
  });

  test("with a public key it stays out of the way", () => {
    settings = { key: "mira_pk_fine", host: ingest.url.origin };
    const error = spyOn(console, "error").mockImplementation(() => {});
    expect([...start().keys()]).toEqual(["afterResponse"]);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  test("flushes after a response only when the request used the server client", async () => {
    settings = { key: "mira_pk_fine", host: ingest.url.origin };
    const afterResponse = start().get("afterResponse");
    const waited: Promise<unknown>[] = [];
    const quiet: Event = { context: {}, waitUntil: (promise) => waited.push(promise) };
    afterResponse?.(quiet);
    expect(waited).toHaveLength(0);

    const busy: Event = { context: {}, waitUntil: (promise) => waited.push(promise) };
    useServerMira(busy).track({ event: "report_exported", userId: "user_1" });
    afterResponse?.(busy);
    expect(waited).toHaveLength(1);
    await Promise.all(waited);
    expect(batches).toEqual([["report_exported"]]);
  });
});
