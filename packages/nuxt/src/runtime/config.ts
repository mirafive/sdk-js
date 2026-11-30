/** A field of a runtime config object, which the app may have shaped any way. */
export const field = (value: unknown, name: string): unknown =>
  value && typeof value === "object" ? Reflect.get(value, name) : undefined;
