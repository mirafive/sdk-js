import { useRuntimeConfig } from "#imports";

import { field } from "./config";
import { usedClient } from "./server";

interface EventLike {
  context: Record<string, unknown>;
  waitUntil?: (promise: Promise<unknown>) => void;
}

interface NitroAppLike {
  hooks: {
    hook: (name: "request" | "afterResponse", handler: (event: EventLike) => void) => unknown;
  };
}

const isSecretKey = (value: unknown) => typeof value === "string" && value.startsWith("mira_sk_");
const publicSettings = (config: unknown) => field(field(config, "public"), "mirafive");

/**
 * Sends a request's server events once its response is out, without holding the response. And
 * keeps a secret key that reached the public runtime config (`NUXT_PUBLIC_MIRAFIVE_KEY` at
 * runtime) out of the pages: it is blanked in each request's copy of the config, before the page
 * serializes it.
 */
export default function mirafiveNitroPlugin(nitroApp: NitroAppLike): void {
  if (isSecretKey(field(publicSettings(useRuntimeConfig()), "key"))) {
    console.error(
      "MIRA FIVE: runtimeConfig.public.mirafive.key (NUXT_PUBLIC_MIRAFIVE_KEY) is a secret key (mira_sk_…). It is kept out of the pages and the browser SDK stays off: set the public key (mira_pk_…) there, the secret key in NUXT_MIRAFIVE_SECRET_KEY, and rotate it in the dashboard if it was ever served.",
    );
    nitroApp.hooks.hook("request", (event) => {
      const settings = publicSettings(useRuntimeConfig(event));
      if (settings && typeof settings === "object") Reflect.set(settings, "key", "");
    });
  }
  nitroApp.hooks.hook("afterResponse", (event) => {
    const flushed = usedClient(event)?.flush();
    if (flushed) event.waitUntil?.(flushed);
  });
}
