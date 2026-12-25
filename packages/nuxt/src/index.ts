/**
 * `@mirafive/nuxt`: MIRA FIVE for Nuxt 3 and 4, as a module with no dependencies of its own.
 *
 * ```ts
 * // nuxt.config.ts
 * export default defineNuxtConfig({
 *   modules: ["@mirafive/nuxt"],
 *   mirafive: { key: "mira_pk_…" }, // or NUXT_PUBLIC_MIRAFIVE_KEY at runtime
 * });
 * ```
 *
 * Components get `useMira()`, `useIdentify()`, `useTrackOnMount()`, `useVariant()` and `eventIdFor()`, server
 * routes `useServerMira(event)`, `eventIdFor()` and `MiraError`; all are auto-imported. Pageviews on client-side navigation are captured on their own.
 */
import { fileURLToPath } from "node:url";

import type { MiraOptions } from "@mirafive/web";

export type {
  DeletePersonOptions,
  EventMap,
  GroupInput,
  IdentifyInput,
  MiraError,
  PersonErasure,
  RevenueInput,
  TouchpointInput,
  TrackInput,
} from "@mirafive/node";
export type { ConsentChoice, IdentifyOptions } from "@mirafive/web";

/** The browser SDK's options that fit in runtime config, and the server's secret key. */
export interface ModuleOptions extends Pick<
  MiraOptions,
  "consent" | "autocapture" | "debug" | "handoffLinks"
> {
  /** The project's public key (`mira_pk_…`). At runtime: `NUXT_PUBLIC_MIRAFIVE_KEY`. */
  key?: string;
  /** Ingest origin. Default `https://events.mirafive.io`. At runtime: `NUXT_PUBLIC_MIRAFIVE_HOST`. */
  host?: string;
  /**
   * Server only, for `useServerMira()`. Prefer `NUXT_MIRAFIVE_SECRET_KEY` or `MIRAFIVE_SECRET_KEY`
   * at runtime, so the key is not in your build.
   */
  secretKey?: string;
}

/** The parts of Nuxt this module touches: documented options and hooks only. */
export interface NuxtLike {
  options: {
    runtimeConfig: Record<string, unknown> & { public: Record<string, unknown> };
    plugins: (string | { src: string; mode?: "all" | "client" | "server" })[];
    build: { transpile: (string | RegExp)[] };
    mirafive?: ModuleOptions;
  };
  hook(name: string, handler: (...args: never[]) => unknown): unknown;
}

interface NitroConfigLike {
  plugins?: string[];
  imports?: false | { imports?: { name: string; from: string }[] };
  externals?: { inline?: (string | RegExp)[] };
}

const runtime = (file: string) => fileURLToPath(new URL(`./runtime/${file}`, import.meta.url));
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? { ...value } : {};
const isSecretKey = (value: unknown) => typeof value === "string" && value.startsWith("mira_sk_");

/** The module. Nuxt calls it with the inline options and the Nuxt instance. */
function mirafive(inlineOptions: ModuleOptions = {}, nuxt: NuxtLike): void {
  const { secretKey, ...browser } = { ...nuxt.options.mirafive, ...inlineOptions };
  const config = nuxt.options.runtimeConfig;

  // Written even when empty: Nuxt applies NUXT_* environment overrides only to keys that exist.
  const shared = { key: "", host: "", ...browser, ...record(config.public.mirafive) };
  if (isSecretKey(shared.key)) {
    throw new Error(
      "MIRA FIVE: the public key in your Nuxt config (mirafive.key or runtimeConfig.public.mirafive.key) is a secret key (mira_sk_…). It would ship to every browser: use the public key (mira_pk_…), put the secret key in NUXT_MIRAFIVE_SECRET_KEY, and rotate it in the dashboard if it was ever deployed.",
    );
  }
  config.public.mirafive = shared;
  config.mirafive = { secretKey: secretKey ?? "", ...record(config.mirafive) };

  const runtimeDir = fileURLToPath(new URL("./runtime", import.meta.url));
  nuxt.options.build.transpile.push(runtimeDir);
  // First, like @nuxt/kit does it, so the app's own plugins can already use useMira().
  nuxt.options.plugins.unshift({ src: runtime("plugin.js"), mode: "all" });

  nuxt.hook("imports:extend", (imports: { name: string; from: string }[]) => {
    for (const name of ["useMira", "useIdentify", "useTrackOnMount", "useVariant", "eventIdFor"])
      imports.push({ name, from: runtime("composables.js") });
  });

  nuxt.hook("nitro:config", (nitro: NitroConfigLike) => {
    nitro.plugins ??= [];
    nitro.plugins.push(runtime("nitro.js"));
    if (nitro.imports !== false) {
      nitro.imports ??= {};
      nitro.imports.imports ??= [];
      for (const name of ["useServerMira", "eventIdFor", "MiraError"])
        nitro.imports.imports.push({ name, from: runtime("server.js") });
    }
    nitro.externals ??= {};
    nitro.externals.inline ??= [];
    nitro.externals.inline.push(runtimeDir);
  });
}

/** How Nuxt names the module in logs and finds its config key. */
mirafive.getMeta = () =>
  Promise.resolve({
    name: "@mirafive/nuxt",
    configKey: "mirafive",
    compatibility: { nuxt: ">=3.13.0" },
  });

export default mirafive;
