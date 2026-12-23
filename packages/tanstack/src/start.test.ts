import { afterAll, describe, expect, test } from "bun:test";

import { Mira } from "@mirafive/node";

import { sharedClient, withClient } from "./request";
import { miraMiddleware } from "./start";

// A local ingest: every batch the clients send, as JSON.
const batches: { events: { event: string }[] }[] = [];
const ingest = Bun.serve({
  port: 0,
  async fetch(request) {
    batches.push(await request.json());
    return Response.json({ accepted: 1, duplicates: 0, rejected: [] }, { status: 202 });
  },
});
afterAll(() => ingest.stop(true));

// A long interval, so only an explicit flush sends during a test.
const settings = (name: string) => ({
  secretKey: `mira_sk_${name}`,
  host: ingest.url.origin,
  flushIntervalMs: 60_000,
});
const sent = () => batches.flatMap((batch) => batch.events.map((event) => event.event));

describe("one request", () => {
  test("with waitUntil, a request that used the client flushes once", async () => {
    const client = await sharedClient(settings("used"));
    const waited: Promise<unknown>[] = [];
    const result = await withClient(
      client,
      (promise) => waited.push(promise),
      (mira) => {
        mira.track({ event: "report_exported", userId: "user_1" });
        mira.track({ event: "report_shared", userId: "user_1" });
        return "response";
      },
    );
    expect(result).toBe("response");
    expect(waited).toHaveLength(1);
    await Promise.all(waited);
    expect(sent()).toEqual(["report_exported", "report_shared"]);
  });

  test("a request that did not use the client does not flush, so batches keep growing", async () => {
    const client = await sharedClient(settings("batched"));
    const waited: Promise<unknown>[] = [];
    await withClient(
      client,
      (promise) => waited.push(promise),
      (mira) => {
        mira.track({ event: "first", userId: "user_1" });
      },
    );
    await Promise.all(waited.splice(0));
    const before = batches.length;
    await withClient(
      client,
      (promise) => waited.push(promise),
      () => "no analytics",
    );
    expect(waited).toHaveLength(0);

    // Without waitUntil (a long-running server) nothing is flushed per request either.
    await withClient(client, undefined, (mira) => {
      mira.track({ event: "second", userId: "user_1" });
      mira.track({ event: "third", userId: "user_1" });
    });
    expect(batches.length).toBe(before);
    await client.flush();
    expect(batches.at(-1)?.events.map((event) => event.event)).toEqual(["second", "third"]);
  });

  test("flushes when the handler throws, and the error reaches the caller", async () => {
    const client = await sharedClient(settings("throws"));
    const waited: Promise<unknown>[] = [];
    const failure = await withClient(
      client,
      (promise) => waited.push(promise),
      (mira) => {
        mira.track({ event: "before_failure", userId: "user_1" });
        throw new Error("handler failed");
      },
    ).catch((error: unknown) => error);
    expect(String(failure)).toContain("handler failed");
    await Promise.all(waited);
    expect(sent()).toContain("before_failure");
  });

  test("the client on context is the shared client, with every method", async () => {
    const client = await sharedClient(settings("context"));
    await withClient(client, undefined, async (mira) => {
      expect(mira).toBeInstanceOf(Mira);
      expect(await mira.deletePerson("").catch((error: { code: string }) => error.code)).toBe(
        "invalid_input",
      );
    });
  });
});

describe("shared clients", () => {
  test("one per settings: the same settings share, other settings get their own", async () => {
    const first = await sharedClient({ enabled: false });
    expect(await sharedClient({ enabled: false })).toBe(first);
    expect(await sharedClient({ enabled: false, flushAt: 10 })).not.toBe(first);
    expect(await sharedClient({ enabled: false, timeoutMs: 1_000 })).not.toBe(first);
  });

  test("every setting counts, however it is written", async () => {
    const first = await sharedClient({ enabled: false, flushAt: 20 });
    expect(await sharedClient({ flushAt: 20, host: undefined, enabled: false })).toBe(first);
    const slow = await sharedClient({ enabled: false, flushAt: 20, flushDeadlineMs: 5_000 });
    expect(slow).not.toBe(first);
    expect(await sharedClient({ enabled: false, flushAt: 20, maxRetryAfterMs: 5_000 })).not.toBe(
      first,
    );
    // Functions are those of the first call with these settings.
    expect(await sharedClient({ enabled: false, flushAt: 20, onError: () => {} })).toBe(first);
  });

  test("miraMiddleware is TanStack Start request middleware", () => {
    expect(typeof Reflect.get(miraMiddleware().options, "server")).toBe("function");
  });
});
