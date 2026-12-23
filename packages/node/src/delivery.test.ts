/**
 * What happens to an order while the ingest is down, slow or gone: it is kept, in bounded memory,
 * and what is finally lost is reported.
 */
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

import { LIMITS } from "@mirafive/protocol";

import { Mira, type Fetch, type MiraError } from "./index";

type Answer = number | "network" | "never";
interface Sent {
  bytes: number;
  body: { stream: string; seq: number; events: Record<string, any>[] };
}

const HOST = "https://ingest.example";
const real = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval };
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** An ingest that answers in turn, then 202, and refuses a body over its limit as the real one does. */
function ingest(answers: Answer[] = [], delayMs = 0) {
  const sent: Sent[] = [];
  const stored = new Map<string, Record<string, any>>();
  const fetch: Fetch = async (_url, init) => {
    const text = typeof init.body === "string" ? init.body : "";
    const bytes = new TextEncoder().encode(text).length;
    const body: Sent["body"] = JSON.parse(text);
    sent.push({ bytes, body });
    const answer = answers.shift() ?? 202;
    if (delayMs) await tick(delayMs);
    if (answer === "never") return new Promise<Response>(() => {});
    if (answer === "network") throw new TypeError("fetch failed");
    if (bytes > LIMITS.bodyBytes) return Response.json({ error: "invalid_batch" }, { status: 400 });
    if (answer === 202) for (const event of body.events) stored.set(event.event_id, event);
    return Response.json({ accepted: 1, duplicates: 0, rejected: [] }, { status: answer });
  };
  return { fetch, sent, answers, orders: () => [...stored.values()].map(orderOf).filter(Boolean) };
}
const orderOf = (event: Record<string, any>): string | undefined => event.revenue?.entry_id;
const named = (sent: Sent[]) =>
  sent.map(({ body }) => [body.seq, body.events.map((event) => orderOf(event) ?? event.event)]);

function client(fetch: Fetch, options: ConstructorParameters<typeof Mira>[0] = {}) {
  const errors: MiraError[] = [];
  const mira = new Mira({
    secretKey: "mira_sk_test",
    host: HOST,
    fetch,
    onError: (error) => errors.push(error),
    ...options,
  });
  const order = (id: number | string) =>
    mira.revenue({ amount: 1999, currency: "EUR", entryId: `order:${id}` });
  return { mira, errors, order };
}

/** The clock the client reads, moved by hand. */
function clock() {
  let now = Date.parse("2026-12-23T12:00:00Z");
  spyOn(Date, "now").mockImplementation(() => now);
  return (ms: number) => {
    now += ms;
  };
}

beforeEach(() => {
  // No waits between retries: full jitter with a random number of 0.
  spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => {
  mock.restore();
  Object.assign(globalThis, real);
});

describe("an ingest that is down", () => {
  test("loses no order: the batch is kept with its number and goes first once it is back", async () => {
    const advance = clock();
    const fake = ingest([503, "network", 503, 502, 503, 503]);
    const { mira, errors, order } = client(fake.fetch);
    order(1);
    await mira.flush();
    // Six attempts (maxRetries 5), and the order is still there.
    expect(fake.sent).toHaveLength(6);
    expect(mira.pending).toBe(1);
    expect(errors.map((error) => [error.code, error.retryable, error.eventIds.length])).toEqual([
      ["unavailable", true, 1],
    ]);

    order(2);
    await mira.flush();
    // The network is left alone for a while.
    expect(fake.sent).toHaveLength(6);
    advance(30_000);
    await mira.flush();
    expect(named(fake.sent.slice(6))).toEqual([
      [1, ["order:1"]],
      [2, ["order:2"]],
    ]);
    expect(fake.orders()).toEqual(["order:1", "order:2"]);
    expect(mira.pending).toBe(0);
    expect(errors).toHaveLength(1);
  });

  test("is asked again when it said, not sooner", async () => {
    const advance = clock();
    let first = true;
    const { mira, order } = client(async (url, init) => {
      if (!first) return fake.fetch(url, init);
      first = false;
      return new Response(null, { status: 503, headers: { "retry-after": "120" } });
    });
    const fake = ingest();
    order(1);
    await mira.flush();
    advance(60_000);
    await mira.flush();
    expect(fake.sent).toHaveLength(0);
    advance(60_000);
    await mira.flush();
    expect(fake.orders()).toEqual(["order:1"]);
  });

  test("the client tries again on its own", async () => {
    const fake = ingest([503]);
    const { mira, order } = client(fake.fetch, { maxRetries: 0, flushIntervalMs: 5 });
    const later: number[] = [];
    Object.assign(globalThis, {
      setTimeout: (action: () => void, ms = 0) => {
        later.push(ms);
        return real.setTimeout(action, Math.min(ms, 5));
      },
    });
    order(1);
    await tick(20);
    expect(fake.sent).toHaveLength(1);
    // It waits for the end of the pause, not for the next event.
    expect(Math.max(...later)).toBeGreaterThan(29_000);
    expect(mira.pending).toBe(1);
  });

  test("at shutdown gets one more chance, also in the pause, and what is left is reported", async () => {
    clock();
    const back = ingest(["network"]);
    const lucky = client(back.fetch, { maxRetries: 0 });
    lucky.order(1);
    await lucky.mira.flush();
    lucky.order(2);
    await lucky.mira.shutdown();
    expect(back.orders()).toEqual(["order:1", "order:2"]);
    expect(lucky.errors.map((error) => error.code)).toEqual(["unavailable"]);

    const down = ingest(["network", "network", "network"]);
    const unlucky = client(down.fetch, { maxRetries: 0 });
    unlucky.order(1);
    await unlucky.mira.flush();
    unlucky.order(2);
    await unlucky.mira.shutdown();
    expect(unlucky.errors.map((error) => [error.code, error.eventIds.length])).toEqual([
      ["unavailable", 1],
      ["unavailable", 1],
      ["dropped", 2],
    ]);
    expect(unlucky.mira.pending).toBe(0);
  });

  test("keeps a bounded number of events, and money the longest", async () => {
    clock();
    const fake = ingest(["network"]);
    const { mira, errors, order } = client(fake.fetch, { maxRetries: 0 });
    order("first");
    await mira.flush();
    errors.length = 0;
    // In the pause: 6 000 events between 4 000 orders fill the memory.
    for (let index = 0; index < 10_000; index += 1) {
      if (index % 5 < 2) order(index);
      else mira.track({ event: "viewed", userId: "u1" });
    }
    expect(mira.pending).toBe(10_000);
    await tick();
    expect(errors.map((error) => [error.code, error.eventIds.length])).toEqual([["queue_full", 1]]);
    for (let index = 0; index < 6_000; index += 1) order(`late:${index}`);
    expect(mira.pending).toBe(10_000);
    await tick();
    // One report for the loop, with every id.
    expect(errors.map((error) => [error.code, error.eventIds.length])).toEqual([
      ["queue_full", 1],
      ["queue_full", 6_000],
    ]);

    await mira.shutdown();
    const orders = fake.orders();
    // Every event without money went first; one order had to go, the oldest in the queue. The batch
    // that failed keeps its place.
    expect(orders).toHaveLength(10_000);
    expect(orders).not.toContain("order:0");
    expect(orders[0]).toBe("order:first");
    expect(orders).toContain("order:late:5999");
  });
});

/** A request that ended while it was sending: on Workers its fetch and its timers just stop. */
function abandoned() {
  const fake = ingest(["never"]);
  const setup = client(fake.fetch);
  Object.assign(globalThis, { setInterval: () => 0 });
  setup.order(1);
  void setup.mira.flush();
  Object.assign(globalThis, real);
  return { fake, ...setup };
}

describe("a flush that never comes back", () => {
  test("does not block the next one, which also sends what it had", async () => {
    const { fake, mira, order } = abandoned();
    await tick();
    order(2);
    await mira.flush();
    expect(named(fake.sent)).toEqual([
      [1, ["order:1"]],
      [1, ["order:1"]],
      [2, ["order:2"]],
    ]);
    expect(mira.pending).toBe(0);
  });

  test("one that is only slow is waited for, and nothing is sent twice", async () => {
    const fake = ingest([], 700);
    const { mira, order } = client(fake.fetch);
    order(1);
    const first = mira.flush();
    order(2);
    await mira.flush();
    expect(named(fake.sent)).toEqual([
      [1, ["order:1"]],
      [2, ["order:2"]],
    ]);
    expect(mira.pending).toBe(0);
    await first;
  });
});

test("flushes at the same time share the work: requests stay few", async () => {
  const fake = ingest([], 5);
  const { mira, order } = client(fake.fetch);
  await Promise.all(
    Array.from({ length: 100 }, async (_, index) => {
      await tick(index % 10);
      order(index);
      await mira.flush();
    }),
  );
  expect(fake.orders()).toHaveLength(100);
  expect(fake.sent.length).toBeLessThan(15);
});

test("a client made at module level uses nothing random: Workers forbid it there", async () => {
  const uuid = spyOn(crypto, "randomUUID");
  const random = spyOn(crypto, "getRandomValues");
  const fake = ingest();
  const { mira, order } = client(fake.fetch);
  mira.with({ userId: "u1" });
  expect(uuid).not.toHaveBeenCalled();
  expect(random).not.toHaveBeenCalled();
  order(1);
  await mira.flush();
  expect(fake.sent[0]?.body.stream).toMatch(/^[0-9a-f-]{36}$/);
});

const lines = (count: number, text: string) =>
  Array.from({ length: count }, (_, index) => ({
    product: `SKU-${index} ${text}`,
    variant: `size L / ${text}`,
    quantity: 1,
    price: 1000,
  }));

describe("a request the ingest takes", () => {
  test("large orders are split into several, none over 512 KiB", async () => {
    const fake = ingest();
    const { mira, errors } = client(fake.fetch);
    for (let order = 0; order < 50; order += 1) {
      mira.revenue({
        amount: 100_000,
        currency: "EUR",
        entryId: `order:${order}`,
        items: lines(100, "Trekking backpack, forest green, recycled polyester"),
      });
    }
    await mira.shutdown();
    expect(fake.orders()).toHaveLength(50);
    expect(errors).toEqual([]);
    expect(fake.sent.length).toBeGreaterThan(1);
    expect(Math.max(...fake.sent.map((request) => request.bytes))).toBeLessThan(LIMITS.bodyBytes);
    expect(fake.sent.map((request) => request.body.seq)).toEqual(
      fake.sent.map((_, index) => index + 1),
    );
  });

  test("one order larger than a request loses its lines, never its money", async () => {
    const fake = ingest();
    const { mira, errors } = client(fake.fetch);
    mira.revenue({
      amount: 4900,
      currency: "EUR",
      entryId: "order:huge",
      tax: 782,
      items: lines(100, "ü".repeat(1_900)),
    });
    await mira.shutdown();
    expect(fake.orders()).toEqual(["order:huge"]);
    expect(fake.sent[0]?.body.events[0]?.revenue).toEqual({
      amount: 4900,
      currency: "EUR",
      entry_id: "order:huge",
      tax: 782,
    });
    expect(errors.map((error) => error.message)).toEqual([
      "MIRA FIVE: revenue: its lines and properties are too large for one request; they were dropped, the revenue is sent",
    ]);
  });

  test("one event larger than a request is refused, and named", async () => {
    const fake = ingest();
    const { mira, errors } = client(fake.fetch);
    const eventId = "2f1c1c1e-9a3b-8c4d-8e5f-0123456789ab";
    const properties = Object.fromEntries(
      Array.from({ length: 64 }, (_, index) => [`k${index}`, "\u0001".repeat(2_048)]),
    );
    mira.track({ event: "huge", eventId, properties });
    mira.track({ event: "fine" });
    await mira.shutdown();
    expect(fake.sent.flatMap((request) => request.body.events.map((event) => event.event))).toEqual(
      ["fine"],
    );
    expect(errors.map((error) => [error.code, error.eventIds])).toEqual([
      ["invalid_input", [eventId]],
    ]);
  });
});

test("a time in seconds, as Stripe gives it, is not a day in 1970", async () => {
  const fake = ingest();
  const { mira } = client(fake.fetch);
  const at = "2026-12-23T14:26:40.000Z";
  const ms = Date.parse(at);
  mira.track({ event: "seconds", timestamp: ms / 1000 });
  mira.track({ event: "milliseconds", timestamp: ms });
  mira.track({ event: "long_ago", timestamp: Date.parse("1999-12-31T00:00:00Z") });
  mira.track({ event: "the_first_second", timestamp: 1 });
  mira.track({ event: "before_1970", timestamp: -86_400_000 });
  await mira.shutdown();
  expect(fake.sent[0]?.body.events.map((event) => event.timestamp)).toEqual([
    at,
    at,
    "1999-12-31T00:00:00.000Z",
    "1970-01-01T00:00:00.001Z",
    "1969-12-31T00:00:00.000Z",
  ]);
});

test("a list of objects is reported, not emptied without a word", async () => {
  const fake = ingest();
  const { mira, errors } = client(fake.fetch);
  mira.track({ event: "cart_viewed", properties: { items: [{ sku: "A" }], sizes: ["S"] } });
  mira.identify({ userId: "u1", traits: { teams: [{ id: 1 }] } });
  await mira.shutdown();
  expect(fake.sent[0]?.body.events[0]?.properties).toEqual({ items: [], sizes: ["S"] });
  expect(errors.map((error) => error.message)).toEqual([
    "MIRA FIVE: cart_viewed: items: objects in a list are not sent",
    "MIRA FIVE: $identify: teams: objects in a list are not sent",
  ]);
});
