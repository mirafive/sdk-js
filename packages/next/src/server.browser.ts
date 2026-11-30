// What browser bundlers get for `@mirafive/next/server` (the `browser` export condition): no
// server SDK in the bundle, the same names so the app's imports resolve, and a clear error where
// the mistake is.
const message =
  "MIRA FIVE: @mirafive/next/server was imported in browser code. It holds the secret key: use it in Server Components, Route Handlers, Server Actions and middleware, and @mirafive/next in Client Components.";

function refuse(): never {
  throw new Error(message);
}

export { refuse as eventIdFor, refuse as Mira, refuse as MiraError, refuse as mira };

refuse();
