/**
 * The device promise: without a clear "yes" nothing is stored, a "no" removes what an earlier "yes"
 * left, and a person who signed out leaves nothing for the next one, across pages and tabs.
 */
import { describe, expect, test } from "bun:test";

import { createMira, type MiraOptions } from "./mira";
import { replayControl } from "./replay/control";
import { fakeHost, RecordingStorage, tick, type FakeHost } from "./test/fake-host";

const base: MiraOptions = { key: "mira_pk_test", host: "https://ingest.example" };
const granted: MiraOptions = { ...base, consent: { analytics: true, marketing: true } };
const quiet: MiraOptions = { ...granted, autocapture: false };

/** What an earlier visit with consent left on the device. */
function earlierVisit(user = "alice") {
  const storage = new RecordingStorage();
  storage.data.set("mira_aid", "0190d6f0-0000-7000-8000-000000000001");
  storage.data.set("mira_uid", user);
  storage.data.set("mira_gid", "acme");
  storage.data.set("mira_q", "[]");
  storage.data.set("mira_replay", JSON.stringify({ answer: { session_id: "s1" }, seq: 3 }));
  storage.data.set("mira_replay_live", "1");
  return storage;
}

/** The browser tells every other tab of the site what one tab changed in `localStorage`. */
function tell(tab: FakeHost, key: string | null) {
  tab.host.dispatchEvent(
    Object.assign(new Event("storage"), {
      key,
      newValue: key === null ? null : (tab.storage.data.get(key) ?? null),
    }),
  );
}
const KEYS = ["mira_uid", "mira_gid", "mira_aid", "mira_q"];

describe("Consent Mode defaults that differ by region", () => {
  test("store nothing for a visitor who was not asked yet", async () => {
    const dataLayer: unknown[] = [
      ["consent", "default", { analytics_storage: "denied", region: ["DE", "AT", "FR"] }],
      ["consent", "default", { analytics_storage: "granted" }],
    ];
    const fake = fakeHost({ extra: { dataLayer } });
    const mira = createMira(base, fake.host);
    await tick(20);
    expect(mira.status.analytics).toBe("unknown");
    expect(fake.storage.data.size).toBe(0);
    // The visitor's own answer counts.
    dataLayer.push(["consent", "update", { analytics_storage: "granted" }]);
    expect(mira.status.analytics).toBe("granted");
    expect(fake.storage.data.has("mira_aid")).toBe(true);
  });
});

describe('a "no"', () => {
  test("at the start of a page deletes what an earlier visit stored, without reading it", async () => {
    const storage = earlierVisit();
    const fake = fakeHost({ storage });
    const mira = createMira(
      { ...base, consent: { analytics: false, marketing: false } },
      fake.host,
      undefined,
      replayControl(() => Promise.reject(new Error("never loaded without consent"))),
    );
    expect([...storage.data.keys()]).toEqual([]);
    expect(fake.storageReads()).toBe(0);
    mira.track("declined");
    await mira.flush();
    for (const event of fake.events()) {
      expect(event.anonymous_id).toBeUndefined();
      expect(event.user_id).toBeUndefined();
    }
  });

  test("not answered yet is no no: what is stored stays, unread", () => {
    const storage = earlierVisit();
    const before = [...storage.data];
    const fake = fakeHost({ storage });
    createMira({ ...base, consent: { analytics: "unknown" } }, fake.host);
    expect([...storage.data]).toEqual(before);
    expect(fake.storageReads()).toBe(0);
  });

  test("in another tab ends the consent here too", async () => {
    const storage = new RecordingStorage();
    const [first, second] = [fakeHost({ storage }), fakeHost({ storage })];
    const [a, b] = [createMira(quiet, first.host), createMira(quiet, second.host)];
    expect(b.anonymousId).toBe(a.anonymousId);
    a.consent({ analytics: false, marketing: false });
    for (const key of KEYS) tell(second, key);
    expect(b.status.analytics).toBe("denied");
    expect(b.anonymousId).toBeUndefined();
    b.track("after_the_no");
    await b.flush();
    await tick(600);
    expect(storage.data.size).toBe(0);
    expect(second.events().at(-1)).not.toHaveProperty("anonymous_id");
  });

  test("while a page lay in the back-forward cache ends its consent when it returns", () => {
    const storage = new RecordingStorage();
    const [first, second] = [fakeHost({ storage }), fakeHost({ storage })];
    const [a, b] = [createMira(quiet, first.host), createMira(quiet, second.host)];
    a.consent({ analytics: false });
    // A cached page hears no storage event.
    second.host.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    expect(b.status.analytics).toBe("denied");
  });
});

test("a site that clears its own storage withdraws nothing", () => {
  const storage = new RecordingStorage();
  const fake = fakeHost({ storage });
  const mira = createMira(quiet, fake.host);
  const id = mira.anonymousId;
  storage.data.clear();
  tell(fake, null);
  tell(fake, "cart");
  expect(mira.anonymousId).toBe(id);
});

describe("a sign-out", () => {
  test("in another tab gives this tab the new ids", async () => {
    const storage = new RecordingStorage();
    const [first, second] = [fakeHost({ storage }), fakeHost({ storage })];
    const [a, b] = [createMira(quiet, first.host), createMira(quiet, second.host)];
    a.identify("alice");
    a.group("acme");
    for (const key of KEYS) tell(second, key);
    b.track("still_alice");
    a.reset();
    for (const key of KEYS) tell(second, key);
    b.track("after_logout");
    await b.flush();
    const [before, after] = second.events();
    expect(before).toMatchObject({ user_id: "alice", group_id: "acme" });
    expect(after).not.toHaveProperty("user_id");
    expect(after).not.toHaveProperty("group_id");
    expect(after?.anonymous_id).toBe(a.anonymousId);
    expect(after?.anonymous_id).not.toBe(before?.anonymous_id);
  });

  test("takes the person's traits from the device, also while nothing can be sent", async () => {
    const fake = fakeHost();
    // However soon it tries again.
    fake.responses.push(...Array<"network">(50).fill("network"));
    const mira = createMira(quiet, fake.host);
    mira.identify("alice", { email: "ada@example.com", phone: "+49 151 23456789" });
    await mira.flush();
    await tick(600);
    expect(fake.storage.data.get("mira_q")).toContain("ada@example.com");
    mira.reset();
    await tick(600);
    // The event waits, without what it says about her.
    expect(fake.storage.data.get("mira_q")).toContain('"user_id":"alice"');
    expect(fake.storage.data.get("mira_q")).not.toContain("ada@example.com");
    expect(fake.storage.data.get("mira_q")).not.toContain("151");
    // Memory still has it, for the ingest.
    mira.identify("bob", { email: "bob@example.com" });
    fake.visibility("hidden");
    const sent = fake.beacons.flatMap((beacon) => beacon.body.events);
    expect(sent[0]).toMatchObject({ user_id: "alice", traits: { email: "ada@example.com" } });
    expect(fake.storage.data.get("mira_q")).toContain("bob@example.com");
    expect(fake.storage.data.get("mira_q")).not.toContain("ada@example.com");
  });

  test("before the banner's answer removes the stored ids at once", () => {
    const storage = earlierVisit();
    const fake = fakeHost({ storage });
    const mira = createMira({ ...base, consent: { analytics: "unknown" } }, fake.host);
    mira.reset();
    expect(storage.data.has("mira_uid")).toBe(false);
    expect(storage.data.has("mira_aid")).toBe(false);
    expect(fake.storageReads()).toBe(0);
  });
});
