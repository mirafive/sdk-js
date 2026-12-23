import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import { isDateTime, validateBatch, validateEvent } from "./validate";

const dir = `${import.meta.dir}/../fixtures/batches`;
const read = (kind: string) =>
  readdirSync(`${dir}/${kind}`).map((file) => [file, require(`${dir}/${kind}/${file}`)] as const);

describe("fixtures", () => {
  test.each(read("valid"))("%s is accepted", (_, batch) => {
    expect(validateBatch(batch)).toEqual([]);
  });

  test.each(read("invalid"))("%s is rejected", (_, batch) => {
    expect(validateBatch(batch).length).toBeGreaterThan(0);
  });
});

const paths = (event: unknown) => validateEvent(event).map((issue) => issue.path);

describe("validateEvent", () => {
  test("names where the problem is", () => {
    expect(
      validateEvent({
        event_id: "0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b7c",
        type: "track",
        event: "$revenue",
        revenue: { amount: 19.99, currency: "EUR" },
      }),
    ).toEqual([{ path: "revenue.amount", message: "expected an integer" }]);
  });

  test("checks an order's details and still ignores the deprecated fee", () => {
    const revenue = {
      event_id: "0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b7c",
      type: "track",
      event: "$revenue",
    };
    expect(
      validateEvent({ ...revenue, revenue: { amount: 1999, currency: "EUR", fee: 1.5, tax: 160 } }),
    ).toEqual([]);
    expect(
      validateEvent({
        ...revenue,
        revenue: {
          amount: 1999,
          currency: "EUR",
          items: [{ product: "SKU", price: 1, quantity: 0 }],
        },
      }),
    ).toEqual([{ path: "revenue.items.0.quantity", message: "expected 1 to 1000000" }]);
  });

  test("names a custom external id's problem", () => {
    expect(
      validateEvent({
        event_id: "0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b7c",
        type: "identify",
        event: "$identify",
        external_ids: { "custom:hubspot": "  ", "custom:CRM": "1" },
      }),
    ).toEqual([
      {
        path: "external_ids.custom:hubspot",
        message: "at least 1 character besides whitespace",
      },
      {
        path: "external_ids.custom:CRM",
        message: "a custom type is custom: and a lowercase slug of up to 40 characters",
      },
    ]);
  });

  test("page_event_id is a hint: a malformed one is no problem, as the ingest drops it", () => {
    const engagement = {
      event_id: "0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b7c",
      type: "track",
      event: "$engagement",
    };
    expect(
      validateEvent({ ...engagement, page_event_id: "0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b01" }),
    ).toEqual([]);
    expect(validateEvent({ ...engagement, page_event_id: "not-a-uuid" })).toEqual([]);
    expect(validateEvent({ ...engagement, page_event_id: 7 })).toEqual([]);
  });

  test("checks a touchpoint's properties", () => {
    expect(
      validateEvent({
        event_id: "0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b7c",
        type: "track",
        event: "$touchpoint",
        properties: { kind: "survey", source: "  " },
      }),
    ).toEqual([{ path: "properties.source", message: "a touchpoint needs a channel or a source" }]);
  });

  describe("$retract", () => {
    const retract = {
      event_id: "0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b7c",
      type: "track",
      event: "$retract",
    };
    const withdrawn = "01a1c5c5-0265-7282-b7ba-5061593b6ceb";

    test("names the withdrawn event and may give a reason", () => {
      expect(validateEvent({ ...retract, properties: { event_id: withdrawn } })).toEqual([]);
      expect(
        validateEvent({ ...retract, properties: { event_id: withdrawn, reason: "spam" } }),
      ).toEqual([]);
    });

    test("refuses a missing or malformed id, an unknown reason or key, and a non-track type", () => {
      expect(paths({ ...retract })).toEqual(["properties.event_id"]);
      expect(paths({ ...retract, properties: { event_id: "case-81" } })).toEqual([
        "properties.event_id",
      ]);
      expect(paths({ ...retract, properties: { event_id: withdrawn, reason: "merged" } })).toEqual([
        "properties.reason",
      ]);
      expect(paths({ ...retract, properties: { event_id: withdrawn, note: "x" } })).toEqual([
        "properties",
      ]);
      expect(paths({ ...retract, type: "identify", properties: { event_id: withdrawn } })).toEqual([
        "type",
      ]);
    });
  });
});

test("isDateTime needs seconds and an offset", () => {
  expect(isDateTime("2026-11-08T12:00:00Z")).toBe(true);
  expect(isDateTime("2026-11-08T12:00:00.123+01:00")).toBe(true);
  expect(isDateTime("2026-11-08T12:00Z")).toBe(false);
  expect(isDateTime("2026-11-08T12:00:00")).toBe(false);
  expect(isDateTime("2026-02-30T12:00:00Z")).toBe(false);
});

/** A batch of events with 60 properties each. */
const large = (count: number, text: string) => ({
  events: Array.from({ length: count }, () => ({
    event_id: "2f1c1c1e-9a3b-8c4d-8e5f-0123456789ab",
    type: "track",
    event: "large",
    properties: Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`k${index}`, text])),
  })),
});

test("a batch over the ingest's body limit is refused, by its UTF-8 bytes", () => {
  expect(validateBatch(large(4, "x".repeat(2_048)))).toEqual([]);
  expect(validateBatch(large(5, "x".repeat(2_048)))).toEqual([
    { path: "", message: "a batch is at most 512 KiB, this one has 604 KiB" },
  ]);
  // As many characters as the first one, twice the bytes.
  expect(validateBatch(large(4, "ü".repeat(2_048)))).toHaveLength(1);
});
