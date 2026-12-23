/**
 * What leaves the browser and what stays: a beacon gets no answer, so nothing it took counts as
 * delivered; and no request is larger than what survives the page.
 */
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { createMira, type MiraOptions } from "./mira";
import { fakeHost, tick, type FakeHost, type SentRequest } from "./test/fake-host";

const base: MiraOptions = {
  key: "mira_pk_test",
  host: "https://ingest.example",
  autocapture: false,
};
const granted: MiraOptions = { ...base, consent: { analytics: true } };
const denied: MiraOptions = { ...base, consent: { analytics: false } };

afterEach(() => {
  mock.restore();
});

const names = (requests: SentRequest[]) =>
  requests.map((request) => request.body.events.map((event) => event.event));
const stored = (fake: FakeHost): string[] =>
  JSON.parse(fake.storage.data.get("mira_q") ?? "[]").map(
    (event: { event: string }) => event.event,
  );
const size = (request: SentRequest) =>
  new TextEncoder().encode(JSON.stringify(request.body)).length;

describe("what a beacon took is not delivered yet", () => {
  test("with consent it stays stored, and the next page sends it with the same ids", async () => {
    const fake = fakeHost();
    const mira = createMira(granted, fake.host);
    mira.track("offline_1");
    mira.track("offline_2");
    // Offline, `sendBeacon` still says true: it only means "queued".
    fake.host.dispatchEvent(new Event("pagehide"));
    expect(names(fake.beacons)).toEqual([["offline_1", "offline_2"]]);
    expect(stored(fake)).toEqual(["offline_1", "offline_2"]);

    const next = fakeHost({ storage: fake.storage });
    const later = createMira(granted, next.host);
    later.track("next_page");
    await later.flush();
    expect(names(next.requests)).toEqual([["offline_1", "offline_2", "next_page"]]);
    expect(next.events().slice(0, 2)).toEqual(fake.beacons[0]?.body.events ?? []);
    // Answered: nothing is left on the device.
    await tick(600);
    expect(fake.storage.data.has("mira_q")).toBe(false);
  });

  test("a page that lives on sends it again when it is shown, once", async () => {
    const fake = fakeHost();
    const mira = createMira(denied, fake.host);
    mira.track("before");
    fake.visibility("hidden");
    fake.host.dispatchEvent(new Event("pagehide"));
    expect(names(fake.beacons)).toEqual([["before"]]);
    // In the background it is not repeated with every flush.
    mira.track("in_the_background");
    await mira.flush();
    expect(names(fake.requests)).toEqual([["in_the_background"]]);

    fake.visibility("visible");
    mira.track("back");
    await mira.flush();
    await mira.flush();
    expect(names(fake.requests)).toEqual([["in_the_background"], ["before", "back"]]);
    expect(fake.requests[1]?.body.events[0]?.event_id).toBe(
      fake.beacons[0]?.body.events[0]?.event_id,
    );
    expect(fake.storageReads()).toBe(0);
  });

  test("shown again with nothing new to say, it still goes", async () => {
    const fake = fakeHost();
    const mira = createMira(denied, fake.host);
    mira.track("before");
    fake.visibility("hidden");
    fake.visibility("visible");
    await tick(2_100);
    expect(names(fake.requests)).toEqual([["before"]]);
    mira.destroy();
  });

  test("an ingest that failed before the page was left loses nothing stored with consent", async () => {
    const fake = fakeHost();
    fake.responses.push(503);
    const mira = createMira(granted, fake.host);
    mira.track("signup_started");
    await mira.flush();
    fake.host.dispatchEvent(new Event("pagehide"));
    expect(names(fake.beacons)).toEqual([["signup_started"]]);
    expect(stored(fake)).toEqual(["signup_started"]);
  });

  test("a consent withdrawn afterwards takes it from the device", () => {
    const fake = fakeHost();
    const mira = createMira(granted, fake.host);
    mira.track("before");
    fake.visibility("hidden");
    expect(stored(fake)).toEqual(["before"]);
    mira.consent({ analytics: false });
    expect(fake.storage.data.size).toBe(0);
  });

  test("what waits is bounded, however often an offline tab is hidden", () => {
    const fake = fakeHost();
    const mira = createMira(granted, fake.host);
    for (let round = 0; round < 4; round += 1) {
      for (let index = 0; index < 400; index += 1) mira.track(`r${round}`, { index });
      fake.visibility("hidden");
    }
    const kept = stored(fake);
    expect(kept).toHaveLength(1_000);
    // The newest stay.
    expect(kept.filter((name) => name === "r3")).toHaveLength(400);
  });

  test("what is older than a day is given up", async () => {
    let now = Date.now() - 48 * 3_600_000;
    spyOn(Date, "now").mockImplementation(() => now);
    const fake = fakeHost();
    const mira = createMira({ ...denied }, fake.host);
    // The event's own time is the real clock's here, so the clock moves past it.
    mira.track("old");
    fake.visibility("hidden");
    now = Date.now() + 80 * 3_600_000;
    fake.visibility("visible");
    await mira.flush();
    expect(fake.requests).toHaveLength(0);
  });
});

describe("no request is too large", () => {
  test("large events are split so that every batch survives the page", async () => {
    const fake = fakeHost();
    const mira = createMira(denied, fake.host);
    // 40 events of about 13 kB: 520 kB in one batch, which the ingest refuses whole.
    const properties = Object.fromEntries(
      Array.from({ length: 6 }, (_, index) => [`text_${index}`, "x".repeat(2_048)]),
    );
    for (let index = 0; index < 40; index += 1) mira.track("large", { index, ...properties });
    await mira.flush();
    expect(fake.events().map((event) => event.properties.index)).toEqual(
      Array.from({ length: 40 }, (_, index) => index),
    );
    for (const request of fake.requests) {
      expect(size(request)).toBeLessThan(64 * 1024);
      expect(request.keepalive).toBe(true);
    }
    expect(fake.requests.map((request) => request.body.seq)).toEqual(
      fake.requests.map((_, index) => index + 1),
    );
  });

  test("one event too large for a beacon does not hold back the others", () => {
    const fake = fakeHost();
    const mira = createMira(denied, fake.host);
    const huge = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [`text_${index}`, "x".repeat(2_048)]),
    );
    mira.track("huge", huge);
    mira.track("small_1");
    mira.track("small_2");
    fake.host.dispatchEvent(new Event("pagehide"));
    expect(names(fake.beacons)).toEqual([["small_1", "small_2"]]);
  });

  test("and it goes by fetch when the page lives on", async () => {
    const fake = fakeHost();
    const mira = createMira(denied, fake.host);
    const huge = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [`text_${index}`, "x".repeat(2_048)]),
    );
    mira.track("huge", huge);
    fake.visibility("hidden");
    fake.visibility("visible");
    await mira.flush();
    expect(names(fake.requests)).toEqual([["huge"]]);
    expect(fake.requests[0]?.keepalive).toBe(false);
  });
});
