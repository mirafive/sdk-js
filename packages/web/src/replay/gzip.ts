/**
 * A chunk's body is a gzip member (RFC 1952). Compressed by the browser's own `CompressionStream`,
 * which runs off the main thread; there is no compression library. Without `CompressionStream`
 * (browsers before 2023) nothing is recorded.
 *
 * When the page is left there is no time to wait for a stream, and a beacon carries 64 KiB at most:
 * the rest of the recording is then compressed here, at once, to about a tenth. A small deflate of
 * its own, because it is needed for that one moment only. The first and mostly only run of a page
 * is a cold one: 128 KB take about 25 ms on a phone-speed CPU, 256 KB about 50.
 */

export const canCompress = (scope: { CompressionStream?: unknown } = globalThis) =>
  typeof scope.CompressionStream === "function";

/** Gzip by the browser, off the main thread. */
export async function compress(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

let table: Uint32Array | undefined;
function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Huffman codes go into the stream with their first bit first (RFC 1951, 3.1.1). */
const mirror = (value: number, length: number) => {
  let out = 0;
  for (let bit = 0; bit < length; bit += 1) out = (out << 1) | ((value >> bit) & 1);
  return out;
};

/** Deflate's fixed code of a literal or length symbol and its length (RFC 1951, 3.2.6). */
const fixed = (symbol: number): [code: number, length: number] =>
  symbol < 144
    ? [mirror(48 + symbol, 8), 8]
    : symbol < 256
      ? [mirror(256 + symbol, 9), 9]
      : symbol < 280
        ? [mirror(symbol - 256, 7), 7]
        : [mirror(symbol - 88, 8), 8];
let codes: [code: number, length: number][] | undefined;

/** The farthest a copy may reach back, and the longest one. */
const WINDOW = 32_768;
const LONGEST = 258;
const SLOT_BITS = 15;

/**
 * A gzip member made synchronously: one deflate block with the fixed codes. A copy is looked for at
 * the one place where the same four bytes were seen last, which finds most of what a recording
 * repeats and never searches long.
 */
export function gzipNow(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  codes ??= Array.from({ length: 288 }, (_, symbol) => fixed(symbol));
  const known = codes;
  // At worst every byte is a literal of nine bits.
  const out = new Uint8Array(10 + Math.ceil((bytes.length * 9 + 10) / 8) + 8);
  out.set([0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0xff]);
  let at = 10;
  let bits = 0;
  let held = 0;
  const put = (value: number, length: number) => {
    bits |= value << held;
    held += length;
    while (held >= 8) {
      out[at] = bits;
      at += 1;
      bits >>>= 8;
      held -= 8;
    }
  };
  const symbol = (value: number) => {
    const [code, length] = known[value]!;
    put(code, length);
  };

  /** Where each four bytes were seen last, by their hash. */
  const seen = new Int32Array(1 << SLOT_BITS).fill(-WINDOW - 1);
  const slot = (from: number) =>
    Math.imul(
      bytes[from]! | (bytes[from + 1]! << 8) | (bytes[from + 2]! << 16) | (bytes[from + 3]! << 24),
      0x9e3779b1,
    ) >>>
    (32 - SLOT_BITS);
  const last = bytes.length - 4;

  put(0b011, 3); // the last block, with the fixed codes
  let index = 0;
  while (index < bytes.length) {
    let length = 0;
    let distance = 0;
    if (index <= last) {
      const hash = slot(index);
      distance = index - seen[hash]!;
      seen[hash] = index;
      if (distance <= WINDOW) {
        const most = Math.min(LONGEST, bytes.length - index);
        while (length < most && bytes[index - distance + length] === bytes[index + length])
          length += 1;
      }
    }
    if (length < 4) {
      symbol(bytes[index]!);
      index += 1;
      continue;
    }
    const next = index + length;
    // Every second place of the copy is enough to be found again.
    for (index += 1; index < next && index <= last; index += 2) seen[slot(index)] = index;
    index = next;

    const over = length - 3;
    if (length === LONGEST) symbol(285);
    else if (over < 8) symbol(257 + over);
    else {
      const extra = 29 - Math.clz32(over);
      symbol(261 + 4 * extra + ((over >> extra) & 3));
      put(over & ((1 << extra) - 1), extra);
    }
    const back = distance - 1;
    if (back < 4) put(mirror(back, 5), 5);
    else {
      const extra = 30 - Math.clz32(back);
      put(mirror(2 + 2 * extra + ((back >> extra) & 1), 5), 5);
      put(back & ((1 << extra) - 1), extra);
    }
  }
  symbol(256);
  put(0, 7); // the last byte is filled up

  const view = new DataView(out.buffer);
  view.setUint32(at, crc32(bytes), true);
  view.setUint32(at + 4, bytes.length >>> 0, true);
  return out.slice(0, at + 8);
}
