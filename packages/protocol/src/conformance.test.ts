/**
 * The language-neutral fixtures every MIRA FIVE SDK runs (`fixtures/*.json`): this package's
 * helpers must give exactly their outputs.
 */
import { describe, expect, test } from "bun:test";

import externalIds from "../fixtures/external-ids.json";
import ids from "../fixtures/ids.json";
import order from "../fixtures/order.json";
import properties from "../fixtures/properties.json";
import { cleanExternalIds, cleanOrder, cleanProperties } from "./properties";
import { validateEvent } from "./validate";
import { LIMITS, personErasurePath } from "./wire";

describe("fixtures/properties.json", () => {
  test.each(properties.cases)("$name", (item) => {
    const maxKeys = "maxKeys" in item ? item.maxKeys : undefined;
    const output: unknown = cleanProperties(item.input, maxKeys);
    expect(output).toEqual(item.output);
  });
});

describe("fixtures/external-ids.json", () => {
  test.each(externalIds.cases)("$name", ({ input, output }) => {
    expect(cleanExternalIds(input) ?? null).toEqual(output);
  });
});

describe("fixtures/order.json", () => {
  test.each(order.cases)("$name", ({ input, output }) => {
    const result = cleanOrder(input);
    expect("order" in result ? result.order : null).toEqual(output);
  });
});

describe("fixtures/ids.json", () => {
  test("names the wire's id limit", () => {
    expect(ids.maxLength).toBe(LIMITS.idLength);
  });

  // What an SDK accepts, the ingest accepts too: it counts code points, never more than units.
  test.each(ids.ids)("$name", ({ value, accepted }) => {
    expect(value.length <= ids.maxLength).toBe(accepted);
    if (!accepted) return;
    for (const field of ["user_id", "anonymous_id", "group_id"]) {
      const event = { event_id: "0192d4a8-7b1c-7e8a-9c1d-2b3e4f5a6b7c", type: "track", event: "x" };
      expect(validateEvent({ ...event, [field]: value })).toEqual([]);
    }
  });

  test.each(ids.deletePerson.filter((item) => item.path))("deletePerson: $name", (item) => {
    expect(personErasurePath(item.userId)).toBe(item.path ?? "");
  });
});
