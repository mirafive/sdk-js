/**
 * A recorded visit in a real browser: what was recorded on a page has to arrive although the page is
 * left, when there is no time left to wait for anything.
 */
import { expect, test as base, type Page } from "@playwright/test";

import { html, openSite, tag, type Site } from "./site";

const test = base.extend<{ site: Site }>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixtures from this pattern
  site: async ({}, use) => {
    const site = await openSite();
    site.recorded = "0190f0e0-7b1c-7a3e-9d2f-1a2b3c4d5e6f";
    await use(site);
    await site.close();
  },
});

const RECORDED = tag('data-consent="granted"');
const numbers = (site: Site) => site.chunks.map((chunk) => chunk.seq);
/** Whether what a page wrote into its document reached the server. */
const holds = (site: Site, text: string) => JSON.stringify(site.chunks).includes(text);

/** Whether the first picture of the page at `path` has arrived. */
const pictured = (site: Site, path: string) =>
  site.chunks.some(
    ({ events }) =>
      events.some(({ type }) => type === 2) &&
      events.some(({ type, data }) => type === 4 && data.href === site.origin + path),
  );
/** Opens a page and waits until its first picture has arrived: from then on it is recorded. */
async function record(page: Page, site: Site, path: string) {
  await page.goto(site.origin + path);
  await expect.poll(() => pictured(site, path)).toBe(true);
}
/** What a shop's apps do after the page has loaded: `cards` more products with their markup. */
const grow = (page: Page, cards: number, mark: string) =>
  page.evaluate(
    ([count, last]) => {
      const list = document.createElement("ul");
      for (let n = 0; n < Number(count); n += 1) {
        const item = document.createElement("li");
        item.className = `product-card product-card--${n % 7} is-visible`;
        item.innerHTML = `<a class="product-card__link" href="/products/item-${n}"><img alt="" loading="lazy" width="320" height="${200 + (n % 90)}"><span class="product-card__title">Item ${n * 7919}</span><span class="price price--sale">${(n * 37) % 1000},90 €</span></a>`;
        list.append(item);
      }
      const end = document.createElement("p");
      end.textContent = String(last);
      document.body.append(list, end);
    },
    [cards, mark],
  );

test("a page on which much changed is recorded to its end when it is left", async ({
  page,
  site,
}) => {
  site.pages = { "/": html(RECORDED), "/next": html(RECORDED) };
  await record(page, site, "/");
  await grow(page, 150, "the last change");
  await record(page, site, "/next");
  await expect.poll(() => holds(site, "the last change")).toBe(true);
  expect(numbers(site)).toEqual(numbers(site).map((_, index) => index));
});

test("it leaves room for the beacons of the shop's other scripts", async ({ page, site }) => {
  // All beacons of a page share 64 KiB, and these are asked first.
  const others = `<script>addEventListener("pagehide", () => {
    for (let n = 0; n < 3; n += 1) navigator.sendBeacon("/collect", "x".repeat(8_000));
  });</script>`;
  site.pages = { "/": html(others + RECORDED), "/next": html(RECORDED) };
  await record(page, site, "/");
  await grow(page, 150, "the last change");
  await record(page, site, "/next");
  await expect.poll(() => holds(site, "the last change")).toBe(true);
});

test("a visit over several pages has no gap", async ({ page, site }) => {
  const paths = ["/", "/a", "/b", "/c"];
  site.pages = Object.fromEntries(paths.map((path) => [path, html(RECORDED)]));
  for (const path of paths) {
    await record(page, site, path);
    await grow(page, 150, `last on ${path}`);
  }
  await page.goto("about:blank");
  for (const path of paths) await expect.poll(() => holds(site, `last on ${path}`)).toBe(true);
  expect(numbers(site)).toEqual(numbers(site).map((_, index) => index));
});
