/**
 * `@mirafive/astro`: MIRA FIVE for Astro, as an integration.
 *
 * ```ts
 * // astro.config.mjs
 * import mirafive from "@mirafive/astro";
 *
 * export default defineConfig({ integrations: [mirafive()] }); // reads PUBLIC_MIRAFIVE_KEY
 * ```
 *
 * Every page gets the browser SDK, bundled by Astro (no third-party script tag), under `astro dev`
 * too unless `dev: false`. Your own scripts use the same client:
 * `import { mira } from "@mirafive/astro/client"`.
 */
import type { MiraOptions } from "@mirafive/web";

/** Whether a value can hold a function, which JSON (and so the page's script) drops. */
type HasFunction<T> = T extends (...args: never[]) => unknown
  ? true
  : T extends object
    ? true extends { [K in keyof T]-?: HasFunction<NonNullable<T[K]>> }[keyof T]
      ? true
      : false
    : false;

/** The browser SDK's options that survive JSON: functions and adapters cannot be written into a page. */
type Serializable<T> = {
  [K in keyof T as HasFunction<NonNullable<T[K]>> extends false ? K : never]: T[K];
};

export interface MirafiveOptions extends Partial<Omit<Serializable<MiraOptions>, "key">> {
  /** The project's public key (`mira_pk_…`). Default: `PUBLIC_MIRAFIVE_KEY`. */
  key?: string;
  /** Ingest origin. Default: `PUBLIC_MIRAFIVE_HOST`, else `https://events.mirafive.io`. */
  host?: string;
  /** Send from `astro dev` too, like a build. Default `true`; `false` keeps local work out. */
  dev?: boolean;
}

/** The parts of Astro's integration API this package uses. Compatible with `AstroIntegration`. */
export interface MirafiveIntegration {
  name: string;
  hooks: {
    "astro:config:setup": (params: {
      command: string;
      injectScript: (stage: "page", content: string) => void;
      logger: { info: (message: string) => void; warn: (message: string) => void };
    }) => void;
  };
}

const hasFunction = (value: unknown): boolean =>
  typeof value === "function" ||
  (typeof value === "object" && value !== null && Object.values(value).some(hasFunction));

/** The options a page's script can carry, and the names of those it cannot (code). */
function pageSettings(options: Record<string, unknown>) {
  const entries = Object.entries(options);
  return {
    settings: Object.fromEntries(entries.filter(([, value]) => !hasFunction(value))),
    left: entries.filter(([, value]) => hasFunction(value)).map(([name]) => name),
  };
}

/** The module Astro bundles into every page. */
export function clientScript({ key, host, dev: _, ...options }: MirafiveOptions): string {
  const settings = JSON.stringify(pageSettings(options).settings);
  return [
    `import { start } from "@mirafive/astro/client";`,
    `const key = ${JSON.stringify(key ?? "")} || import.meta.env.PUBLIC_MIRAFIVE_KEY;`,
    `const host = ${JSON.stringify(host ?? "")} || import.meta.env.PUBLIC_MIRAFIVE_HOST || undefined;`,
    `if (key) start({ ...${settings}, key, host });`,
    `else console.warn("MIRA FIVE: no public key: set PUBLIC_MIRAFIVE_KEY or pass { key } to mirafive(). Nothing is sent.");`,
  ].join("\n");
}

export default function mirafive(options: MirafiveOptions = {}): MirafiveIntegration {
  if (options.key?.startsWith("mira_sk_")) {
    throw new Error(
      "MIRA FIVE: the key passed to mirafive() is a secret key (mira_sk_…). It would ship to every browser: use the project's public key (mira_pk_…).",
    );
  }
  return {
    name: "@mirafive/astro",
    hooks: {
      "astro:config:setup": ({ command, injectScript, logger }) => {
        if (command === "dev" && options.dev === false) {
          logger.info("off under astro dev ({ dev: false })");
          return;
        }
        if (command !== "dev" && command !== "build") return;
        const { left } = pageSettings({ ...options });
        if (left.length) {
          logger.warn(`left out ${left.join(", ")}: code cannot be written into a page's settings`);
        }
        injectScript("page", clientScript(options));
      },
    },
  };
}
