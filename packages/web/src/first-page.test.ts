/**
 * The first pageview waits up to a second for the banner's answer. What it says is taken when the
 * page starts; only the sending waits, and leaving the page ends the wait.
 */
import { afterEach, describe, expect, spyOn, mock, test } from "bun:test";

import type { ConsentAdapter, ConsentStatus } from "./consent/types";
import { createMira, type MiraOptions } from "./mira";
import { fakeHost, tick, type FakeHost } from "./test/fake-host";

const AD = "https://shop.example/?utm_source=meta&utm_campaign=xmas&fbclid=abc";
/** No banner answers: the consent stays unknown, as on a first visit. */
const waiting: MiraOptions = { key: "mira_pk_test", host: "https://ingest.example" };

afterEach(() => {
  mock.restore();
});

/** A banner the test answers. */
function banner() {
  let answer: ((status: ConsentStatus) => void) | undefined;
  const adapter: ConsentAdapter = {
    name: "test",
    detect: () => true,
    subscribe(_host, emit) {
      answer = emit;
      return () => {};
    },
  };
  return { adapter, answer: (status: ConsentStatus) => answer?.(status) };
}

const beaconed = (fake: FakeHost) => fake.beacons.flatMap((beacon) => beacon.body.events);
const views = (events: Record<string, any>[]) =>
  events
    .filter((event) => event.event === "$pageview")
    .map((event) => [event.context.page.url, event.context.page.referrer]);

describe("the first pageview, while the banner has not answered", () => {
  test("leaves with the beacon when the page is left before the second is over", async () => {
    for (const leave of ["pagehide", "visibilitychange"] as const) {
      const fake = fakeHost({ url: AD });
      createMira(waiting, fake.host);
      await tick(20);
      expect(fake.beacons).toHaveLength(0);
      if (leave === "pagehide") fake.host.dispatchEvent(new Event("pagehide"));
      else fake.visibility("hidden");
      expect(views(beaconed(fake))).toEqual([[AD, "https://www.google.com/"]]);
      expect(beaconed(fake)[0]?.consent).toEqual({ analytics: "unknown", marketing: "unknown" });
      expect(fake.storageReads()).toBe(0);
    }
  });

  test("keeps the start's address, referrer, title and time when the page changes meanwhile", async () => {
    const fake = fakeHost({ url: AD });
    const mira = createMira(waiting, fake.host);
    const started = Date.now();
    await tick(200);
    // The site strips the tags from the address bar and sets another title.
    fake.host.history.replaceState(null, "", "/");
    Object.assign(fake.host.document, { title: "Changed" });
    await tick(950);
    await mira.flush();

    const pageviews = fake.events().filter((event) => event.event === "$pageview");
    expect(views(pageviews)).toEqual([[AD, "https://www.google.com/"]]);
    expect(pageviews[0]?.context.page.title).toBe("Landing");
    expect(Math.abs(Date.parse(pageviews[0]?.timestamp) - started)).toBeLessThan(100);
  });

  test("a redirect in the app sends the landing page, then the next one", async () => {
    const fake = fakeHost({ url: AD });
    const mira = createMira(waiting, fake.host);
    await tick(20);
    fake.navigate("/de/");
    await tick(150);
    await mira.flush();
    expect(views(fake.events())).toEqual([
      [AD, "https://www.google.com/"],
      ["https://shop.example/de/", AD],
    ]);
  });

  test("carries the answer that came during the wait, and goes once", async () => {
    const cmp = banner();
    const fake = fakeHost({ url: AD });
    const mira = createMira({ ...waiting, adapters: [cmp.adapter] }, fake.host);
    const started = Date.now();
    await tick(150);
    cmp.answer({ analytics: "granted", marketing: "granted" });
    await mira.flush();
    fake.host.dispatchEvent(new Event("pagehide"));
    await tick(1_000);
    await mira.flush();

    const events = fake.received();
    expect(events.map((event) => event.event)).toEqual(["$pageview"]);
    expect(events[0]?.anonymous_id).toBe(mira.anonymousId);
    expect(events[0]?.consent).toEqual({ analytics: "granted", marketing: "granted" });
    expect(Date.parse(events[0]?.timestamp) - started).toBeLessThan(100);
  });

  test("a page() call during the wait is the same view, with what it says", async () => {
    const fake = fakeHost({ url: AD });
    const mira = createMira(waiting, fake.host);
    await tick(20);
    mira.page({ status: 404 });
    await tick(1_050);
    await mira.flush();
    expect(fake.events().map((event) => [event.event, event.properties])).toEqual([
      ["$pageview", { status: 404 }],
    ]);
  });

  test("its engaged time counts from the start", async () => {
    let now = Date.now() - 3_600_000;
    spyOn(Date, "now").mockImplementation(() => now);
    const cmp = banner();
    const fake = fakeHost({ url: AD });
    createMira({ ...waiting, adapters: [cmp.adapter] }, fake.host);
    now += 900;
    cmp.answer({ analytics: "denied", marketing: "denied" });
    now += 2_000;
    fake.host.dispatchEvent(new Event("pagehide"));
    const [pageview, engagement] = beaconed(fake);
    expect(engagement?.event).toBe("$engagement");
    expect(engagement?.properties.engaged_ms).toBe(2_900);
    expect(engagement?.page_event_id).toBe(pageview?.event_id);
  });
});

describe("what is a new page", () => {
  const known: MiraOptions = { ...waiting, consent: { analytics: false } };

  test("a search field that keeps its text in the address is not", async () => {
    const fake = fakeHost({ url: "https://shop.example/search" });
    const mira = createMira(known, fake.host);
    for (const query of ["s", "sh", "sho", "shoe"]) {
      fake.host.history.replaceState(null, "", `?q=${query}`);
      // oxlint-disable-next-line no-await-in-loop -- typing, letter by letter
      await tick(130);
    }
    mira.track("searched");
    await mira.flush();
    expect(views(fake.events())).toEqual([
      ["https://shop.example/search", "https://www.google.com/"],
    ]);
    // What happens on the page still names the address it has now.
    expect(fake.events().at(-1)?.context.page).toMatchObject({
      url: "https://shop.example/search?q=shoe",
      referrer: "https://www.google.com/",
    });
  });

  test("a replaced path or route is, and so is every pushed address", async () => {
    const fake = fakeHost({ url: "https://shop.example/" });
    const mira = createMira(known, fake.host);
    const { history } = fake.host;
    for (const go of [
      () => history.replaceState(null, "", "/de/"),
      () => history.pushState(null, "", "/de/?page=2"),
      () => history.replaceState(null, "", "/de/?page=2#/cart"),
      () => history.replaceState(null, "", "/de/?page=2#/pay"),
    ]) {
      go();
      // oxlint-disable-next-line no-await-in-loop -- one navigation after the other
      await tick(130);
    }
    await mira.flush();
    expect(views(fake.events()).map(([url]) => url)).toEqual([
      "https://shop.example/",
      "https://shop.example/de/",
      "https://shop.example/de/?page=2",
      "https://shop.example/de/?page=2#/cart",
      "https://shop.example/de/?page=2#/pay",
    ]);
  });

  test("a page the browser restores from its back-forward cache is", async () => {
    for (const persisted of [true, false]) {
      const fake = fakeHost({ url: AD });
      const mira = createMira(known, fake.host);
      fake.host.dispatchEvent(new Event("pagehide"));
      fake.host.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
      // oxlint-disable-next-line no-await-in-loop -- one page after the other
      await mira.flush();
      expect(views(fake.received())).toHaveLength(persisted ? 2 : 1);
    }
  });

  test("a restored page sends no pageview when pageviews are off", async () => {
    const fake = fakeHost();
    const mira = createMira({ ...known, autocapture: { pageviews: false } }, fake.host);
    fake.host.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await mira.flush();
    expect(fake.events()).toEqual([]);
  });
});
