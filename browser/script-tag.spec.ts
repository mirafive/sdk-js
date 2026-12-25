/**
 * What only a real browser shows: a page that is left, a beacon that never arrives, tabs that share
 * their storage, a policy that blocks a script. Everything else is tested without one, in
 * packages/web/src.
 */
import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";

import { html, openSite, tag, type Site } from "./site";

type Tag = ((...args: unknown[]) => unknown) & {
  loaded?: boolean;
  anonymousId?: string;
  status?: { analytics: string };
};
declare global {
  interface Window {
    mira: Tag;
    gtag: (...args: unknown[]) => void;
  }
}

const test = base.extend<{ site: Site }>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures from this pattern
  site: async ({}, use) => {
    const site = await openSite();
    await use(site);
    await site.close();
  },
});

const AD = "/?utm_source=meta&utm_campaign=xmas&fbclid=abc";
const GRANTED = tag('data-consent="granted"');

/** Opens a page and waits until the SDK runs. */
async function open(page: Page, site: Site, path: string) {
  await page.goto(site.origin + path);
  await page.waitForFunction(() => window.mira?.loaded === true);
}
const names = (site: Site) => site.events().map((event) => event.event);
const views = (site: Site) =>
  site
    .events()
    .filter((event) => event.event === "$pageview")
    .map((event) => event.context.page.url.replace(site.origin, ""));
/** The names of the events that wait on the device. */
const queued = (page: Page) =>
  page.evaluate((): string[] =>
    JSON.parse(localStorage.getItem("mira_q") ?? "[]").map((item: { event: string }) => item.event),
  );
/** The variants people were reported to see. */
const exposures = (site: Site) =>
  site
    .events()
    .filter((event) => event.event === "$exposure")
    .map((event) => event.properties);
/** What the SDK keeps on the device, by key. */
const stored = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("mira_"))
      .toSorted(),
  );
/** Another tab comes to the front, or this one again: headless pages are always visible. */
const visibility = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);

test.describe("the first pageview, before a banner answered", () => {
  test("arrives when the visitor leaves within the second", async ({ page, site }) => {
    site.pages = { "/": html(tag()), "/next": html("") };
    await open(page, site, AD);
    await page.waitForTimeout(200);
    expect(site.events()).toEqual([]);
    await page.goto(`${site.origin}/next`);
    await expect.poll(() => views(site)).toEqual([AD]);
    expect(site.batches[0]?.path).toBe("/v1/p");
    expect(site.events()[0]?.consent.analytics).toBe("unknown");
  });

  test("keeps the ad's tags when the site strips them meanwhile", async ({ page, site }) => {
    const strip = `<script>setTimeout(() => history.replaceState(null, "", "/"), 300)</script>`;
    site.pages = { "/": html(tag() + strip) };
    await open(page, site, AD);
    await page.waitForTimeout(1_300);
    await page.evaluate(() => window.mira("flush"));
    expect(new URL(page.url()).search).toBe("");
    await expect.poll(() => views(site)).toEqual([AD]);
  });

  test("keeps them through a redirect inside the app", async ({ page, site }) => {
    const redirect = `<script>setTimeout(() => history.pushState(null, "", "/de/"), 300)</script>`;
    site.pages = { "/": html(tag() + redirect) };
    await open(page, site, AD);
    await page.waitForTimeout(700);
    await page.evaluate(() => window.mira("flush"));
    await expect.poll(() => views(site)).toEqual([AD, "/de/"]);
  });
});

test.describe("client-side navigation", () => {
  test("a pushed address is a page, a search field's replaced query is not", async ({
    page,
    site,
  }) => {
    site.pages = { "/search": html(GRANTED) };
    await open(page, site, "/search");
    for (const query of ["s", "sh", "sho", "shoe"]) {
      await page.evaluate((value) => history.replaceState(null, "", `?q=${value}`), query);
      await page.waitForTimeout(130);
    }
    await page.evaluate(() => history.pushState(null, "", "/shoes/42"));
    await page.waitForTimeout(150);
    await page.goBack();
    await page.waitForTimeout(150);
    await page.evaluate(() => window.mira("flush"));
    await expect.poll(() => views(site)).toEqual(["/search", "/shoes/42", "/search?q=shoe"]);
  });

  test("a page from the back-forward cache is a view of its own", async ({
    page,
    site,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "Playwright runs the others without that cache");
    const note = `<script>addEventListener("pageshow", (event) => { window.cached = event.persisted })</script>`;
    site.pages = { "/a": html(GRANTED + note), "/b": html("") };
    await open(page, site, "/a");
    // A request still open would keep the page out of the cache.
    await page.evaluate(() => window.mira("flush"));
    await page.goto(`${site.origin}/b`);
    // A page from the cache does not load again, so there is no load event to wait for.
    await page.goBack({ waitUntil: "commit" });
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "cached"))).toBe(true);
    await page.evaluate(() => window.mira("flush"));
    await expect.poll(() => views(site)).toEqual(["/a", "/a"]);
  });
});

test.describe("a beacon is not a delivery", () => {
  test("with consent, events tracked offline survive the page and arrive from the next one", async ({
    page,
    context,
    site,
  }) => {
    site.pages = { "/": html(GRANTED), "/next": html(GRANTED) };
    await open(page, site, "/");
    await page.evaluate(() => window.mira("flush"));
    await context.setOffline(true);
    await page.evaluate(() => {
      window.mira("track", "offline_1");
      window.mira("track", "offline_2");
    });
    await visibility(page, "hidden");
    expect(await queued(page)).toEqual(expect.arrayContaining(["offline_1", "offline_2"]));
    expect(names(site)).not.toContain("offline_1");

    await context.setOffline(false);
    await page.goto(`${site.origin}/next`);
    await expect
      .poll(() => names(site))
      .toEqual(expect.arrayContaining(["offline_1", "offline_2"]));
    // Answered: nothing of them stays on the device.
    await expect.poll(() => queued(page)).toEqual([]);
  });

  test("without consent they arrive when the tab comes back, and nothing is stored", async ({
    page,
    context,
    site,
  }) => {
    site.pages = { "/": html(tag('data-consent="denied"')) };
    await open(page, site, "/");
    await page.evaluate(() => window.mira("flush"));
    await context.setOffline(true);
    await page.evaluate(() => window.mira("track", "offline"));
    await visibility(page, "hidden");
    expect(await stored(page)).toEqual([]);
    await context.setOffline(false);
    await visibility(page, "visible");
    await expect.poll(() => names(site)).toContain("offline");
    expect(await stored(page)).toEqual([]);
  });

  test("an ingest that is down while the page is left loses nothing", async ({ page, site }) => {
    site.pages = { "/": html(GRANTED), "/plain": html(""), "/next": html(GRANTED) };
    await open(page, site, "/");
    await page.evaluate(() => window.mira("flush"));
    site.ingest = "down";
    await page.evaluate(() => window.mira("track", "signup_started"));
    await page.goto(`${site.origin}/plain`);
    site.ingest = "up";
    expect(names(site)).not.toContain("signup_started");
    await page.goto(`${site.origin}/next`);
    await expect.poll(() => names(site)).toContain("signup_started");
  });

  test("more than a browser lets a page send at its end arrives all the same", async ({
    page,
    site,
  }) => {
    site.pages = { "/": html(GRANTED), "/next": html(GRANTED) };
    await open(page, site, "/");
    await page.evaluate(() => {
      const text = "x".repeat(2_000);
      for (let index = 0; index < 40; index += 1) {
        window.mira("track", "large", { index, a: text, b: text, c: text, d: text, e: text });
      }
    });
    await page.goto(`${site.origin}/next`);
    const large = () => site.events().filter((event) => event.event === "large");
    await expect.poll(() => large().length).toBe(40);
    expect(new Set(large().map((event) => event.properties.index)).size).toBe(40);
    expect(Math.max(...site.batches.map((batch) => batch.bytes))).toBeLessThan(64 * 1024);
  });
});

/** Two tabs of one visitor, both signed in. */
async function twoTabs(context: BrowserContext, site: Site) {
  site.pages = { "/": html(GRANTED) };
  const [a, b] = [await context.newPage(), await context.newPage()];
  for (const tab of [a, b]) await open(tab, site, "/");
  await a.evaluate(() => window.mira("identify", "alice"));
  return [a, b] as const;
}

test.describe("consent", () => {
  test("a regional default is no consent: nothing is stored until the visitor says yes", async ({
    page,
    site,
  }) => {
    const defaults = `<script>
      window.dataLayer = window.dataLayer || [];
      function gtag() { dataLayer.push(arguments); }
      gtag("consent", "default", { analytics_storage: "denied", region: ["DE", "AT", "FR"] });
      gtag("consent", "default", { analytics_storage: "granted" });
    </script>`;
    site.pages = { "/": html(defaults + tag()) };
    await open(page, site, "/");
    await expect.poll(() => views(site)).toEqual(["/"]);
    expect(site.files).toContainEqual(expect.stringMatching(/^mira-consent@/));
    expect(await stored(page)).toEqual([]);
    expect(site.events()[0]?.consent.analytics).toBe("unknown");

    await page.evaluate(() => window.gtag("consent", "update", { analytics_storage: "granted" }));
    await expect.poll(() => stored(page)).toContain("mira_aid");
  });

  test('a "no" at the start of a page deletes what an earlier visit left', async ({
    page,
    site,
  }) => {
    site.pages = { "/yes": html(GRANTED), "/no": html(tag('data-consent="denied"')) };
    await open(page, site, "/yes");
    await page.evaluate(() => window.mira("identify", "user_42"));
    expect(await stored(page)).toEqual(expect.arrayContaining(["mira_aid", "mira_uid"]));
    await open(page, site, "/no");
    expect(await stored(page)).toEqual([]);
  });

  test("a withdrawal in one tab ends it in the other", async ({ context, site }) => {
    const [a, b] = await twoTabs(context, site);
    await a.evaluate(() => window.mira("consent", { analytics: false, marketing: false }));
    await expect.poll(() => b.evaluate(() => window.mira.status?.analytics)).toBe("denied");
    await b.evaluate(() => {
      window.mira("track", "after_the_no");
      return window.mira("flush");
    });
    await b.waitForTimeout(600);
    expect(await stored(b)).toEqual([]);
    const event = site.events().find((item) => item.event === "after_the_no");
    expect(event?.anonymous_id).toBeUndefined();
    expect(event?.user_id).toBeUndefined();
  });

  test("a sign-out in one tab counts in the other", async ({ context, site }) => {
    const [a, b] = await twoTabs(context, site);
    const before = await b.evaluate(() => window.mira.anonymousId);
    await a.evaluate(() => window.mira("reset"));
    await expect.poll(() => b.evaluate(() => window.mira.anonymousId)).not.toBe(before);
    expect(await b.evaluate(() => window.mira.anonymousId)).toBe(
      await a.evaluate(() => window.mira.anonymousId),
    );
    await b.evaluate(() => {
      window.mira("track", "after_logout");
      return window.mira("flush");
    });
    const event = site.events().find((item) => item.event === "after_logout");
    expect(event?.user_id).toBeUndefined();
  });
});

const as = (user: string) => html(`${GRANTED}<script>mira("identify", ${user})</script>`);

test("after a sign-out with a page load the next person shares nothing", async ({ page, site }) => {
  site.pages = { "/alice": as('"alice"'), "/out": as("null"), "/bob": as('"bob"') };
  for (const path of ["/alice", "/out", "/bob"]) {
    await open(page, site, path);
    await page.evaluate(() => window.mira("flush"));
  }
  const of = (path: string) =>
    site.events().filter((event) => event.context.page.url === site.origin + path);
  expect(of("/out")[0]?.user_id).toBeUndefined();
  expect(of("/bob").at(-1)?.user_id).toBe("bob");
  const alice = new Set(of("/alice").map((event) => event.anonymous_id));
  for (const event of [...of("/out"), ...of("/bob")]) {
    expect(alice.has(event.anonymous_id)).toBe(false);
  }
});

test("the page reads the visitor's id for its order", async ({ page, site }) => {
  site.pages = { "/": html(GRANTED) };
  await open(page, site, "/");
  await page.evaluate(() => window.mira("flush"));
  const id = await page.evaluate(() => window.mira.anonymousId);
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect(site.events()[0]?.anonymous_id).toBe(id);
});

test.describe("a strict content security policy", () => {
  const banner = `<script nonce="abc">
    window.Cookiebot = { hasResponse: true, consent: { statistics: true, marketing: false } };
  </script>`;
  const policy = (value: string) => ({
    html: html(banner + tag("", "abc")),
    headers: { "content-security-policy": value },
  });

  test("with a nonce lets the sibling files load, so consent is heard", async ({ page, site }) => {
    site.pages = { "/": policy("script-src 'nonce-abc'") };
    await open(page, site, "/");
    await expect.poll(() => page.evaluate(() => window.mira.status?.analytics)).toBe("granted");
    expect(site.files).toContainEqual(expect.stringMatching(/^mira-consent@/));
    await expect.poll(() => stored(page)).toContain("mira_aid");
  });

  test("that blocks them leaves the visitor without cookies, not without a count", async ({
    page,
    site,
  }) => {
    // Only `mira.js` and the inline scripts are allowed, by their nonce; the SDK has none to pass on.
    site.pages = {
      "/": {
        html: html(
          `${banner}<script nonce="abc">
            window.mira = function () { (mira.q = mira.q || []).push(arguments) };
          </script><script async src="/sdk/mira.js" data-key="mira_pk_test"></script>`,
        ),
        headers: { "content-security-policy": `script-src 'nonce-abc' ${site.origin}/sdk/mira.js` },
      },
    };
    await open(page, site, "/");
    await expect.poll(() => views(site)).toEqual(["/"]);
    expect(site.events()[0]?.consent.analytics).toBe("unknown");
    expect(await stored(page)).toEqual([]);
  });
});

test.describe("A/B tests", () => {
  const hero = `<h1 id="hero">Picture</h1><script>
    mira("variant", "hero-video", function (variant) {
      if (variant === "video") document.getElementById("hero").textContent = "Video";
      mira("exposed", "hero-video");
    });
  </script>`;

  test("asked before the script is there, shown, reported once, and kept with consent", async ({
    page,
    site,
  }) => {
    site.variants = { "hero-video": { variant: "video", counts: true } };
    site.pages = { "/": html(GRANTED, hero) };
    await open(page, site, "/");
    await expect(page.locator("#hero")).toHaveText("Video");
    await page.evaluate(() => window.mira("flush"));
    await expect
      .poll(() => exposures(site))
      .toEqual([{ experiment: "hero-video", variant: "video" }]);
    // One simple request: the page does not wait for a preflight.
    expect(site.asked.map(({ method }) => method)).toEqual(["POST"]);
    expect(site.files.filter((file) => file.startsWith("mira-experiments@"))).toHaveLength(1);
    expect(await stored(page)).toContain("mira_ab");

    await page.reload();
    await expect(page.locator("#hero")).toHaveText("Video");
    await expect.poll(() => site.asked.at(-1)?.body.held).toEqual({ "hero-video": "video" });
  });

  test("without consent it works and leaves nothing on the device", async ({ page, site }) => {
    site.variants = { "hero-video": { variant: "video", counts: true } };
    site.pages = { "/": html(tag('data-consent="denied"'), hero) };
    await open(page, site, "/");
    await expect(page.locator("#hero")).toHaveText("Video");
    await page.evaluate(() => window.mira("flush"));
    await expect.poll(() => exposures(site)).toHaveLength(1);
    expect(await stored(page)).toEqual([]);
  });

  test("the control stays when the ingest is down, and no page without a test loads the file", async ({
    page,
    site,
  }) => {
    site.ingest = "down";
    site.pages = { "/": html(GRANTED, hero), "/plain": html(GRANTED) };
    await open(page, site, "/");
    await page.waitForTimeout(1_000);
    await expect(page.locator("#hero")).toHaveText("Picture");
    site.files.length = 0;
    await open(page, site, "/plain");
    await page.waitForTimeout(200);
    expect(site.files.filter((file) => file.startsWith("mira-experiments@"))).toEqual([]);
  });
});
