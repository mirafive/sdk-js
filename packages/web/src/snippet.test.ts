/** The script tag's own part: what `window.mira` offers a page, and how its sibling files load. */
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import { fakeHost, tick, type FakeHost } from "./test/fake-host";
import { loadedSiblings, serveSiblings } from "./test/siblings";

const HOST = "https://ingest.example";

type Tag = ((...args: unknown[]) => unknown) & {
  loaded?: boolean;
  anonymousId?: string;
  status?: { analytics: string; marketing: string };
};
const isTag = (value: unknown): value is Tag => typeof value === "function";
const tag = (fake: FakeHost): Tag => {
  const mira: unknown = Reflect.get(fake.host, "mira");
  if (!isTag(mira)) throw new Error("the script tag did not start");
  return mira;
};

/** Runs the script tag in a page, as the browser runs `mira.js`. */
async function boot(
  data: Record<string, string> = {},
  options: { nonce?: string; extra?: Record<string, unknown> } = {},
) {
  const fake = fakeHost({ extra: options.extra });
  serveSiblings(fake);
  const script = {
    dataset: { key: "mira_pk_test", host: HOST, ...data },
    src: `${HOST}/sdk/mira.js`,
    nonce: options.nonce ?? "",
  };
  Reflect.set(globalThis, "window", fake.host);
  Reflect.set(globalThis, "document", Object.assign(fake.host.document, { currentScript: script }));
  await import(`./snippet?${Math.random()}`);
  await tick(20);
  return fake;
}

afterEach(() => {
  mock.restore();
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
});

describe("window.mira", () => {
  test("has the visitor's id for the shop's order, only with consent", async () => {
    const fake = await boot({ consent: "granted" });
    const mira = tag(fake);
    expect(mira.loaded).toBe(true);
    expect(mira.anonymousId).toMatch(/^[0-9a-f-]{36}$/);
    expect(mira.anonymousId).toBe(fake.storage.data.get("mira_aid"));
    expect(mira.status).toEqual({ analytics: "granted", marketing: "granted" });

    mira("consent", { analytics: false, marketing: false });
    expect(mira.anonymousId).toBeUndefined();
    expect(mira.status).toEqual({ analytics: "denied", marketing: "denied" });
  });

  test("takes an event id and a sign-out", async () => {
    const fake = await boot({ consent: "granted", autocapture: "false" });
    const mira = tag(fake);
    const eventId = "2f1c1c1e-9a3b-8c4d-8e5f-0123456789ab";
    mira("identify", "alice");
    const before = mira.anonymousId;
    mira("identify", null);
    expect(mira.anonymousId).not.toBe(before);
    mira("track", "purchase", { total: 5 }, { eventId });
    await mira("flush");
    expect(fake.events().at(-1)).toMatchObject({ event: "purchase", event_id: eventId });
    expect(fake.events().at(-1)).not.toHaveProperty("user_id");
  });
});

describe("under a content security policy with a nonce", () => {
  const banner = { Cookiebot: { hasResponse: true, consent: { statistics: true } } };

  test("the sibling files carry the script tag's nonce", async () => {
    const fake = await boot({}, { nonce: "abc", extra: banner });
    expect(loadedSiblings(fake)).toEqual(["consent"]);
    expect(fake.scripts[0]?.nonce).toBe("abc");
    expect(tag(fake).status?.analytics).toBe("granted");
  });

  test("without one they carry none", async () => {
    const fake = await boot({}, { extra: banner });
    expect(fake.scripts[0]?.nonce || undefined).toBeUndefined();
  });
});

describe("with data-debug", () => {
  test("the console names the events the ingest refused", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const fake = await boot({ consent: "granted", debug: "true", autocapture: "false" });
    const reason = "invalid: properties.x is longer than 2048";
    fake.answer = () => ({ accepted: 0, duplicates: 0, rejected: [{ index: 0, reason }] });
    tag(fake)("track", "refused");
    await tag(fake)("flush");
    expect(JSON.stringify(warn.mock.calls)).toContain(reason);
  });

  test("the console says when a list held more than plain values", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const fake = await boot({ consent: "granted", debug: "true", autocapture: "false" });
    tag(fake)("track", "cart_viewed", { items: [{ sku: "A" }, { sku: "B" }], sizes: ["S", 38] });
    await tag(fake)("flush");
    expect(fake.events()[0]?.properties).toEqual({ items: [], sizes: ["S", 38] });
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      expect.stringContaining("items"),
    ]);
  });
});

test("a queued call that throws stops neither the others nor the page's own events", async () => {
  const broken = {
    get total() {
      throw new Error("a getter of the page");
    },
  };
  const q = [
    ["track", "first", broken],
    ["track", "second"],
  ];
  const fake = await boot(
    { consent: "granted" },
    { extra: { mira: Object.assign(() => {}, { q }) } },
  );
  await tag(fake)("flush");
  expect(fake.events().map((event) => event.event)).toEqual(["second", "$pageview"]);
});
