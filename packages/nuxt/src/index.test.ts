import { describe, expect, test } from "bun:test";

import mirafive, { type ModuleOptions, type NuxtLike } from "./index";

type Handler = (...args: never[]) => unknown;

function fakeNuxt(mirafiveConfig?: NuxtLike["options"]["mirafive"]) {
  const hooks = new Map<string, Handler>();
  const nuxt: NuxtLike = {
    options: {
      runtimeConfig: { public: {} },
      plugins: ["~/plugins/user.ts"],
      build: { transpile: [] },
      mirafive: mirafiveConfig,
    },
    hook: (name, handler) => hooks.set(name, handler),
  };
  // Nuxt calls a hook with the value it is about; so does this.
  const call = <T>(name: string, value: T): T => {
    const handler = hooks.get(name);
    if (handler) Reflect.apply(handler, undefined, [value]);
    return value;
  };
  return { nuxt, call };
}

describe("@mirafive/nuxt", () => {
  test("puts the public options in public runtime config and the secret key in private", () => {
    const { nuxt } = fakeNuxt({ key: "mira_pk_1", secretKey: "mira_sk_1", debug: true });
    mirafive({ host: "https://ingest.example", consent: "shopify" }, nuxt);
    expect(nuxt.options.runtimeConfig.public.mirafive).toEqual({
      key: "mira_pk_1",
      host: "https://ingest.example",
      consent: "shopify",
      debug: true,
    });
    expect(nuxt.options.runtimeConfig.mirafive).toEqual({ secretKey: "mira_sk_1" });
  });

  test("takes every option of the browser SDK that fits into runtime config", () => {
    const options: ModuleOptions = {
      consent: "auto",
      autocapture: { signals: false },
      debug: true,
      handoffLinks: true,
    };
    const { nuxt } = fakeNuxt(options);
    mirafive({}, nuxt);
    expect(nuxt.options.runtimeConfig.public.mirafive).toMatchObject(options);
  });

  test("keeps runtime config the app set and writes empty keys for NUXT_ overrides", () => {
    const { nuxt } = fakeNuxt();
    nuxt.options.runtimeConfig.public.mirafive = { key: "mira_pk_from_app" };
    mirafive({}, nuxt);
    expect(nuxt.options.runtimeConfig.public.mirafive).toEqual({
      key: "mira_pk_from_app",
      host: "",
    });
    expect(nuxt.options.runtimeConfig.mirafive).toEqual({ secretKey: "" });
  });

  test("refuses a secret key where the browser would see it, wherever it was set", () => {
    expect(() => mirafive({}, fakeNuxt({ key: "mira_sk_oops" }).nuxt)).toThrow("secret key");
    expect(() => mirafive({ key: "mira_sk_oops" }, fakeNuxt().nuxt)).toThrow("secret key");

    const { nuxt } = fakeNuxt({ key: "mira_pk_1" });
    nuxt.options.runtimeConfig.public.mirafive = { key: "mira_sk_in_runtime_config" };
    expect(() => mirafive({}, nuxt)).toThrow("runtimeConfig.public.mirafive.key");
  });

  test("adds its plugin first, the auto-imports and the Nitro parts", () => {
    const { nuxt, call } = fakeNuxt({ key: "mira_pk_1" });
    mirafive({}, nuxt);
    expect(nuxt.options.plugins[0]).toMatchObject({ mode: "all" });
    const [plugin] = nuxt.options.plugins;
    expect(typeof plugin === "object" ? plugin.src : plugin).toEndWith("runtime/plugin.js");
    expect(nuxt.options.plugins[1]).toBe("~/plugins/user.ts");
    expect(String(nuxt.options.build.transpile[0])).toEndWith("runtime");

    const imports = call<{ name: string; from: string }[]>("imports:extend", []);
    expect(imports.map((item) => item.name)).toEqual([
      "useMira",
      "useIdentify",
      "useTrackOnMount",
      "useVariant",
      "eventIdFor",
    ]);

    const nitro = call<{
      plugins?: string[];
      imports?: { imports?: { name: string }[] };
      externals?: { inline?: (string | RegExp)[] };
    }>("nitro:config", {});
    expect(nitro.plugins?.[0]).toEndWith("runtime/nitro.js");
    expect(nitro.imports?.imports?.map((item) => item.name)).toEqual([
      "useServerMira",
      "eventIdFor",
      "MiraError",
    ]);
    expect(String(nitro.externals?.inline?.[0])).toEndWith("runtime");
  });

  test("tells Nuxt its name and config key", async () => {
    expect(await mirafive.getMeta()).toMatchObject({
      name: "@mirafive/nuxt",
      configKey: "mirafive",
    });
  });
});
