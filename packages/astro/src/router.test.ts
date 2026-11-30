import { describe, expect, test } from "bun:test";

import { followClientRouter, usesClientRouter, withClientRouter, type PageHost } from "./router";

/** A page whose URL the test moves, as `<ClientRouter />` does before `astro:page-load`. */
function fakePage(href: string, clientRouter = true) {
  const listeners: (() => void)[] = [];
  const host: PageHost = {
    document: {
      querySelector: (selector) =>
        clientRouter && selector.includes("astro-view-transitions-enabled") ? {} : null,
      addEventListener: (type, listener) => {
        if (type === "astro:page-load") listeners.push(listener);
      },
    },
    location: { href },
  };
  const navigate = (to: string) => {
    host.location.href = to;
    for (const listener of listeners) listener();
  };
  return { host, navigate };
}

describe("<ClientRouter /> pages", () => {
  test("one pageview per navigation to another page, none for the first load", () => {
    const { host, navigate } = fakePage("https://site.example/");
    let pageviews = 0;
    followClientRouter(host, () => (pageviews += 1));
    navigate("https://site.example/");
    expect(pageviews).toBe(0);
    navigate("https://site.example/pricing");
    navigate("https://site.example/pricing#faq");
    navigate("https://site.example/pricing");
    expect(pageviews).toBe(1);
    navigate("https://site.example/");
    expect(pageviews).toBe(2);
  });

  test("finds the router's meta tag", () => {
    expect(usesClientRouter(fakePage("https://site.example/").host)).toBe(true);
    expect(usesClientRouter(fakePage("https://site.example/", false).host)).toBe(false);
  });

  test("hands SPA pageviews to astro:page-load and keeps every other setting", () => {
    expect(withClientRouter({ key: "k" })).toEqual({
      options: { key: "k", autocapture: { spa: false } },
      follow: true,
    });
    expect(withClientRouter({ key: "k", autocapture: { forms: false } })).toEqual({
      options: { key: "k", autocapture: { forms: false, spa: false } },
      follow: true,
    });
    expect(withClientRouter({ key: "k", autocapture: false }).follow).toBe(false);
    expect(withClientRouter({ key: "k", autocapture: { spa: false } }).follow).toBe(false);
  });
});
