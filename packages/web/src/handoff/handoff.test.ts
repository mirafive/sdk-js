import { describe, expect, test } from "bun:test";

import { createMira } from "../mira";
import { fakeHost, tick } from "../test/fake-host";
import { FakePage, selects, type FakeElement } from "../test/fake-dom";
import {
  handoffControl,
  HANDOFF_SELECTOR,
  type CreateHandoff,
  type HandoffUpdate,
} from "./control";
import { createHandoff } from "./handoff";

const A = "0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const B = "0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c";

function started(id: string | undefined = A) {
  const page = new FakePage();
  const life = new AbortController();
  const update = createHandoff(page.host, life.signal);
  return { page, life, update, id, start: () => update(id) };
}

function child(page: FakePage, index: number): FakeElement {
  const element = page.root.children[index];
  if (!element) throw new Error(`no element at ${index}`);
  return element;
}
const src = (element: FakeElement) => element.getAttribute("src") ?? "";
const search = (href: string | null) => new URL(href ?? "").searchParams;

describe("links and frames on the page", () => {
  test("links of each tool get the id in their own place, others stay", () => {
    const { page, start } = started();
    const calendly = page.add("a", { href: "https://calendly.com/acme/30min" });
    const cal = page.add("a", { href: "https://app.cal.com/john/intro" });
    const typeform = page.add("a", { href: "https://acme.typeform.com/to/abc#source=x" });
    const tally = page.add("a", { href: "https://tally.so/r/abc" });
    const other = page.add("a", { href: "https://example.com/?u=cal.com" });
    const script = page.add("script", {
      src: "https://assets.calendly.com/assets/external/widget.js",
    });
    start();

    expect(search(calendly.getAttribute("href")).get("salesforce_uuid")).toBe(A);
    expect(search(cal.getAttribute("href")).get("metadata[mira_aid]")).toBe(A);
    expect(typeform.getAttribute("href")).toBe(
      `https://acme.typeform.com/to/abc#source=x&mira_aid=${A}`,
    );
    expect(tally.getAttribute("href")).toBe(`https://tally.so/r/abc?mira_aid=${A}`);
    expect(other.getAttribute("href")).toBe("https://example.com/?u=cal.com");
    expect(script.getAttribute("src")).toBe(
      "https://assets.calendly.com/assets/external/widget.js",
    );
  });

  test("a link added later gets the id, and the page settles", () => {
    const { page, start } = started();
    start();
    const box = page.add("div");
    const link = page.add("a", { href: "https://tally.so/r/abc" }, box);
    page.flush();
    expect(link.getAttribute("href")).toBe(`https://tally.so/r/abc?mira_aid=${A}`);
  });

  test("a link whose href the page changes gets the id again", () => {
    const { page, start } = started();
    const link = page.add("a", { href: "https://example.com/" });
    start();
    link.setAttribute("href", "https://tally.so/r/next");
    page.flush();
    expect(link.getAttribute("href")).toBe(`https://tally.so/r/next?mira_aid=${A}`);
  });

  test("a frame added after the start gets its src at once, as the same element", () => {
    const { page, start } = started();
    start();
    const frame = page.add("iframe", { src: "https://form.typeform.com/to/abc" });
    page.flush();
    expect(src(frame)).toBe(`https://form.typeform.com/to/abc#mira_aid=${A}`);
    expect(page.root.children).toContain(frame);
  });

  test("a frame that was already there is replaced by a clone with the new src", () => {
    const { page, start } = started();
    const frame = page.add("iframe", { src: "https://form.typeform.com/to/abc", title: "Form" });
    const unrelated = page.add("iframe", { src: "https://www.youtube.com/embed/x" });
    start();
    page.flush();
    const clone = child(page, 0);
    expect(clone).not.toBe(frame);
    expect(src(clone)).toBe(`https://form.typeform.com/to/abc#mira_aid=${A}`);
    expect(clone.getAttribute("title")).toBe("Form");
    expect(page.root.children[1]).toBe(unrelated);
    expect(src(unrelated)).toBe("https://www.youtube.com/embed/x");
  });

  test("a frame the visitor used is never touched", () => {
    const { page, update } = started();
    update(A);
    const used = page.add("iframe", { src: "https://calendly.com/acme" });
    const unused = page.add("iframe", { src: "https://tally.so/embed/abc" });
    page.flush();
    page.focus(used);
    update(B);
    page.flush();

    expect(page.root.children[0]).toBe(used);
    expect(search(src(used)).get("salesforce_uuid")).toBe(A);
    const replaced = child(page, 1);
    expect(replaced).not.toBe(unused);
    expect(search(src(replaced)).get("mira_aid")).toBe(B);
  });

  test("a frame that has the focus when the handoff starts is not reloaded", () => {
    const { page, start } = started();
    const frame = page.add("iframe", { src: "https://calendly.com/acme" });
    page.activeElement = frame;
    start();
    expect(page.root.children[0]).toBe(frame);
    expect(src(frame)).toBe("https://calendly.com/acme");
  });

  test("a new id (reset) replaces the old one in links", () => {
    const { page, update } = started();
    const link = page.add("a", { href: "https://calendly.com/acme?x=1" });
    update(A);
    update(B);
    page.flush();
    expect(search(link.getAttribute("href")).get("salesforce_uuid")).toBe(B);
    expect(search(link.getAttribute("href")).get("x")).toBe("1");
  });

  test("a salesforce_uuid the customer uses stays, before and after a new id", () => {
    const { page, update } = started();
    const link = page.add("a", { href: "https://calendly.com/acme?salesforce_uuid=lead-42" });
    update(A);
    update(B);
    update(undefined);
    expect(link.getAttribute("href")).toBe("https://calendly.com/acme?salesforce_uuid=lead-42");
  });

  test("without an id the links and placeholders lose it again, frames stay", () => {
    const { page, update } = started();
    const link = page.add("a", { href: "https://tally.so/r/abc?x=1" });
    const typeform = page.add("div", { "data-tf-widget": "abc", "data-tf-hidden": "plan=pro" });
    const cal = page.add("div", {
      "data-cal-link": "john/intro",
      "data-cal-config": '{"layout":"x"}',
    });
    const frame = page.add("iframe", { src: "https://form.typeform.com/to/abc" });
    update(A);
    page.flush();
    const given = child(page, 3);
    expect(src(given)).toContain(A);

    update(undefined);
    page.flush();
    expect(link.getAttribute("href")).toBe("https://tally.so/r/abc?x=1");
    expect(typeform.getAttribute("data-tf-hidden")).toBe("plan=pro");
    expect(JSON.parse(cal.getAttribute("data-cal-config") ?? "")).toEqual({ layout: "x" });
    expect(page.root.children[3]).toBe(given);
    expect(src(given)).toBe(`https://form.typeform.com/to/abc#mira_aid=${A}`);
    expect(frame.parent).toBeUndefined();
  });

  test("a link added while there is no id stays as it is", () => {
    const { page, update } = started();
    update(A);
    update(undefined);
    const link = page.add("a", { href: "https://tally.so/r/abc" });
    page.flush();
    expect(link.getAttribute("href")).toBe("https://tally.so/r/abc");
  });
});

describe("the tools' placeholders", () => {
  test("Typeform's data-tf-hidden, for every embed kind", () => {
    const { page, start } = started();
    const kinds = ["widget", "popup", "slider", "popover", "sidetab", "live"];
    const elements = kinds.map((kind) => page.add("div", { [`data-tf-${kind}`]: "abc" }));
    const withPairs = page.add("button", {
      "data-tf-popup": "abc",
      "data-tf-hidden": "email=a@b.c",
    });
    start();
    for (const element of elements)
      expect(element.getAttribute("data-tf-hidden")).toBe(`mira_aid=${A}`);
    expect(withPairs.getAttribute("data-tf-hidden")).toBe(`email=a@b.c,mira_aid=${A}`);
  });

  test("Cal.com's data-cal-config is merged, created, or left alone when broken", () => {
    const { page, start } = started();
    const merged = page.add("button", {
      "data-cal-link": "john/intro",
      "data-cal-config": '{"layout":"month_view"}',
    });
    const created = page.add("button", { "data-cal-link": "john/intro" });
    const broken = page.add("button", {
      "data-cal-link": "john/intro",
      "data-cal-config": "{layout:",
    });
    start();
    expect(JSON.parse(merged.getAttribute("data-cal-config") ?? "")).toEqual({
      layout: "month_view",
      "metadata[mira_aid]": A,
    });
    expect(JSON.parse(created.getAttribute("data-cal-config") ?? "")).toEqual({
      "metadata[mira_aid]": A,
    });
    expect(broken.getAttribute("data-cal-config")).toBe("{layout:");
  });

  test("Calendly's inline widget and Tally's placeholder", () => {
    const { page, start } = started();
    const calendly = page.add("div", {
      "data-url": "https://calendly.com/acme/30min?hide_gdpr_banner=1",
    });
    const tally = page.add("iframe", {
      "data-tally-src": "https://tally.so/embed/abc",
      loading: "lazy",
    });
    const other = page.add("div", { "data-url": "https://example.com/x" });
    start();
    expect(search(calendly.getAttribute("data-url")).get("salesforce_uuid")).toBe(A);
    expect(search(calendly.getAttribute("data-url")).get("hide_gdpr_banner")).toBe("1");
    expect(tally.getAttribute("data-tally-src")).toBe(`https://tally.so/embed/abc?mira_aid=${A}`);
    expect(tally.getAttribute("src")).toBeNull();
    expect(other.getAttribute("data-url")).toBe("https://example.com/x");
  });
});

describe("life of the handoff", () => {
  test("it watches the page once, and stops with the instance", () => {
    const { page, life, update } = started();
    update(A);
    update(B);
    life.abort();
    expect(page.disconnected).toBe(true);
    const link = page.add("a", { href: "https://tally.so/r/abc" });
    page.flush();
    expect(link.getAttribute("href")).toBe("https://tally.so/r/abc");
  });

  test("an instance that is already destroyed does nothing", () => {
    const page = new FakePage();
    const life = new AbortController();
    life.abort();
    const link = page.add("a", { href: "https://tally.so/r/abc" });
    createHandoff(page.host, life.signal)(A);
    expect(link.getAttribute("href")).toBe("https://tally.so/r/abc");
  });

  test("it never throws into the page", () => {
    const page = new FakePage();
    page.add("a", { href: "https://tally.so/r/abc" }).setAttribute = () => {
      throw new Error("the page's own code");
    };
    expect(() => createHandoff(page.host, new AbortController().signal)(A)).not.toThrow();
  });
});

const found = (tag: string, attributes: Record<string, string>) =>
  selects(HANDOFF_SELECTOR, tag.toUpperCase(), attributes);

describe("what mira.js looks for", () => {
  test("links, frames and embed scripts of each tool", () => {
    expect(found("a", { href: "https://calendly.com/acme/30min" })).toBe(true);
    expect(found("a", { href: "https://team.calendly.com/x" })).toBe(true);
    expect(found("a", { href: "https://cal.com/john/intro" })).toBe(true);
    expect(found("a", { href: "https://app.cal.com/john/intro" })).toBe(true);
    expect(found("a", { href: "https://form.typeform.com/to/abc" })).toBe(true);
    expect(found("a", { href: "https://acme.typeform.com/to/abc" })).toBe(true);
    expect(found("a", { href: "https://tally.so/r/abc" })).toBe(true);
    expect(found("iframe", { src: "https://calendly.com/acme" })).toBe(true);
    expect(found("iframe", { src: "https://form.typeform.com/to/abc" })).toBe(true);
    expect(found("iframe", { src: "https://tally.so/embed/abc" })).toBe(true);
    expect(found("iframe", { src: "https://app.cal.com/john" })).toBe(true);
    expect(found("script", { src: "https://assets.calendly.com/assets/external/widget.js" })).toBe(
      true,
    );
    expect(found("script", { src: "https://embed.typeform.com/next/embed.js" })).toBe(true);
    expect(found("script", { src: "https://tally.so/widgets/embed.js" })).toBe(true);
    expect(found("script", { src: "https://app.cal.com/embed/embed.js" })).toBe(true);
  });

  test("not unrelated pages", () => {
    expect(found("a", { href: "https://example.com/calendar" })).toBe(false);
    expect(found("a", { href: "/pricing" })).toBe(false);
    expect(found("a", { class: "cal.com" })).toBe(false);
    expect(found("iframe", { src: "https://www.youtube.com/embed/x" })).toBe(false);
    expect(found("script", { src: "https://cdn.example/app.js" })).toBe(false);
    expect(found("div", { id: "calendly.com" })).toBe(false);
  });
});

function control() {
  const page = new FakePage();
  const life = new AbortController();
  const calls: (string | undefined)[] = [];
  let loads = 0;
  const create: CreateHandoff = () => (id) => void calls.push(id);
  const load = () => {
    loads += 1;
    return Promise.resolve(create);
  };
  const update = handoffControl(load)(page.host, life.signal);
  return { page, life, update, calls, loads: () => loads };
}

describe("the control in mira.js", () => {
  test("a page without these tools never loads the file", async () => {
    const { page, update, loads } = control();
    page.add("a", { href: "https://example.com/" });
    page.add("script", { src: "https://cdn.example/app.js" });
    update(A);
    await tick();
    expect(loads()).toBe(0);
  });

  test("without an id it does not look at all", async () => {
    const { page, update, loads } = control();
    page.add("a", { href: "https://tally.so/r/abc" });
    update(undefined);
    await tick();
    expect(loads()).toBe(0);
  });

  test("the first match loads the file once and hands it the id, then every change", async () => {
    const { page, update, calls, loads } = control();
    page.add("script", { src: "https://tally.so/widgets/embed.js" });
    update(A);
    update(A);
    await tick();
    expect(loads()).toBe(1);
    expect(calls).toEqual([A, A]);
    update(B);
    await tick();
    update(undefined);
    await tick();
    expect(loads()).toBe(1);
    expect(calls.slice(-2)).toEqual([B, undefined]);
  });

  test("a tool that comes later is found on the next call, or when the page has loaded", async () => {
    const { page, update, loads } = control();
    update(A);
    await tick();
    expect(loads()).toBe(0);
    page.add("a", { href: "https://cal.com/john/intro" });
    update(A);
    await tick();
    expect(loads()).toBe(1);

    const later = control();
    later.update(A);
    later.page.add("iframe", { src: "https://calendly.com/acme" });
    later.page.host.dispatchEvent(new Event("load"));
    await tick();
    expect(later.loads()).toBe(1);
  });

  test("a file that cannot be loaded changes nothing", async () => {
    const page = new FakePage();
    page.add("a", { href: "https://tally.so/r/abc" });
    const update = handoffControl(() => Promise.reject(new Error("blocked")))(
      page.host,
      new AbortController().signal,
    );
    update(A);
    await tick();
    expect(page.root.children[0]?.getAttribute("href")).toBe("https://tally.so/r/abc");
  });
});

describe("the instance tells the handoff", () => {
  const options = { key: "pk_test_123", host: "https://ingest.example" };

  function instance(consent: { analytics: boolean; marketing: boolean }) {
    const fake = fakeHost();
    const told: (string | undefined)[] = [];
    const update: HandoffUpdate = (id) => void told.push(id);
    const mira = createMira(
      { ...options, consent },
      fake.host,
      undefined,
      undefined,
      undefined,
      () => update,
    );
    return { fake, mira, told };
  }

  test("with analytics consent it gets the anonymous id, and a new one after reset", () => {
    const { mira, told } = instance({ analytics: true, marketing: false });
    const id = mira.anonymousId;
    expect(id).toBeDefined();
    expect(told.at(-1)).toBe(id);
    mira.reset();
    expect(told.at(-1)).toBe(mira.anonymousId);
    expect(told.at(-1)).not.toBe(id);
  });

  test("without consent it gets none, and none again when consent is withdrawn", () => {
    const denied = instance({ analytics: false, marketing: false });
    expect(denied.told.every((id) => id === undefined)).toBe(true);

    const { mira, told } = instance({ analytics: true, marketing: false });
    mira.consent({ analytics: false, marketing: false });
    expect(told.at(-1)).toBeUndefined();
  });

  test("it hears again on a client-side navigation", async () => {
    const { fake, told } = instance({ analytics: true, marketing: false });
    const before = told.length;
    fake.navigate("/next");
    await tick(150);
    expect(told.length).toBeGreaterThan(before);
  });
});
