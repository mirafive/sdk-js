import { describe, expect, test } from "bun:test";

import { mira } from "./client";
import mirafive, { clientScript, type MirafiveOptions } from "./index";

function setup(command: string, options = {}) {
  const scripts: [string, string][] = [];
  const logs: string[] = [];
  mirafive(options).hooks["astro:config:setup"]({
    command,
    injectScript: (stage, content) => scripts.push([stage, content]),
    logger: { info: (message) => logs.push(message), warn: (message) => logs.push(message) },
  });
  return { scripts, logs };
}

describe("@mirafive/astro", () => {
  test("injects the client on every page of a build", () => {
    const { scripts } = setup("build", { consent: { analytics: true } });
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.[0]).toBe("page");
    expect(scripts[0]?.[1]).toContain(`import { start } from "@mirafive/astro/client";`);
    expect(scripts[0]?.[1]).toContain("import.meta.env.PUBLIC_MIRAFIVE_KEY");
    expect(scripts[0]?.[1]).toContain(`{"consent":{"analytics":true}}`);
  });

  test("sends from astro dev like the other SDKs, unless dev: false", () => {
    expect(setup("dev").scripts).toHaveLength(1);
    expect(setup("dev", { dev: false }).scripts).toHaveLength(0);
    expect(setup("dev", { dev: false }).logs[0]).toContain("dev: false");
    expect(setup("preview").scripts).toHaveLength(0);
  });

  test("takes the browser SDK's options that fit into a page", () => {
    const options: MirafiveOptions = {
      consent: "shopify",
      autocapture: { signals: false },
      debug: true,
    };
    // @ts-expect-error adapters are code, which a page's settings cannot carry
    const adapters: MirafiveOptions = { adapters: [] };
    // @ts-expect-error a callback is code too
    const callback: MirafiveOptions = { onAnonymousId: () => {} };
    // Plain JavaScript configs are not type-checked: code is left out of the page, with a warning.
    const loose = { ...options, ...adapters, ...callback, adapters: [{ detect: () => true }] };
    expect(clientScript(loose)).toContain(
      `start({ ...{"consent":"shopify","autocapture":{"signals":false},"debug":true}, key, host });`,
    );
    expect(setup("build", loose).logs).toEqual([
      "left out adapters, onAnonymousId: code cannot be written into a page's settings",
    ]);
  });

  test("refuses a secret key", () => {
    expect(() => mirafive({ key: "mira_sk_live" })).toThrow("secret key");
  });

  test("the script is valid JavaScript and escapes the options", () => {
    const script = clientScript({ key: 'mira_pk_"quoted"', host: "https://ingest.example" });
    expect(script).toContain(String.raw`"mira_pk_\"quoted\""`);
    expect(script).not.toContain("dev");
    // Parses as a module, and imports only the client.
    const { imports } = new Bun.Transpiler({ loader: "js" }).scan(script);
    expect(imports.map((item) => item.path)).toEqual(["@mirafive/astro/client"]);
  });
});

test("an A/B test shows the control where nothing is drawn, as in server rendering", async () => {
  expect(await mira.variant("hero-video")).toBe("control");
  expect(() => mira.exposed("hero-video")).not.toThrow();
});
