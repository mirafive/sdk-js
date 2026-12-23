/** Who is signed in, who is not any more, and who is somebody else: across page loads and consent. */
import { describe, expect, spyOn, test } from "bun:test";

import { eventIdFor, validateEvent } from "@mirafive/protocol";

import { createMira, type MiraOptions } from "./mira";
import { fakeHost, RecordingStorage } from "./test/fake-host";

const base: MiraOptions = {
  key: "mira_pk_test",
  host: "https://ingest.example",
  autocapture: false,
};
const granted: MiraOptions = { ...base, consent: { analytics: true } };
const DEVICE = "0190d6f0-0000-7000-8000-000000000001";

/** A device on which `user` signed in on an earlier page; without one, an anonymous visitor's. */
function device(user?: string) {
  const storage = new RecordingStorage();
  storage.data.set("mira_aid", DEVICE);
  if (user) storage.data.set("mira_uid", user);
  if (user) storage.data.set("mira_gid", "acme");
  return storage;
}

describe("identify(null): nobody is signed in", () => {
  test("forgets the user an earlier page stored, and gives the next person ids of their own", async () => {
    const storage = device("alice");
    const fake = fakeHost({ storage });
    const mira = createMira(granted, fake.host);
    // A logout with a page load: the server renders the page for nobody.
    mira.identify(null);
    mira.track("viewed");
    mira.identify("bob");
    await mira.flush();
    const [viewed, bob] = fake.events();
    expect(viewed).not.toHaveProperty("user_id");
    expect(viewed).not.toHaveProperty("group_id");
    expect(viewed?.anonymous_id).not.toBe(DEVICE);
    expect(bob).toMatchObject({ type: "identify", user_id: "bob" });
    expect(bob?.anonymous_id).not.toBe(DEVICE);
    expect(storage.data.get("mira_uid")).toBe("bob");
  });

  test("said before the banner answered, it holds once consent arrives", async () => {
    const storage = device("alice");
    const fake = fakeHost({ storage });
    const mira = createMira({ ...base, consent: { analytics: "unknown" } }, fake.host);
    mira.identify(null);
    expect(fake.storageReads()).toBe(0);
    mira.consent({ analytics: true });
    mira.track("viewed");
    await mira.flush();
    const viewed = fake.events().at(-1);
    expect(viewed).not.toHaveProperty("user_id");
    expect(viewed).not.toHaveProperty("group_id");
    expect(viewed?.anonymous_id).not.toBe(DEVICE);
    expect(storage.data.has("mira_uid")).toBe(false);
  });

  test("said on every page, a visitor who never signed in keeps their id", () => {
    for (const consent of [{ analytics: true }, { analytics: "unknown" as const }]) {
      const fake = fakeHost({ storage: device() });
      const mira = createMira({ ...base, consent }, fake.host);
      mira.identify(null);
      mira.consent({ analytics: true });
      mira.identify(null);
      expect(mira.anonymousId).toBe(DEVICE);
    }
  });

  test("sends no event", async () => {
    const fake = fakeHost({ storage: device("alice") });
    const mira = createMira(granted, fake.host);
    mira.identify(null);
    await mira.flush();
    expect(fake.events()).toEqual([]);
  });

  test("not said, the stored user stays: the page may still be loading its session", async () => {
    const fake = fakeHost({ storage: device("alice") });
    const mira = createMira(granted, fake.host);
    mira.track("viewed");
    await mira.flush();
    expect(fake.events()[0]).toMatchObject({ user_id: "alice", anonymous_id: DEVICE });
  });
});

describe("somebody else signs in", () => {
  test("on this page or a later one, they get an anonymous id of their own", async () => {
    const fake = fakeHost({ storage: device("alice") });
    const mira = createMira(granted, fake.host);
    mira.identify("bob");
    mira.identify("carol");
    await mira.flush();
    const ids = fake.events().map((event) => event.anonymous_id);
    expect(new Set([DEVICE, ...ids]).size).toBe(3);
    expect(fake.events().map((event) => event.group_id)).toEqual([undefined, undefined]);
  });

  test("before the banner answered, too", async () => {
    const fake = fakeHost({ storage: device("alice") });
    const mira = createMira({ ...base, consent: { analytics: "unknown" } }, fake.host);
    mira.identify("bob");
    mira.consent({ analytics: true });
    await mira.flush();
    const identify = fake.events().find((event) => event.type === "identify");
    expect(identify?.user_id).toBe("bob");
    expect(identify?.anonymous_id).not.toBe(DEVICE);
  });

  test("the same user, or a visitor signing in, keeps the id and so the visit's source", async () => {
    for (const user of ["alice", undefined]) {
      const fake = fakeHost({ storage: device(user) });
      const mira = createMira(granted, fake.host);
      mira.identify("alice", { plan: "pro" });
      // oxlint-disable-next-line no-await-in-loop -- one device after the other
      await mira.flush();
      expect(fake.events()[0]).toMatchObject({ user_id: "alice", anonymous_id: DEVICE });
    }
  });
});

test("group traits given before consent are sent once it is given", async () => {
  const fake = fakeHost();
  const mira = createMira({ ...base, consent: { analytics: false } }, fake.host);
  mira.identify("u1", { plan: "pro" });
  mira.group("acme", { name: "Acme GmbH", seats: 12 });
  await mira.flush();
  expect(fake.events()).toEqual([]);
  mira.consent({ analytics: true });
  await mira.flush();
  expect(fake.events().map((event) => [event.event, event.group_id, event.traits])).toEqual([
    ["$identify", "acme", { plan: "pro" }],
    ["$group", "acme", { name: "Acme GmbH", seats: 12 }],
  ]);
});

describe("track with an event id", () => {
  test("sends the id the server uses for the same fact", async () => {
    const fake = fakeHost();
    const mira = createMira(granted, fake.host);
    const eventId = await eventIdFor("order:123:paid");
    mira.track("purchase", { total: 19.99 }, { eventId: eventId.toUpperCase() });
    mira.track("purchase");
    await mira.flush();
    const [named, own] = fake.events();
    expect(named?.event_id).toBe(eventId);
    expect(own?.event_id).not.toBe(eventId);
    for (const event of fake.events()) expect(validateEvent(event)).toEqual([]);
  });

  test("refuses an id that is no UUID, as every server SDK does", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const fake = fakeHost();
    const mira = createMira({ ...granted, debug: true }, fake.host);
    mira.track("purchase", {}, { eventId: "order-123" });
    await mira.flush();
    expect(fake.events()).toEqual([]);
    expect(String(warn.mock.calls[0]?.[0])).toContain("eventId");
    warn.mockRestore();
  });
});
