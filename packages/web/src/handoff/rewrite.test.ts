import { describe, expect, test } from "bun:test";

import { calConfig, hiddenFields, rewrite, setPair, toolOf } from "./rewrite";

const ID = "0198a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const BASE = "https://site.example/page";
const none: ReadonlySet<string> = new Set();
const give = (url: string, ours: ReadonlySet<string> = none) => rewrite(url, BASE, ID, ours);
const take = (url: string, ours: ReadonlySet<string> = none) => rewrite(url, BASE, undefined, ours);

describe("hosts", () => {
  test("the tool's host or a subdomain, never a substring", () => {
    expect(toolOf("calendly.com")).toBe("calendly");
    expect(toolOf("team.calendly.com")).toBe("calendly");
    expect(toolOf("cal.com")).toBe("cal");
    expect(toolOf("app.cal.com")).toBe("cal");
    expect(toolOf("form.typeform.com")).toBe("typeform");
    expect(toolOf("acme.typeform.com")).toBe("typeform");
    expect(toolOf("tally.so")).toBe("tally");
    expect(toolOf("www.tally.so")).toBe("tally");
  });

  test("lookalikes and the tools' script hosts are no tool's page", () => {
    for (const host of [
      "notcal.com",
      "cal.com.evil.example",
      "mycalendly.com",
      "typeform.com.example",
      "tally.so.example",
      "totally.so",
      "example.com",
      "assets.calendly.com",
      "embed.typeform.com",
    ]) {
      expect(toolOf(host)).toBeUndefined();
    }
  });
});

describe("Calendly", () => {
  test("the id goes into salesforce_uuid, other parameters stay", () => {
    const url = new URL(give("https://calendly.com/acme/30min?month=2026-12&a=b%20c") ?? "");
    expect(url.searchParams.get("salesforce_uuid")).toBe(ID);
    expect(url.searchParams.get("month")).toBe("2026-12");
    expect(url.searchParams.get("a")).toBe("b c");
    expect(
      new URL(give("https://team.calendly.com/x") ?? "").searchParams.get("salesforce_uuid"),
    ).toBe(ID);
  });

  test("a salesforce_uuid the customer uses stays", () => {
    expect(give("https://calendly.com/acme?salesforce_uuid=lead-42")).toBeUndefined();
  });

  test("an empty salesforce_uuid is filled", () => {
    const url = new URL(give("https://calendly.com/acme?salesforce_uuid=") ?? "");
    expect(url.searchParams.get("salesforce_uuid")).toBe(ID);
  });

  test("an earlier id of this page is replaced by the new one", () => {
    const url = new URL(
      rewrite("https://calendly.com/acme?salesforce_uuid=old", BASE, ID, new Set(["old"])) ?? "",
    );
    expect(url.searchParams.get("salesforce_uuid")).toBe(ID);
  });

  test("removal takes the page's own ids and nothing else", () => {
    const mine = new URL(
      take(`https://calendly.com/acme?x=1&salesforce_uuid=${ID}`, new Set([ID])) ?? "",
    );
    expect(mine.searchParams.has("salesforce_uuid")).toBe(false);
    expect(mine.searchParams.get("x")).toBe("1");
    expect(
      take("https://calendly.com/acme?salesforce_uuid=lead-42", new Set([ID])),
    ).toBeUndefined();
  });

  test("the script host is left alone", () => {
    expect(give("https://assets.calendly.com/assets/external/widget.js")).toBeUndefined();
  });
});

describe("Cal.com", () => {
  test("the id goes into the metadata[mira_aid] parameter", () => {
    for (const link of ["https://cal.com/john/intro?x=1", "https://app.cal.com/john/intro"]) {
      const url = new URL(give(link) ?? "");
      expect(url.searchParams.get("metadata[mira_aid]")).toBe(ID);
    }
    expect(new URL(give("https://cal.com/john?x=1") ?? "").searchParams.get("x")).toBe("1");
  });

  test("removal", () => {
    const given = give("https://cal.com/john?x=1") ?? "";
    const url = new URL(take(given) ?? "");
    expect(url.searchParams.has("metadata[mira_aid]")).toBe(false);
    expect(url.searchParams.get("x")).toBe("1");
  });
});

describe("Typeform", () => {
  test("the id goes into the fragment, its other pairs stay", () => {
    expect(give("https://form.typeform.com/to/abc")).toBe(
      `https://form.typeform.com/to/abc#mira_aid=${ID}`,
    );
    expect(give("https://acme.typeform.com/to/abc#source=x")).toBe(
      `https://acme.typeform.com/to/abc#source=x&mira_aid=${ID}`,
    );
  });

  test("an id already there is replaced in place", () => {
    expect(give("https://form.typeform.com/to/abc#mira_aid=old&source=x")).toBe(
      `https://form.typeform.com/to/abc#mira_aid=${ID}&source=x`,
    );
  });

  test("the query stays untouched", () => {
    expect(give("https://form.typeform.com/to/abc?a=b%20c")).toBe(
      `https://form.typeform.com/to/abc?a=b%20c#mira_aid=${ID}`,
    );
  });

  test("removal keeps the other pairs", () => {
    expect(take(`https://form.typeform.com/to/abc#source=x&mira_aid=${ID}`)).toBe(
      "https://form.typeform.com/to/abc#source=x",
    );
    expect(take(`https://form.typeform.com/to/abc#mira_aid=${ID}`)).toBe(
      "https://form.typeform.com/to/abc",
    );
  });

  test("the script host is left alone", () => {
    expect(give("https://embed.typeform.com/next/embed.js")).toBeUndefined();
  });
});

describe("Tally", () => {
  test("the id goes into mira_aid", () => {
    expect(give("https://tally.so/r/abc")).toBe(`https://tally.so/r/abc?mira_aid=${ID}`);
    expect(give("https://tally.so/embed/abc?alignLeft=1")).toBe(
      `https://tally.so/embed/abc?alignLeft=1&mira_aid=${ID}`,
    );
  });

  test("removal", () => {
    expect(take(`https://tally.so/r/abc?alignLeft=1&mira_aid=${ID}`)).toBe(
      "https://tally.so/r/abc?alignLeft=1",
    );
  });
});

describe("any URL", () => {
  test("a second pass changes nothing", () => {
    for (const link of [
      "https://calendly.com/a?x=b%20c",
      "https://cal.com/a?x=1",
      "https://form.typeform.com/to/a#s=1",
      "https://tally.so/r/a",
    ]) {
      const once = give(link) ?? "";
      expect(give(once)).toBeUndefined();
    }
  });

  test("a link without the id is not touched when it goes away", () => {
    for (const link of [
      "https://calendly.com/a?x=b%20c",
      "https://cal.com/a?x=b%20c",
      "https://form.typeform.com/to/a",
      "https://tally.so/r/a?x=b%20c",
    ]) {
      expect(take(link)).toBeUndefined();
    }
  });

  test("other pages, other schemes and broken values are left alone", () => {
    for (const link of [
      "/book",
      "https://example.com/?next=https://cal.com/x",
      "mailto:a@cal.com",
      "javascript:void(0)",
      "https://",
      "",
    ]) {
      expect(give(link)).toBeUndefined();
    }
  });

  test("a protocol relative link is read against the page", () => {
    expect(give("//tally.so/r/abc")).toBe(`https://tally.so/r/abc?mira_aid=${ID}`);
  });
});

describe("placeholders", () => {
  test("Typeform's data-tf-hidden gets the id and keeps its pairs", () => {
    expect(hiddenFields(null, ID)).toBe(`mira_aid=${ID}`);
    expect(hiddenFields("email=a@b.c,plan=pro", ID)).toBe(`email=a@b.c,plan=pro,mira_aid=${ID}`);
    expect(hiddenFields("mira_aid=old,plan=pro", ID)).toBe(`mira_aid=${ID},plan=pro`);
    expect(hiddenFields(`plan=pro,mira_aid=${ID}`, ID)).toBeUndefined();
  });

  test("and loses it again", () => {
    expect(hiddenFields(`plan=pro,mira_aid=${ID}`, undefined)).toBe("plan=pro");
    expect(hiddenFields(`mira_aid=${ID}`, undefined)).toBe("");
    expect(hiddenFields("plan=pro", undefined)).toBeUndefined();
    expect(hiddenFields(null, undefined)).toBeUndefined();
  });

  test("Cal.com's data-cal-config gets the id in its metadata key, other keys stay", () => {
    expect(JSON.parse(calConfig('{"layout":"month_view","theme":"dark"}', ID) ?? "")).toEqual({
      layout: "month_view",
      theme: "dark",
      "metadata[mira_aid]": ID,
    });
  });

  test("the config is created when missing", () => {
    expect(JSON.parse(calConfig(null, ID) ?? "")).toEqual({ "metadata[mira_aid]": ID });
    expect(JSON.parse(calConfig("  ", ID) ?? "")).toEqual({ "metadata[mira_aid]": ID });
  });

  test("a config that does not parse, or is no object, is left alone", () => {
    expect(calConfig("{layout:", ID)).toBeUndefined();
    expect(calConfig("[1,2]", ID)).toBeUndefined();
    expect(calConfig("null", ID)).toBeUndefined();
    expect(calConfig('"text"', ID)).toBeUndefined();
  });

  test("the id leaves the config again", () => {
    const config = JSON.stringify({ layout: "month_view", "metadata[mira_aid]": ID });
    expect(JSON.parse(calConfig(config, undefined) ?? "")).toEqual({ layout: "month_view" });
    expect(calConfig('{"layout":"month_view"}', undefined)).toBeUndefined();
    expect(calConfig(config, ID)).toBeUndefined();
  });
});

test("setPair keeps order and sets, replaces or removes one key", () => {
  expect(setPair("a=1&b=2", "&", "c", "c=3")).toBe("a=1&b=2&c=3");
  expect(setPair("a=1&b=2", "&", "a", "a=9")).toBe("a=9&b=2");
  expect(setPair("a=1&b=2", "&", "a", undefined)).toBe("b=2");
  expect(setPair("ab=1", "&", "a", undefined)).toBe("ab=1");
});
