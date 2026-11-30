import { describe, expect, test } from "bun:test";

import { validateEvent } from "@mirafive/protocol";

import type { Fetch } from "@mirafive/node";

import { eventIdFor, MiraConvex, type MiraEvent, type SchedulerCtx } from "./index";

/** A fake ingest that keeps what it received and answers 202, rejecting the given indexes. */
function fakeFetch(options: { rejected?: number[]; status?: number } = {}) {
  const events: Record<string, any>[] = [];
  const fetch: Fetch = async (_url, init) => {
    const body: { events: Record<string, any>[] } = JSON.parse(
      typeof init.body === "string" ? init.body : "{}",
    );
    events.push(...body.events);
    const rejected = (options.rejected ?? []).map((index) => ({ index, reason: "invalid: x" }));
    return Response.json(
      { accepted: 1, duplicates: 0, rejected },
      { status: options.status ?? 202 },
    );
  };
  return { fetch, events };
}

/** A mutation context whose scheduler records what it was asked to run. */
function fakeCtx() {
  const scheduled: { delay: number; fn: unknown; args: { events: MiraEvent[] } }[] = [];
  const ctx: SchedulerCtx = {
    scheduler: {
      runAfter: async (delay: number, fn: never, args: never) => {
        // A Convex value: what JSON can carry, and no undefined.
        expect(JSON.parse(JSON.stringify(args))).toEqual(args);
        scheduled.push({ delay, fn, args });
      },
    },
  };
  return { ctx, scheduled };
}

const options = { secretKey: "mira_sk_test", host: "https://ingest.example" };
const busy: Fetch = async () => Response.json({ error: "rate_limited" }, { status: 429 });
const refused: Fetch = async () => Response.json({ error: "unknown_key" }, { status: 401 });
const DELIVER = { name: "internal.mira.deliver" };

describe("MiraConvex", () => {
  test("schedules each method through ctx.scheduler as a Convex value", async () => {
    const { ctx, scheduled } = fakeCtx();
    const mira = new MiraConvex(DELIVER, options);
    await mira.track(ctx, { event: "order_paid", userId: "u1", timestamp: new Date(0) });
    await mira.revenue(ctx, {
      userId: "u1",
      amount: 4900,
      currency: "EUR",
      dedupeKey: "order:1:paid",
      product: undefined,
    });
    expect(scheduled).toHaveLength(2);
    expect(scheduled[0]?.delay).toBe(0);
    expect(scheduled[0]?.fn).toBe(DELIVER);
    expect(scheduled[0]?.args.events[0]).toEqual({
      method: "track",
      event: "order_paid",
      userId: "u1",
      timestamp: "1970-01-01T00:00:00.000Z",
    });
    expect(scheduled[1]?.args.events[0]).not.toHaveProperty("product");
  });

  test("retract schedules the withdrawn id, without a reason when none is given", async () => {
    const { ctx, scheduled } = fakeCtx();
    const mira = new MiraConvex(DELIVER, options);
    const withdrawn = await eventIdFor("lead:81");
    await mira.retract(ctx, withdrawn);
    await mira.retract(ctx, withdrawn, "duplicate");
    expect(scheduled.map((item) => item.args.events[0])).toEqual([
      { method: "retract", target: withdrawn },
      { method: "retract", target: withdrawn, reason: "duplicate" },
    ]);
  });

  test("a failing scheduler never fails the mutation", async () => {
    const errors: string[] = [];
    const mira = new MiraConvex(DELIVER, {
      ...options,
      onError: (error) => errors.push(error.code),
    });
    const ctx: SchedulerCtx = {
      scheduler: { runAfter: () => Promise.reject(new Error("nope")) },
    };
    await mira.track(ctx, { event: "x" });
    expect(errors).toEqual(["dropped"]);
  });

  test("deliver sends every kind in the wire format and turns dedupe keys into stable ids", async () => {
    const fake = fakeFetch();
    const mira = new MiraConvex(DELIVER, { ...options, fetch: fake.fetch });
    const result = await mira.deliver([
      { method: "track", event: "order_paid", userId: "u1", dedupeKey: "order:1:paid" },
      {
        method: "identify",
        userId: "u1",
        traits: { plan: "pro" },
        externalIds: { stripe_customer: "cus_1" },
      },
      { method: "group", groupId: "acme", userId: "u1", traits: { plan: "team" } },
      {
        method: "revenue",
        userId: "u1",
        amount: 500,
        currency: "EUR",
        dedupeKey: "order:1:revenue",
      },
      { method: "touchpoint", kind: "survey", userId: "u1", source: "podcast" },
      { method: "retract", target: await eventIdFor("lead:81"), reason: "spam" },
      { method: "touchpoint", kind: "survey", userId: "u1" },
    ]);
    // The last one is invalid on purpose: a touchpoint needs a channel or a source.
    expect(result.sent).toBe(6);
    expect(result.failed).toBe(1);
    expect(fake.events[0]?.event_id).toBe(await eventIdFor("order:1:paid"));
    expect(fake.events.map((event) => event.event)).toEqual([
      "order_paid",
      "$identify",
      "$group",
      "$revenue",
      "$touchpoint",
      "$retract",
    ]);
    expect(fake.events[5]?.properties).toEqual({
      event_id: await eventIdFor("lead:81"),
      reason: "spam",
    });
    for (const event of fake.events) {
      expect(validateEvent(event)).toEqual([]);
      expect(event.kind).toBeUndefined();
      expect(event.dedupeKey).toBeUndefined();
    }
  });

  test("an unknown kind is reported, the rest is sent", async () => {
    const fake = fakeFetch();
    const mira = new MiraConvex(DELIVER, { ...options, fetch: fake.fetch });
    const result = await mira.deliver([
      JSON.parse('{ "method": "nope" }'),
      { method: "track", event: "ok" },
    ]);
    expect(result).toEqual({
      sent: 1,
      failed: 1,
      errors: ["MIRA FIVE: unknown method: nope"],
    });
  });

  test("a throwing onError never fails the mutation", async () => {
    const mira = new MiraConvex(DELIVER, {
      ...options,
      onError: () => {
        throw new Error("the host's handler broke");
      },
    });
    const ctx: SchedulerCtx = {
      scheduler: { runAfter: () => Promise.reject(new Error("nope")) },
    };
    expect(await mira.track(ctx, { event: "x" })).toBeUndefined();
  });

  test("a bigint is scheduled as its decimal string, not dropped with the event", async () => {
    const { ctx, scheduled } = fakeCtx();
    const errors: string[] = [];
    const mira = new MiraConvex(DELIVER, { ...options, onError: (e) => errors.push(e.message) });
    await mira.track(ctx, { event: "big", properties: { seats: 12n } });
    expect(errors).toEqual([]);
    expect(scheduled[0]?.args.events[0]).toMatchObject({ properties: { seats: "12" } });
  });

  test("counts each event once: a warning is no failure, a rejection or a drop is", async () => {
    const fake = fakeFetch({ rejected: [1] });
    const mira = new MiraConvex(DELIVER, { ...options, fetch: fake.fetch, onError: () => {} });
    const result = await mira.deliver([
      // Its location is dropped and reported; the event is still sent.
      { method: "track", event: "a", context: { location: { latitude: 91, longitude: 0 } } },
      { method: "track", event: "rejected_by_the_ingest" },
      { method: "revenue", amount: 1.5, currency: "EUR" },
      { method: "track", event: "d", dedupeKey: "d" },
    ]);
    expect(result).toMatchObject({ sent: 2, failed: 2 });
    expect(result.errors).toHaveLength(3);

    const down = fakeFetch({ status: 400 });
    const dropped = await new MiraConvex(DELIVER, { ...options, fetch: down.fetch }).deliver([
      { method: "track", event: "a" },
      { method: "track", event: "b" },
    ]);
    expect(dropped).toMatchObject({ sent: 0, failed: 2 });
  });

  test("counts a retraction once: refused, rejected by the ingest or dropped", async () => {
    const withdrawn = await eventIdFor("lead:81");
    const fake = fakeFetch({ rejected: [1] });
    const result = await new MiraConvex(DELIVER, { ...options, fetch: fake.fetch }).deliver([
      { method: "retract", target: withdrawn },
      { method: "retract", target: withdrawn, reason: "spam" },
      { method: "retract", target: "case-81" },
      { method: "track", event: "a" },
    ]);
    expect(result).toMatchObject({ sent: 2, failed: 2 });
    expect(fake.events.map((event) => event.event)).toEqual(["$retract", "$retract", "a"]);

    const down = fakeFetch({ status: 400 });
    const dropped = await new MiraConvex(DELIVER, { ...options, fetch: down.fetch }).deliver([
      { method: "retract", target: withdrawn },
      { method: "track", event: "a" },
    ]);
    expect(dropped).toMatchObject({ sent: 0, failed: 2 });
  });

  test("a disabled client checks the input and sends nothing", async () => {
    const fake = fakeFetch();
    const mira = new MiraConvex(DELIVER, { ...options, enabled: false, fetch: fake.fetch });
    const result = await mira.deliver([
      { method: "track", event: "a" },
      { method: "touchpoint", kind: "survey", userId: "u1" },
    ]);
    expect(result).toMatchObject({ sent: 0, failed: 1 });
    expect(fake.events).toEqual([]);
  });

  test("reports a missing key instead of throwing", async () => {
    const mira = new MiraConvex(DELIVER, { secretKey: "" });
    const result = await mira.deliver([{ method: "track", event: "x" }]);
    expect(result.failed).toBe(1);
    expect(result.errors[0]).toContain("MIRAFIVE_SECRET_KEY");
  });
});

describe("deletePerson", () => {
  test("erases through the node client and returns the proof", async () => {
    const proof = { request_id: "r1", deleted: { events: 1 }, revenue_kept: 0, completed_at: "x" };
    const calls: { url: string; method: string | undefined }[] = [];
    const fetch: Fetch = async (url, init) => {
      calls.push({ url, method: init.method });
      return Response.json(proof);
    };
    const mira = new MiraConvex(DELIVER, { ...options, fetch });
    expect(await mira.deletePerson("cust 1")).toEqual(proof);
    expect(calls).toEqual([
      { url: "https://ingest.example/v1/persons/cust%201", method: "DELETE" },
    ]);
  });

  test("throws a retryable MiraError for a busy ingest and a final one for a bad key", async () => {
    const busyError = await new MiraConvex(DELIVER, { ...options, fetch: busy })
      .deletePerson("u1", { maxRetries: 0 })
      .catch((error: unknown) => error);
    expect(busyError).toMatchObject({ name: "MiraError", code: "rate_limited", retryable: true });

    const refusedError = await new MiraConvex(DELIVER, { ...options, fetch: refused })
      .deletePerson("u1")
      .catch((error: unknown) => error);
    expect(refusedError).toMatchObject({ code: "config", status: 401, retryable: false });
  });
});
