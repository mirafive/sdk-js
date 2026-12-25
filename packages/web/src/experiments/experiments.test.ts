import { describe, expect, test } from "bun:test";

import { validateEvent } from "@mirafive/protocol";

import type { ConsentChoice } from "../consent/types";
import { createMira } from "../mira";
import { fakeHost, RecordingStorage, tick } from "../test/fake-host";
import { type CreateExperiments, experimentsControl, VARIANT_WAIT_MS } from "./control";
import { createExperiments } from "./experiments";

const YES: ConsentChoice = { analytics: true, marketing: true };
const NO: ConsentChoice = { analytics: false, marketing: false };

interface Asked {
  key: string;
  experiments: string[];
  anonymous_id?: string;
  user_id?: string;
  held: Record<string, string>;
}

/** A page of the shop and an ingest that answers `/v1/experiments` with `answer`. */
function page(
  options: {
    url?: string;
    consent?: "auto" | ConsentChoice;
    storage?: RecordingStorage;
    answer?: (asked: Asked) => unknown;
    load?: () => Promise<CreateExperiments>;
    init?: boolean;
  } = {},
) {
  const fake = fakeHost({ url: options.url ?? "https://shop.example/", storage: options.storage });
  const asked: { body: Asked; init: RequestInit }[] = [];
  const answer =
    options.answer ??
    ((body: Asked) => ({
      experiments: Object.fromEntries(
        body.experiments.map((name) => [name, { variant: "video", counts: true }]),
      ),
    }));
  const send = fake.host.fetch.bind(fake.host);
  const ingest = async (url: string | URL | Request, init: RequestInit = {}) => {
    if (typeof url !== "string" || !url.endsWith("/v1/experiments")) return send(url, init);
    const body: Asked = JSON.parse(typeof init.body === "string" ? init.body : "{}");
    asked.push({ body, init });
    const given = await answer(body);
    return given instanceof Response ? given : Response.json(given);
  };
  fake.host.fetch = Object.assign(ingest, { preconnect: () => {} });
  const settings = {
    key: "mira_pk_test",
    host: "https://ingest.example",
    consent: options.consent ?? NO,
  };
  const mira = createMira(
    options.init === false ? undefined : settings,
    fake.host,
    undefined,
    undefined,
    undefined,
    undefined,
    experimentsControl(options.load ?? (async () => createExperiments)),
  );
  const exposures = async () => {
    await tick();
    await mira.flush();
    return fake.events().filter((event) => event.event === "$exposure");
  };
  return { fake, mira, asked, exposures, settings };
}

describe("variant", () => {
  test("asks without consent, and neither stores nor reads anything", async () => {
    const { mira, asked, fake, exposures } = page();
    expect(await mira.variant("hero")).toBe("video");
    mira.exposed("hero");
    mira.exposed("hero");
    const sent = await exposures();
    expect(sent.map((event) => event.properties)).toEqual([
      { experiment: "hero", variant: "video" },
    ]);
    expect(sent.flatMap((event) => validateEvent(event))).toEqual([]);
    expect(asked[0]?.body).toEqual({ key: "mira_pk_test", experiments: ["hero"], held: {} });
    expect(fake.storageReads()).toBe(0);
  });

  test("asks in one simple request for every test of a page, so nothing waits for a preflight", async () => {
    const { mira, asked } = page();
    expect(
      await Promise.all([mira.variant("hero"), mira.variant("price"), mira.variant("hero")]),
    ).toEqual(["video", "video", "video"]);
    expect(asked.map(({ body }) => body.experiments)).toEqual([["hero", "price"]]);
    expect(asked[0]?.init.headers).toBeUndefined();
    expect(asked[0]?.init.credentials).toBe("omit");
  });

  test("remembers the answer with consent: the next page shows it at once and asks behind it", async () => {
    const storage = new RecordingStorage();
    const first = page({ consent: YES, storage });
    expect(await first.mira.variant("hero")).toBe("video");
    expect(first.asked[0]?.body.anonymous_id).toBe(first.mira.anonymousId);

    // The test has ended meanwhile: this page still shows what the person knows, the one after the winner.
    const second = page({
      consent: YES,
      storage,
      answer: () => ({ experiments: { hero: { variant: "control", counts: false } } }),
    });
    expect(await second.mira.variant("hero")).toBe("video");
    expect(second.asked[0]?.body.held).toEqual({ hero: "video" });
    await tick();
    const third = page({ consent: YES, storage });
    expect(await third.mira.variant("hero")).toBe("control");
    third.mira.exposed("hero");
    expect(await third.exposures()).toEqual([]);
  });

  test("a no removes what was remembered", async () => {
    const storage = new RecordingStorage();
    const { mira } = page({ consent: YES, storage });
    await mira.variant("hero");
    expect(storage.data.get("mira_ab")).toContain("video");
    mira.consent(NO);
    expect(storage.data.has("mira_ab")).toBe(false);
  });

  test("waits for a banner that answers soon, and asks as that person", async () => {
    const { mira, asked } = page({ consent: "auto" });
    const answer = mira.variant("hero");
    await tick(60);
    mira.consent(YES);
    expect(await answer).toBe("video");
    expect(asked[0]?.body.anonymous_id).toBe(mira.anonymousId);
  });

  test("does not wait for a banner nobody answers", async () => {
    const { mira, asked } = page({ consent: "auto" });
    const before = performance.now();
    expect(await mira.variant("hero")).toBe("video");
    expect(performance.now() - before).toBeLessThan(VARIANT_WAIT_MS);
    expect(asked[0]?.body.anonymous_id).toBeUndefined();
  });

  test("is control and counts nobody when the ingest fails, refuses or talks nonsense", async () => {
    for (const answer of [
      () => Promise.reject(new Error("offline")),
      () => new Response("{}", { status: 402 }),
      () => ({ experiments: { hero: "video" } }),
      () => new Response("<html>"),
    ]) {
      const { mira, exposures } = page({ consent: YES, answer });
      expect(await mira.variant("hero")).toBe("control");
      mira.exposed("hero");
      expect(await exposures()).toEqual([]);
    }
  });

  test("a late answer is control, was never seen, and holds for the next page", async () => {
    const storage = new RecordingStorage();
    const slow = page({
      consent: YES,
      storage,
      answer: async () => {
        await tick(VARIANT_WAIT_MS + 60);
        return { experiments: { hero: { variant: "video", counts: true } } };
      },
    });
    expect(await slow.mira.variant("hero")).toBe("control");
    slow.mira.exposed("hero");
    await tick(120);
    expect(await slow.exposures()).toEqual([]);
    expect(await page({ consent: YES, storage }).mira.variant("hero")).toBe("video");
  });

  test("is control when its file is blocked", async () => {
    const { mira } = page({ load: () => Promise.reject(new Error("blocked")) });
    expect(await mira.variant("hero")).toBe("control");
  });

  test("may be asked before init, and hands the answer to a callback too", async () => {
    const { mira, settings } = page({ init: false });
    const heard: string[] = [];
    const answer = mira.variant("hero", (variant) => heard.push(variant));
    mira.init(settings);
    expect(await answer).toBe("video");
    expect(heard).toEqual(["video"]);
  });

  test("shows a chosen variant to whoever checks it, and counts nobody", async () => {
    const { mira, asked, exposures } = page({
      url: "https://shop.example/?mira_variant=price:monthly&mira_variant=hero:quote",
    });
    expect(await mira.variant("hero")).toBe("quote");
    mira.exposed("hero");
    expect(await exposures()).toEqual([]);
    expect(asked).toEqual([]);
  });

  test("an exposure before the answer counts once the answer is there", async () => {
    const { mira, exposures } = page();
    void mira.variant("hero");
    mira.exposed("hero");
    await tick(20);
    expect(await exposures()).toHaveLength(1);
    mira.exposed("never-asked");
    expect(await exposures()).toHaveLength(1);
  });
});
