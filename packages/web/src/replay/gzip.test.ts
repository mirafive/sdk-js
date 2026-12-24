import { describe, expect, test } from "bun:test";

import { isGzip } from "@mirafive/protocol";

import { canCompress, compress, gzipNow } from "./gzip";

const encode = (value: string) => new TextEncoder().encode(value);
const text = (length: number) =>
  encode(Array.from({ length }, (_, index) => String.fromCharCode(32 + (index % 90))).join(""));

/** Numbers that look random and are the same in every run. */
const dice = (seed: number) => () => {
  seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
  return seed / 2 ** 32;
};
/** Bytes that repeat now and then, near and far: `symbols` different ones, copies of up to `copy`. */
function sample(seed: number, length: number, symbols: number, copy: number) {
  const roll = dice(seed);
  const bytes = new Uint8Array(length);
  for (let at = 0; at < length;) {
    if (at && roll() < 0.3) {
      const back = 1 + Math.floor(roll() ** 3 * Math.min(at, 70_000));
      for (let left = Math.ceil(roll() * copy); left && at < length; left -= 1, at += 1)
        bytes[at] = bytes[at - back]!;
    } else bytes[at++] = Math.floor(roll() * symbols);
  }
  return bytes;
}

describe("gzip made at once", () => {
  test("is valid gzip of any length", () => {
    for (const length of [0, 1, 2, 3, 4, 5, 257, 258, 259, 1000, 65_535, 65_536, 200_000]) {
      const bytes = text(length);
      const gzip = gzipNow(bytes);
      expect(isGzip(gzip) || length === 0).toBe(true);
      expect(Bun.gunzipSync(gzip)).toEqual(bytes);
    }
  });

  test("gives back every byte, whatever repeats and how far away", () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const bytes = sample(
        seed,
        (seed * 397) % 9_000,
        [2, 5, 64, 256][seed % 4]!,
        1 + (seed % 700),
      );
      expect(Buffer.from(Bun.gunzipSync(gzipNow(bytes))).equals(bytes)).toBe(true);
    }
    for (let seed = 1; seed <= 12; seed += 1) {
      const bytes = sample(seed, 150_000, [3, 64, 256][seed % 3]!, 900);
      expect(Buffer.from(Bun.gunzipSync(gzipNow(bytes))).equals(bytes)).toBe(true);
    }
  });

  test("copies from as far back as gzip allows, and not from farther", () => {
    for (const back of [32_767, 32_768, 32_769]) {
      const word = encode("the same words again");
      const bytes = new Uint8Array(back + word.length).fill(46);
      bytes.set(word);
      bytes.set(word, back);
      expect(Buffer.from(Bun.gunzipSync(gzipNow(bytes))).equals(bytes)).toBe(true);
    }
  });

  test("makes a recording small enough for a beacon", () => {
    const events = Array.from({ length: 700 }, (_, id) => ({
      type: 3,
      data: {
        source: 0,
        adds: [
          {
            parentId: id % 90,
            nextId: null,
            node: {
              type: 2,
              tagName: "li",
              id,
              attributes: { class: `card card--${id % 7}`, "data-id": `${id * 7919}` },
            },
          },
        ],
      },
      timestamp: 1_790_000_000_000 + id * 13,
    }));
    const bytes = encode(JSON.stringify(events));
    expect(bytes.length).toBeGreaterThan(120_000);
    expect(gzipNow(bytes).length).toBeLessThan(bytes.length / 6);
  });
});

test("the browser's CompressionStream makes the body", async () => {
  const bytes = text(50_000);
  const gzip = await compress(bytes);
  expect(isGzip(gzip)).toBe(true);
  expect(gzip.length).toBeLessThan(bytes.length);
  expect(Bun.gunzipSync(gzip)).toEqual(bytes);
});

test("without CompressionStream there is nothing to record with", () => {
  expect(canCompress({})).toBe(false);
  expect(canCompress({ CompressionStream: function CompressionStream() {} })).toBe(true);
});
