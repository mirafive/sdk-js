import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { validateEvent } from "@mirafive/protocol";

import { consentMode } from "./consent/consent-mode";
import { createMira, type MiraOptions } from "./mira";
import { fakeElement, fakeHost, tick } from "./test/fake-host";

const base: MiraOptions = { key: "mira_pk_test_1", host: "https://ingest.example" };
const granted = { ...base, consent: { analytics: true, marketing: true } };

afterEach(() => {
  mock.restore();
});

describe("destroy", () => {
  test("sends what is waiting, then ignores every call", async () => {
    const fake = fakeHost();
    const mira = createMira(granted, fake.host);
    mira.track("waiting");
    mira.destroy();
    expect(
      fake.beacons.flatMap((beacon) => beacon.body.events.map((event) => event.event)),
    ).toEqual(["$pageview", "waiting"]);
    mira.track("after");
    mira.page();
    mira.destroy();
    await mira.flush();
    expect(fake.requests).toHaveLength(0);
    expect(fake.beacons).toHaveLength(1);
  });

  test("removes its listeners, timers, history patch and banner subscription", async () => {
    const dataLayer: unknown[] = [["consent", "default", { analytics_storage: "denied" }]];
    const push: unknown = Reflect.get(dataLayer, "push");
    const fake = fakeHost({ extra: { dataLayer } });
    const history = fake.host.history;
    const pushState: unknown = Reflect.get(history, "pushState");
    const mira = createMira({ ...base, adapters: [consentMode] }, fake.host);
    const wrapped: unknown[] = [Reflect.get(dataLayer, "push"), Reflect.get(history, "pushState")];
    expect(wrapped).not.toContain(push);
    expect(wrapped).not.toContain(pushState);
    mira.destroy();
    // The pageview that waited for the banner leaves with the instance; nothing does after it.
    expect(fake.received().map((event) => event.event)).toEqual(["$pageview"]);
    const restored: unknown[] = [Reflect.get(dataLayer, "push"), Reflect.get(history, "pushState")];
    expect(restored).toEqual([push, pushState]);

    const link = fakeElement({ href: "https://elsewhere.example/" });
    fake.dispatch("click", link.element);
    fake.navigate("/next");
    Object.assign(fake.host.document, { visibilityState: "hidden" });
    fake.host.document.dispatchEvent(new Event("visibilitychange"));
    fake.host.dispatchEvent(new Event("pagehide"));
    await mira.flush();
    expect(link.reads).toEqual([]);
    expect(fake.requests).toHaveLength(0);
    expect(fake.beacons).toHaveLength(1);
  });

  test("before init, nothing ever starts", async () => {
    const fake = fakeHost();
    const mira = createMira(undefined, fake.host);
    mira.track("early");
    mira.destroy();
    mira.init(base);
    await mira.flush();
    expect(fake.requests).toHaveLength(0);
    expect(fake.beacons).toHaveLength(0);
  });
});

test("outside a browser, createMira is a client that does nothing", async () => {
  const fetch = spyOn(globalThis, "fetch");
  const mira = createMira(base);
  mira.track("on_the_server");
  mira.identify("u1");
  mira.destroy();
  await mira.flush();
  expect(mira.anonymousId).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
});

describe("wire limits", () => {
  test("a survey's own fields always fit within the 64 properties", async () => {
    const fake = fakeHost();
    const mira = createMira(base, fake.host);
    const many = Object.fromEntries(Array.from({ length: 70 }, (_, index) => [`k${index}`, index]));
    mira.survey({ source: "podcast", medium: "audio", answer: "A podcast", properties: many });
    await mira.flush();
    const touchpoint = fake.events().find((event) => event.event === "$touchpoint");
    expect(Object.keys(touchpoint?.properties ?? {})).toHaveLength(64);
    expect(touchpoint?.properties).toMatchObject({
      kind: "survey",
      source: "podcast",
      medium: "audio",
      answer: "A podcast",
    });
    expect(validateEvent(touchpoint)).toEqual([]);
  });

  test("the context stays within the ingest's limits", async () => {
    const fake = fakeHost({ url: `https://shop.example/${"p".repeat(5000)}` });
    Object.assign(fake.host.document, { title: "t".repeat(3000) });
    Object.assign(fake.host, { innerWidth: 25_000 });
    const mira = createMira(granted, fake.host);
    await tick();
    mira.track("long_page");
    await mira.flush();
    for (const event of fake.events()) {
      expect(validateEvent(event)).toEqual([]);
      expect(event.context.page.url).toHaveLength(4096);
      expect(event.context.page.title).toHaveLength(2048);
      expect(event.context.viewport.width).toBeUndefined();
      expect(event.context.viewport.height).toBe(720);
    }
  });

  test("ids over 200 characters and names with control characters are refused, never cut", async () => {
    const fake = fakeHost();
    const mira = createMira(granted, fake.host);
    mira.identify("u".repeat(201));
    mira.group("g".repeat(201));
    mira.track("line\nbreak");
    mira.track("kept", { ok: true });
    await mira.flush();
    const events = fake.events();
    expect(events.map((event) => event.event)).toEqual(["$pageview", "kept"]);
    for (const event of events) {
      expect(event.user_id).toBeUndefined();
      expect(event.group_id).toBeUndefined();
    }
  });
});

describe("transport", () => {
  test("keepalive counts UTF-8 bytes, not characters", async () => {
    const fake = fakeHost();
    const mira = createMira({ ...base, autocapture: false }, fake.host);
    // 25 events of 2000 umlauts: about 50 000 characters, but 100 000 bytes, too much for one
    // request that survives the page.
    for (let index = 0; index < 25; index += 1) mira.track("long", { text: "ü".repeat(2000) });
    await mira.flush();
    expect(fake.requests.map((request) => request.keepalive)).toEqual([true, true]);
    expect(fake.events()).toHaveLength(25);
  });

  test("a Retry-After date is honoured, and never longer than the longest backoff", async () => {
    spyOn(Math, "random").mockReturnValue(0);
    let now = Date.now();
    spyOn(Date, "now").mockImplementation(() => now);
    const fake = fakeHost();
    const mira = createMira({ ...base, autocapture: false }, fake.host);
    for (const wait of [120_000, 3_600_000]) {
      fake.responses.push(
        new Response(null, {
          status: 503,
          headers: { "retry-after": new Date(now + wait).toUTCString() },
        }),
      );
      mira.track("retry_later");
      await mira.flush();
      const attempts = fake.requests.length;
      now += Math.min(wait, 300_000) - 2_000;
      await mira.flush();
      expect(fake.requests).toHaveLength(attempts);
      now += 3_000;
      await mira.flush();
      expect(fake.requests).toHaveLength(attempts + 1);
    }
  });
});
