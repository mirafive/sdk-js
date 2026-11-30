/** Parsed JSON and answers of any shape, read without trusting their shape. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** A field of any value, `undefined` when it has none. */
export const field = (value: unknown, key: string): unknown => Reflect.get(Object(value), key);
