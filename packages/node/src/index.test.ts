import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

import { validateEvent } from "@mirafive/protocol";
import ids from "@mirafive/protocol/fixtures/ids.json";

import { eventIdFor, Mira, MiraError, type Fetch } from "./index";

interface Sent {
  url: string;
  headers: Headers;
  body: { sent_at: string; stream?: string; seq?: number; events: Record<string, any>[] };
}

type Answer = number | "network" | Response;

/** A fake ingest: answers with the given statuses or responses in order, then 202. */
function fakeFetch(answers: Answer[] = [], onRequest?: () => void) {
  const sent: Sent[] = [];
  const fetch: Fetch = async (url, init) => {
    onRequest?.();
    const body: Sent["body"] = JSON.parse(typeof init.body === "string" ? init.body : "{}");
    sent.push({ url, headers: new Headers(init.headers), body });
    const answer = answers.shift() ?? 202;
    if (answer === "network") throw new TypeError("fetch failed");
    if (answer instanceof Response) return answer;
    return Response.json({ accepted: 1, duplicates: 0, rejected: [] }, { status: answer });
  };
  return { fetch, sent, events: () => sent.flatMap((request) => request.body.events) };
}

/** The `MiraError` a promise rejects with. */
async function rejection(promise: Promise<unknown>): Promise<MiraError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof MiraError)) throw new Error("expected a MiraError");
  return error;
}

// No waits between retries: full jitter with a random number of 0.
beforeEach(() => {
  spyOn(Math, "random").mockReturnValue(0);
});

afterEach(() => {
  mock.restore();
});

const options = { secretKey: "mira_sk_test_1", host: "https://ingest.example" };

describe("Mira (server)", () => {
  test("batches until flushAt, then sends with the secret key", async () => {
    const fake = fakeFetch();
    const mira = new Mira({ ...options, fetch: fake.fetch, flushAt: 3 });
    mira.track({ event: "a", userId: "u1" });
    mira.track({ event: "b", userId: "u1" });
    expect(fake.sent).toHaveLength(0);
    mira.track({ event: "c", userId: "u1" });
    await mira.flush();
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]?.url).toBe("https://ingest.example/v1/batch");
    expect(fake.sent[0]?.headers.get("authorization")).toBe("Bearer mira_sk_test_1");
    expect(fake.events().map((event) => event.event)).toEqual(["a", "b", "c"]);
    await mira.shutdown();
  });

  test("shutdown flushes what is waiting and refuses new events", async () => {
    const fake = fakeFetch();
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fake.fetch,
      onError: (error) => errors.push(error),
    });
    mira.track({ event: "last_one" });
    await mira.shutdown();
    expect(fake.events()).toHaveLength(1);
    mira.track({ event: "too_late" });
    expect(errors[0]?.message).toContain("shut down");
  });

  test("await using flushes at the end of the scope", async () => {
    const fake = fakeFetch();
    {
      await using mira = new Mira({ ...options, fetch: fake.fetch });
      mira.track({ event: "scoped" });
    }
    expect(fake.events().map((event) => event.event)).toEqual(["scoped"]);
  });

  test("retries with the same event ids, then leaves it after maxRetries", async () => {
    const fake = fakeFetch([503, "network", 429]);
    const mira = new Mira({ ...options, fetch: fake.fetch });
    mira.track({ event: "retry_me" });
    await mira.flush();
    expect(fake.sent).toHaveLength(4);
    expect(new Set(fake.sent.map((request) => request.body.events[0]?.event_id)).size).toBe(1);

    const failing = fakeFetch([500, 500, 500]);
    const errors: MiraError[] = [];
    const strict = new Mira({
      ...options,
      fetch: failing.fetch,
      maxRetries: 2,
      onError: (error) => errors.push(error),
    });
    strict.track({ event: "kept" });
    await strict.flush();
    expect(failing.sent).toHaveLength(3);
    expect(errors[0]?.eventIds).toHaveLength(1);
    expect(strict.pending).toBe(1);
  });

  test("numbers batches per client, and a retry keeps its number and its events", async () => {
    const fake = fakeFetch([503, 400]);
    const mira = new Mira({ ...options, fetch: fake.fetch, flushAt: 2, onError: () => {} });
    for (const event of ["a", "b", "c", "d", "e"]) mira.track({ event });
    await mira.shutdown();
    expect(
      fake.sent.map((request) => ({
        seq: request.body.seq,
        events: request.body.events.map((event) => event.event),
      })),
    ).toEqual([
      { seq: 1, events: ["a", "b"] },
      { seq: 1, events: ["a", "b"] },
      // Dropped for good (400): the number stays used, so the ingest sees the gap.
      { seq: 2, events: ["c", "d"] },
      { seq: 3, events: ["e"] },
    ]);
    const streams = new Set(fake.sent.map((request) => request.body.stream));
    expect(streams.size).toBe(1);
    const [stream] = streams;
    expect(stream).toMatch(/^[0-9a-f-]{36}$/);

    const other = fakeFetch();
    const second = new Mira({ ...options, fetch: other.fetch });
    second.track({ event: "x" });
    await second.shutdown();
    expect(other.sent[0]?.body).toMatchObject({ seq: 1 });
    expect(other.sent[0]?.body.stream).not.toBe(stream);
  });

  test("a final 4xx is not retried", async () => {
    const fake = fakeFetch([401]);
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fake.fetch,
      onError: (error) => errors.push(error),
    });
    mira.track({ event: "bad_key" });
    await mira.flush();
    expect(fake.sent).toHaveLength(1);
    expect(errors[0]?.status).toBe(401);
  });

  test("revenue sends $revenue with minor units, upper-case currency and entry id", async () => {
    const fake = fakeFetch();
    const mira = new Mira({ ...options, fetch: fake.fetch });
    const eventId = await eventIdFor("order:42:paid");
    mira.revenue({
      userId: "u1",
      amount: 1999,
      currency: "eur",
      entryId: "stripe:in_123",
      eventId,
      timestamp: "2026-01-15T10:00:00Z",
      properties: { plan: "pro" },
    });
    await mira.shutdown();
    const [event] = fake.events();
    expect(event).toMatchObject({
      event_id: eventId,
      type: "track",
      event: "$revenue",
      user_id: "u1",
      timestamp: "2026-01-15T10:00:00.000Z",
      revenue: { amount: 1999, currency: "EUR", entry_id: "stripe:in_123" },
      properties: { plan: "pro" },
      consent: "not_applicable",
    });
    // The payload passes the ingest's own schema.
    expect(validateEvent(event)).toEqual([]);
  });

  test("touchpoint sends $touchpoint with its fields as properties, in the wire schema", async () => {
    const fake = fakeFetch();
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fake.fetch,
      onError: (error) => errors.push(error),
    });
    const eventId = await eventIdFor("survey:r_77");
    mira.touchpoint({
      kind: "survey",
      userId: "u1",
      source: "podcast",
      answer: "The Elternzeit podcast",
      eventId,
      properties: { question: "how_did_you_hear" },
    });
    mira.touchpoint({ kind: "code", userId: "u1", channel: "affiliate", code: "ANNA10", adId: "" });
    // Refused before sending: no channel or source, no person, an unknown kind.
    mira.touchpoint({ kind: "offline", userId: "u1" });
    mira.touchpoint({ kind: "offline", source: "trade_fair" });
    // @ts-expect-error: an unknown kind, as plain JavaScript may send it
    mira.touchpoint({ kind: "billboard", userId: "u1", source: "x" });
    await mira.shutdown();
    expect(errors.map((error) => error.message)).toEqual([
      "MIRA FIVE: touchpoint: a channel or a source is required",
      "MIRA FIVE: touchpoint: a userId or an anonymousId is required",
      "MIRA FIVE: touchpoint: kind must be one of survey, offline, code, custom",
    ]);
    const [survey, code] = fake.events();
    expect(survey).toMatchObject({
      event_id: eventId,
      type: "track",
      event: "$touchpoint",
      user_id: "u1",
      properties: {
        kind: "survey",
        source: "podcast",
        answer: "The Elternzeit podcast",
        question: "how_did_you_hear",
      },
    });
    expect(code?.properties).toEqual({ kind: "code", channel: "affiliate", code: "ANNA10" });
    expect(validateEvent(survey)).toEqual([]);
    expect(validateEvent(code)).toEqual([]);
  });

  test("retract sends $retract with the withdrawn id and an optional reason, in the wire schema", async () => {
    const fake = fakeFetch();
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fake.fetch,
      onError: (error) => errors.push(error),
    });
    const withdrawn = await eventIdFor("lead:81");
    mira.retract(withdrawn);
    mira.retract(withdrawn.toUpperCase(), "spam");
    // A withdrawal names an event, not a person: the scope's values stay off it.
    mira
      .with({ userId: "u1", consent: { analytics: true }, context: { ip: "203.0.113.9" } })
      .retract(withdrawn, "duplicate");
    // Refused before sending: not a UUID, an unknown reason.
    mira.retract("case-81");
    // @ts-expect-error: an unknown reason, as plain JavaScript may send it
    mira.retract(withdrawn, "merged");
    await mira.shutdown();
    expect(errors.map((error) => error.message)).toEqual([
      "MIRA FIVE: retract: eventId must be the UUID of the event to withdraw",
      "MIRA FIVE: retract: reason must be one of duplicate, spam, test, other",
    ]);
    expect(errors.every((error) => error.code === "invalid_input" && !error.eventIds.length)).toBe(
      true,
    );
    const [plain, spam, scoped, ...rest] = fake.events();
    expect(rest).toEqual([]);
    expect(plain).toMatchObject({
      type: "track",
      event: "$retract",
      properties: { event_id: withdrawn },
      consent: "not_applicable",
    });
    expect(plain?.properties).toEqual({ event_id: withdrawn });
    expect(plain?.event_id).not.toBe(withdrawn);
    expect(spam?.properties).toEqual({ event_id: withdrawn, reason: "spam" });
    expect(scoped?.properties).toEqual({ event_id: withdrawn, reason: "duplicate" });
    expect(scoped?.user_id).toBeUndefined();
    expect(scoped?.consent).toBe("not_applicable");
    expect(scoped?.context).toEqual(plain?.context);
    for (const event of [plain, spam, scoped]) expect(validateEvent(event)).toEqual([]);
  });

  test("revenue sends subscription payments and refunds in the wire format, without the deprecated fee", async () => {
    const fake = fakeFetch();
    const mira = new Mira({ ...options, fetch: fake.fetch });
    mira.revenue({
      userId: "u1",
      amount: 999,
      currency: "EUR",
      entryId: "revenuecat:txn_1",
      fee: 150,
      tax: 160,
      product: "premium_monthly",
      subscription: { id: "sub_1", intervalCount: 1, periodStart: "2026-11-01T10:00:00Z" },
    });
    mira.revenue({
      userId: "u1",
      amount: -999,
      currency: "EUR",
      entryKind: "refund",
      entryId: "revenuecat:txn_1:refund",
      refundOf: "revenuecat:txn_1",
    });
    await mira.shutdown();
    const [payment, refund] = fake.events();
    expect(payment?.revenue).toEqual({
      amount: 999,
      currency: "EUR",
      entry_id: "revenuecat:txn_1",
      tax: 160,
      product: "premium_monthly",
      subscription: { id: "sub_1", interval_count: 1, period_start: "2026-11-01T10:00:00.000Z" },
    });
    expect(refund?.revenue).toMatchObject({ kind: "refund", refund_of: "revenuecat:txn_1" });
    for (const event of [payment, refund]) expect(validateEvent(event)).toEqual([]);
  });

  test("a refused event names the eventId it was given", async () => {
    const errors: MiraError[] = [];
    const mira = new Mira({ ...options, fetch: fakeFetch().fetch, onError: (e) => errors.push(e) });
    const eventId = await eventIdFor("order:7:paid");
    mira.revenue({ amount: 1.5, currency: "EUR", eventId });
    mira.revenue({ amount: 1.5, currency: "EUR" });
    expect(errors.map((error) => error.eventIds)).toEqual([[eventId], []]);
  });

  test("invalid input goes to onError, never throws", () => {
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fakeFetch().fetch,
      onError: (error) => errors.push(error),
    });
    expect(() => mira.revenue({ amount: 19.99, currency: "EUR" })).not.toThrow();
    expect(() => mira.track({ event: "$pageview" })).not.toThrow();
    expect(() => mira.track({ event: "x", timestamp: "not a date" })).not.toThrow();
    expect(() => mira.track({ event: "x", eventId: "nope" })).not.toThrow();
    expect(() => mira.identify({ userId: "" })).not.toThrow();
    expect(() =>
      mira.revenue({ amount: 100, currency: "EUR", subscription: { id: "" } }),
    ).not.toThrow();
    expect(errors).toHaveLength(6);
  });

  test("identify and track pass the wire schema, with context and consent", async () => {
    const fake = fakeFetch();
    const mira = new Mira({ ...options, fetch: fake.fetch });
    mira.identify({
      userId: "u1",
      anonymousId: "a1",
      traits: { email: "a@example.com", plan: { name: "pro" } },
    });
    mira.track({
      event: "signed_up",
      userId: "u1",
      consent: { analytics: true, marketing: false },
      context: {
        ip: "203.0.113.9",
        userAgent: "Mozilla/5.0",
        page: { url: "https://app.example/signup" },
      },
    });
    await mira.shutdown();
    const [identify, track] = fake.events();
    expect(identify?.traits).toEqual({ email: "a@example.com", "plan.name": "pro" });
    expect(track?.context).toMatchObject({ ip: "203.0.113.9", user_agent: "Mozilla/5.0" });
    expect(track?.consent).toEqual({ analytics: "granted", marketing: "denied" });
    for (const event of fake.events()) expect(validateEvent(event)).toEqual([]);
  });

  test("group sends $group with the group id and traits", async () => {
    const fake = fakeFetch();
    const mira = new Mira({ ...options, fetch: fake.fetch });
    mira.group({ groupId: "acme", userId: "u1", traits: { name: "Acme GmbH", seats: 12 } });
    await mira.shutdown();
    const [event] = fake.events();
    expect(event).toMatchObject({
      type: "group",
      event: "$group",
      group_id: "acme",
      user_id: "u1",
      traits: { name: "Acme GmbH", seats: 12 },
    });
    expect(validateEvent(event)).toEqual([]);
  });

  test("group without a groupId goes to onError", () => {
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fakeFetch().fetch,
      onError: (error) => errors.push(error),
    });
    mira.group({ groupId: "" });
    expect(errors[0]?.message).toContain("groupId");
  });

  test("identify sends external ids and drops empty, unknown and overlong ones", async () => {
    const fake = fakeFetch();
    const mira = new Mira({ ...options, fetch: fake.fetch });
    mira.identify({
      userId: "u1",
      externalIds: {
        stripe_customer: "cus_123",
        revenuecat_app_user: "",
        shopify_customer: "x".repeat(201),
        // Not a known type: a caller without TypeScript could pass anything.
        ...JSON.parse('{ "hubspot_contact": "1" }'),
      },
    });
    mira.identify({ userId: "u2", externalIds: { shopware_customer: "  " } });
    await mira.shutdown();
    const [first, second] = fake.events();
    expect(first?.external_ids).toEqual({ stripe_customer: "cus_123" });
    expect(second?.external_ids).toBeUndefined();
    for (const event of fake.events()) expect(validateEvent(event)).toEqual([]);
  });

  test("context passes app, locale, time zone and location through", async () => {
    const fake = fakeFetch();
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fake.fetch,
      onError: (error) => errors.push(error),
    });
    const context = {
      app: { name: "Diese Automaten", version: "2.4.0", build: "412" },
      locale: "de-DE",
      timezone: "Europe/Berlin",
      location: { latitude: 52.520_008, longitude: 13.404_954 },
    };
    mira.track({ event: "nearby_searched", consent: { analytics: true }, context });
    mira.track({ event: "bad_location", context: { location: { latitude: 91, longitude: 0 } } });
    await mira.shutdown();
    const [good, bad] = fake.events();
    expect(good?.context).toMatchObject(context);
    // A bad location is dropped and reported; the event itself still goes out.
    expect(bad?.event).toBe("bad_location");
    expect(bad?.context.location).toBeUndefined();
    expect(errors[0]?.message).toContain("location");
    for (const event of fake.events()) expect(validateEvent(event)).toEqual([]);
  });

  test("eventIdFor is stable and a valid UUID", async () => {
    const first = await eventIdFor("order:1");
    expect(first).toBe(await eventIdFor("order:1"));
    expect(first).not.toBe(await eventIdFor("order:2"));
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

/** A fake ingest for `DELETE /v1/persons/:userId`: answers with the given responses in order. */
function fakeErase(answers: (Response | "network")[]) {
  const sent: { url: string; method: string; headers: Headers }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init.method ?? "GET", headers: new Headers(init.headers) });
    const answer = answers.shift() ?? Response.json({ error: "none_left" }, { status: 500 });
    if (answer === "network") throw new TypeError("fetch failed");
    return answer;
  };
  return { fetch, sent };
}

const proof = {
  request_id: "0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b7c",
  deleted: { events: 2, persons: 1 },
  revenue_kept: 0,
  completed_at: "2026-11-10T12:00:00.000Z",
};

describe("deletePerson", () => {
  test("sends DELETE with the secret key and the encoded user id, and returns the proof", async () => {
    const fake = fakeErase([Response.json(proof)]);
    const mira = new Mira({ ...options, fetch: fake.fetch });
    expect(await mira.deletePerson(" a/b@c.de ")).toEqual(proof);
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]?.url).toBe("https://ingest.example/v1/persons/%20a%2Fb%40c.de%20");
    expect(fake.sent[0]?.method).toBe("DELETE");
    expect(fake.sent[0]?.headers.get("authorization")).toBe("Bearer mira_sk_test_1");
  });

  test("retries a busy or failing ingest, then succeeds", async () => {
    const fake = fakeErase([
      "network",
      Response.json({ error: "erasure_failed" }, { status: 503, headers: { "retry-after": "0" } }),
      Response.json(proof),
    ]);
    const mira = new Mira({ ...options, fetch: fake.fetch });
    expect((await mira.deletePerson("u1")).request_id).toBe(proof.request_id);
    expect(fake.sent).toHaveLength(3);
  });

  test("throws a retryable error once the retries are used up", async () => {
    const fake = fakeErase([
      Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": "0" } }),
    ]);
    const mira = new Mira({ ...options, fetch: fake.fetch });
    const error = await rejection(mira.deletePerson("u1", { maxRetries: 0 }));
    expect(error).toMatchObject({ name: "MiraError", code: "rate_limited", status: 429 });
    expect(error.retryable).toBe(true);
  });

  test("maps a refused key and a refused id to errors that do not retry", async () => {
    for (const [status, error, code] of [
      [401, "unknown_key", "config"],
      [403, "secret_key_required", "config"],
      [400, "invalid_user_id", "invalid_input"],
    ] as const) {
      const fake = fakeErase([Response.json({ error }, { status })]);
      const mira = new Mira({ ...options, fetch: fake.fetch });
      const thrown = await rejection(mira.deletePerson("u1"));
      expect(thrown).toMatchObject({ code, status });
      expect(thrown.message).toContain(error);
      expect(thrown.retryable).toBe(false);
      expect(fake.sent).toHaveLength(1);
    }
  });

  test("keeps the user id out of error messages", async () => {
    const secret = "ada@example.com";
    const fake = fakeErase(["network", Response.json({ ok: true })]);
    const mira = new Mira({ ...options, fetch: fake.fetch });
    const error = await rejection(mira.deletePerson(secret, { maxRetries: 1 }));
    expect(error.message).not.toContain(secret);
    expect(error.message).not.toContain(encodeURIComponent(secret));
  });

  test("an answer that is not a MIRA FIVE proof is an error, not a success", async () => {
    const fake = fakeErase([Response.json({ ok: true }), Response.json({ ok: true })]);
    const mira = new Mira({ ...options, fetch: fake.fetch });
    const error = await rejection(mira.deletePerson("u1", { maxRetries: 1 }));
    expect(error.code).toBe("unavailable");
  });

  test("refuses a bad id, a public key and a disabled client without calling the ingest", async () => {
    const fake = fakeErase([]);
    const mira = new Mira({ ...options, fetch: fake.fetch });
    for (const id of ["", ".", "..", "x".repeat(201)]) {
      expect((await rejection(mira.deletePerson(id))).code).toBe("invalid_input");
    }
    const errors: MiraError[] = [];
    const pub = new Mira({
      ...options,
      secretKey: "mira_pk_test_1",
      fetch: fake.fetch,
      onError: (e) => errors.push(e),
    });
    expect((await rejection(pub.deletePerson("u1"))).code).toBe("config");
    const off = new Mira({ ...options, enabled: false, fetch: fake.fetch });
    expect((await rejection(off.deletePerson("u1"))).code).toBe("config");
    expect(fake.sent).toHaveLength(0);
  });
});

/** A clock the tests move by hand: the deadline and the breaker read `Date.now`. */
function fixedClock(start = Date.parse("2026-11-30T12:00:00Z")) {
  let now = start;
  spyOn(Date, "now").mockImplementation(() => now);
  return {
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("delivery limits", () => {
  test("options that are not finite numbers fall back to the defaults", async () => {
    const fake = fakeFetch(["network"]);
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fake.fetch,
      flushAt: Number.NaN,
      maxRetries: Number.NaN,
      timeoutMs: -1,
      flushIntervalMs: Number.POSITIVE_INFINITY,
      flushDeadlineMs: Number.NaN,
      onError: (error) => errors.push(error),
    });
    for (const event of ["a", "b", "c"]) mira.track({ event });
    await mira.shutdown();
    // One batch (flushAt 50), retried once after the network error (maxRetries 5).
    expect(fake.sent.map((request) => request.body.events.length)).toEqual([3, 3]);
    expect(errors).toEqual([]);
  });

  test("a Retry-After longer than maxRetryAfterMs is not waited for, in seconds or as a date", async () => {
    fixedClock();
    const date = new Date(Date.now() + 3_600_000).toUTCString();
    for (const header of ["3600", date]) {
      const fake = fakeFetch([
        Response.json({}, { status: 503, headers: { "retry-after": header } }),
      ]);
      const errors: MiraError[] = [];
      const mira = new Mira({ ...options, fetch: fake.fetch, onError: (e) => errors.push(e) });
      mira.track({ event: "x" });
      await mira.flush();
      expect(fake.sent).toHaveLength(1);
      expect(errors.map((error) => error.message)).toEqual([
        "MIRA FIVE: not delivered after 1 attempt: the ingest asked to wait 3600 s; 1 event kept for a later try",
      ]);
    }

    const erase = fakeFetch([
      Response.json({ error: "rate_limited" }, { status: 429, headers: { "retry-after": date } }),
    ]);
    const mira = new Mira({ ...options, fetch: erase.fetch });
    const error = await rejection(mira.deletePerson("u1"));
    expect(error).toMatchObject({ code: "rate_limited", retryable: true });
    expect(erase.sent).toHaveLength(1);
  });

  test("a batch that fails opens the breaker: it waits with the rest, and goes first once it closes", async () => {
    const clock = fixedClock();
    const fake = fakeFetch(["network"]);
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fake.fetch,
      flushAt: 1,
      maxRetries: 0,
      onError: (error) => errors.push(error),
    });
    mira.track({ event: "fails" });
    mira.track({ event: "waits" });
    await mira.flush();
    expect(fake.sent.map((request) => request.body.events[0]?.event)).toEqual(["fails"]);
    expect(errors.map((error) => error.code)).toEqual(["unavailable"]);

    mira.track({ event: "also_waits" });
    await mira.flush();
    expect(fake.sent).toHaveLength(1);

    clock.advance(30_000);
    await mira.flush();
    expect(fake.events().map((event) => event.event)).toEqual([
      "fails",
      "fails",
      "waits",
      "also_waits",
    ]);
    await mira.shutdown();
  });

  test("shutdown tries once more, and reports what the breaker kept back", async () => {
    fixedClock();
    const fake = fakeFetch(["network", "network"]);
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fake.fetch,
      flushAt: 1,
      maxRetries: 0,
      onError: (error) => errors.push(error),
    });
    mira.track({ event: "lost" });
    mira.track({ event: "kept_back" });
    await mira.flush();
    await mira.shutdown();
    expect(fake.sent).toHaveLength(2);
    expect(errors.map((error) => [error.code, error.eventIds.length])).toEqual([
      ["unavailable", 1],
      ["unavailable", 1],
      ["dropped", 2],
    ]);
  });

  test("the flush deadline ends the retries of a failing batch", async () => {
    const clock = fixedClock();
    // Every attempt takes 20 s; the deadline is 30 s.
    const fake = fakeFetch([503, 503, 503], () => clock.advance(20_000));
    const errors: MiraError[] = [];
    const mira = new Mira({ ...options, fetch: fake.fetch, onError: (e) => errors.push(e) });
    mira.track({ event: "slow" });
    await mira.flush();
    expect(fake.sent).toHaveLength(2);
    expect(errors[0]?.message).toBe(
      "MIRA FIVE: not delivered after 2 attempts: the flush deadline passed; 1 event kept for a later try",
    );
  });

  test("a healthy batch is never dropped for the deadline", async () => {
    const clock = fixedClock();
    // Every request takes longer than a whole flush may: each flush still sends one batch.
    const fake = fakeFetch([], () => clock.advance(20_000));
    const errors: MiraError[] = [];
    const mira = new Mira({
      ...options,
      fetch: fake.fetch,
      flushAt: 1,
      flushDeadlineMs: 10_000,
      onError: (error) => errors.push(error),
    });
    for (const event of ["a", "b", "c"]) mira.track({ event });
    await mira.shutdown();
    expect(fake.events().map((event) => event.event)).toEqual(["a", "b", "c"]);
    expect(errors).toEqual([]);
  });

  test("the global fetch is looked up when sending, not when the client is made", async () => {
    const mira = new Mira(options);
    const fake = fakeFetch();
    const original = globalThis.fetch;
    Reflect.set(globalThis, "fetch", fake.fetch);
    try {
      mira.track({ event: "late_fetch" });
      await mira.shutdown();
    } finally {
      Reflect.set(globalThis, "fetch", original);
    }
    expect(fake.events().map((event) => event.event)).toEqual(["late_fetch"]);
  });
});

describe("wire limits", () => {
  test("ids are never cut: one over 200 characters refuses the event", async () => {
    const fake = fakeFetch();
    const errors: MiraError[] = [];
    const mira = new Mira({ ...options, fetch: fake.fetch, onError: (e) => errors.push(e) });
    for (const { value } of ids.ids) mira.track({ event: "x", userId: value });
    mira.group({ groupId: "g".repeat(201) });
    mira.track({ event: "x", anonymousId: "a".repeat(201) });
    mira.revenue({ amount: 1, currency: "EUR", entryId: "e".repeat(201) });
    mira.revenue({ amount: 1, currency: "EUR", subscription: { id: "s".repeat(201) } });
    // Plain JavaScript may pass a number, as it always could.
    mira.track({ event: "x", userId: JSON.parse("42") });
    await mira.shutdown();
    expect(fake.events().map((event) => event.user_id)).toEqual([
      ...ids.ids.filter((item) => item.accepted).map((item) => item.value),
      "42",
    ]);
    expect(errors).toHaveLength(ids.ids.filter((item) => !item.accepted).length + 4);
    expect(errors.every((error) => error.code === "invalid_input")).toBe(true);
  });

  test("deletePerson follows the shared id rules", async () => {
    for (const item of ids.deletePerson) {
      const fake = fakeFetch([
        Response.json({ request_id: "r", deleted: {}, revenue_kept: 0, completed_at: "x" }),
      ]);
      const mira = new Mira({ ...options, fetch: fake.fetch });
      const outcome = await mira.deletePerson(item.userId).then(
        () => "accepted",
        (error: unknown) => (error instanceof MiraError ? error.code : "other"),
      );
      expect({ name: item.name, outcome }).toEqual({
        name: item.name,
        outcome: item.accepted ? "accepted" : "invalid_input",
      });
      if (item.path) expect(fake.sent[0]?.url).toBe(`https://ingest.example${item.path}`);
    }
  });

  test("amounts, entry kinds and subscriptions outside the wire's limits are refused", () => {
    const errors: MiraError[] = [];
    const mira = new Mira({ ...options, fetch: fakeFetch().fetch, onError: (e) => errors.push(e) });
    mira.revenue({ amount: 1e15 + 1, currency: "EUR" });
    mira.revenue({ amount: 1, currency: "EUR", entryKind: JSON.parse('"gift"') });
    mira.revenue({ amount: 1, currency: "EUR", subscription: { id: "s", intervalCount: 0 } });
    mira.revenue({
      amount: 1,
      currency: "EUR",
      subscription: { id: "s", interval: JSON.parse('"decade"') },
    });
    mira.track({ event: "line\nbreak" });
    expect(errors.map((error) => error.message)).toEqual([
      "MIRA FIVE: revenue: amount must be an integer in minor units (1999 for 19.99), at most 10^15 either way",
      "MIRA FIVE: revenue: entryKind must be one of charge, subscription_payment, refund, dispute, dispute_won",
      "MIRA FIVE: revenue: subscription.intervalCount must be an integer from 1 to 36",
      "MIRA FIVE: revenue: subscription.interval must be one of day, week, month, year",
      "MIRA FIVE: track: event names have at most 120 characters and no control characters",
    ]);
  });

  test("context strings are cut to the wire's limits, and an overlong IP is dropped", async () => {
    const fake = fakeFetch();
    const errors: MiraError[] = [];
    const mira = new Mira({ ...options, fetch: fake.fetch, onError: (e) => errors.push(e) });
    mira.track({
      event: "x",
      context: {
        ip: "1".repeat(46),
        userAgent: "u".repeat(2000),
        page: { url: "https://a.example/".padEnd(5000, "p"), title: "t".repeat(3000) },
        app: { name: "n".repeat(3000), namespace: "com.example.app" },
        locale: "l".repeat(40),
        timezone: "z".repeat(70),
      },
    });
    await mira.shutdown();
    const [event] = fake.events();
    expect(validateEvent(event)).toEqual([]);
    expect(event?.context).toMatchObject({
      user_agent: "u".repeat(1024),
      app: { name: "n".repeat(2048), namespace: "com.example.app" },
      locale: "l".repeat(35),
      timezone: "z".repeat(64),
    });
    expect(event?.context.page.url).toHaveLength(4096);
    expect(event?.context.ip).toBeUndefined();
    expect(errors.map((error) => error.message)).toEqual([
      "MIRA FIVE: report_exported: context.ip dropped (at most 45 characters)".replace(
        "report_exported",
        "x",
      ),
    ]);
  });

  test("a touchpoint's own fields always fit within the 64 properties", async () => {
    const fake = fakeFetch();
    const mira = new Mira({ ...options, fetch: fake.fetch });
    const many = Object.fromEntries(Array.from({ length: 70 }, (_, index) => [`k${index}`, index]));
    mira.touchpoint({
      kind: "offline",
      userId: "u1",
      source: `  ${"s".repeat(250)}  `,
      medium: "fair",
      campaign: "   ",
      code: "C1",
      properties: many,
    });
    await mira.shutdown();
    const [event] = fake.events();
    expect(Object.keys(event?.properties ?? {})).toHaveLength(64);
    expect(event?.properties).toMatchObject({
      kind: "offline",
      source: "s".repeat(200),
      medium: "fair",
      code: "C1",
    });
    expect(event?.properties).not.toHaveProperty("campaign");
    expect(validateEvent(event)).toEqual([]);
  });
});

describe("order details and custom ids", () => {
  test("revenue sends the order's tax, shipping, discount and lines", async () => {
    const fake = fakeFetch();
    const mira = new Mira({ ...options, fetch: fake.fetch });
    mira.revenue({
      userId: "u1",
      amount: 4900,
      currency: "EUR",
      tax: 782,
      shipping: 490,
      discount: 500,
      items: [
        { product: " SKU-LIFETIME ", variant: "", quantity: 2, price: 2455 },
        { product: "SKU-CARD", price: 0 },
      ],
    });
    await mira.shutdown();
    const [event] = fake.events();
    expect(event?.revenue).toEqual({
      amount: 4900,
      currency: "EUR",
      tax: 782,
      shipping: 490,
      discount: 500,
      items: [
        { product: "SKU-LIFETIME", quantity: 2, price: 2455 },
        { product: "SKU-CARD", price: 0 },
      ],
    });
    expect(validateEvent(event)).toEqual([]);
  });

  test("a broken order detail is reported and the money is sent without the order", async () => {
    const fake = fakeFetch();
    const errors: MiraError[] = [];
    const mira = new Mira({ ...options, fetch: fake.fetch, onError: (e) => errors.push(e) });
    mira.revenue({
      amount: 4900,
      currency: "EUR",
      tax: 782,
      items: [{ product: "SKU", quantity: 0, price: 100 }],
    });
    await mira.shutdown();
    expect(fake.events()[0]?.revenue).toEqual({ amount: 4900, currency: "EUR" });
    expect(errors.map((error) => error.message)).toEqual([
      "MIRA FIVE: revenue: items.0.quantity must be an integer from 1 to 1000000; the order details were dropped, the revenue is sent",
    ]);
  });

  test("identify sends custom external ids and reports the ones it drops", async () => {
    const fake = fakeFetch();
    const errors: MiraError[] = [];
    const mira = new Mira({ ...options, fetch: fake.fetch, onError: (e) => errors.push(e) });
    mira.identify({
      userId: "u1",
      externalIds: {
        stripe_customer: "cus_1",
        "custom:hubspot": " 12345 ",
        "custom:HubSpot": "1",
        ...JSON.parse('{ "custom:crm": 7 }'),
      },
    });
    await mira.shutdown();
    const [event] = fake.events();
    expect(event?.external_ids).toEqual({ stripe_customer: "cus_1", "custom:hubspot": " 12345 " });
    expect(validateEvent(event)).toEqual([]);
    expect(errors.map((error) => error.message.slice(0, 46))).toEqual([
      "MIRA FIVE: identify: external id custom:HubSpo",
      "MIRA FIVE: identify: external id custom:crm dr",
    ]);
  });
});

describe("with()", () => {
  test("fills in its values, lets each call win, and shares the queue", async () => {
    const fake = fakeFetch();
    const mira = new Mira({ ...options, fetch: fake.fetch });
    const request = mira.with({
      userId: "u1",
      consent: { analytics: true },
      context: { ip: "203.0.113.9", locale: "de-DE" },
    });
    request.track({ event: "scoped" });
    request.track({ event: "own", userId: "u2", context: { locale: "en-GB" } });
    request.with({ anonymousId: "a1" }).touchpoint({ kind: "survey", source: "podcast" });
    mira.track({ event: "unscoped" });
    await mira.shutdown();
    expect(fake.sent).toHaveLength(1);
    const [scoped, own, touchpoint, unscoped] = fake.events();
    expect(scoped).toMatchObject({
      user_id: "u1",
      consent: { analytics: "granted" },
      context: { ip: "203.0.113.9", locale: "de-DE" },
    });
    expect(own).toMatchObject({ user_id: "u2", context: { ip: "203.0.113.9", locale: "en-GB" } });
    expect(touchpoint).toMatchObject({ user_id: "u1", anonymous_id: "a1" });
    expect(unscoped?.user_id).toBeUndefined();
    expect(unscoped?.consent).toBe("not_applicable");
  });

  test("a scope is shut down with its client", async () => {
    const errors: MiraError[] = [];
    const mira = new Mira({ ...options, fetch: fakeFetch().fetch, onError: (e) => errors.push(e) });
    const scope = mira.with({ userId: "u1" });
    await mira.shutdown();
    scope.track({ event: "late" });
    expect(errors.map((error) => error.code)).toEqual(["shut_down"]);
  });
});

test("typed events take $non_interaction", () => {
  const mira = new Mira<{ synced: undefined; exported: { format: "csv" | "pdf" } }>({
    ...options,
    enabled: false,
  });
  mira.track({ event: "synced", properties: { $non_interaction: true } });
  mira.track({ event: "exported", properties: { format: "csv", $non_interaction: true } });
  // @ts-expect-error: not a format
  mira.track({ event: "exported", properties: { format: "doc" } });
});
