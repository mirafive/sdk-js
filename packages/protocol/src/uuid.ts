/**
 * UUIDv7 (RFC 9562): 48 bits of Unix milliseconds, then randomness. Ids sort by creation time,
 * which keeps ClickHouse inserts local and makes a retried batch easy to recognise.
 *
 * Monotonic within one page or process: when two ids fall into the same millisecond, the 12-bit `rand_a`
 * field is used as a counter (RFC 9562, section 6.2, method 1), so ids made in a loop still sort
 * in the order they were made. If the counter overflows, the timestamp is moved forward by 1 ms.
 */
let lastMs = 0;
let counter = 0;

const hex = (value: number, digits = 4) => value.toString(16).padStart(digits, "0");

export function uuidv7(now: number = Date.now()): string {
  const [variant = 0, a = 0, b = 0, c = 0, first = 0] = crypto.getRandomValues(new Uint16Array(5));
  if (now > lastMs) {
    lastMs = now;
    // Start each millisecond at a random point in the lower half, so there is room to count up.
    counter = first & 0x7ff;
  } else {
    counter += 1;
    if (counter > 0xfff) {
      lastMs += 1;
      counter = 0;
    }
  }
  const time = hex(lastMs, 12);
  return `${time.slice(0, 8)}-${time.slice(8)}-${hex(0x7000 | counter)}-${hex(0x8000 | (variant & 0x3fff))}-${hex(a)}${hex(b)}${hex(c)}`;
}
