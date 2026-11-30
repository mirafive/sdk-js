import { describe, expect, test } from "bun:test";

// Which file a bundler takes for `@mirafive/next/server` follows package.json's export
// conditions, so this bundles an import of it the way an app's build does (needs `bun run build`).
async function bundleFor(target: "browser" | "node") {
  const result = await Bun.build({
    entrypoints: [`${import.meta.dir}/test/server-import.ts`],
    target,
    external: ["@mirafive/node", "next/server", "react"],
  });
  expect(result.success).toBe(true);
  return (await Promise.all(result.outputs.map((output) => output.text()))).join("\n");
}

describe("@mirafive/next/server in bundles", () => {
  test("a browser bundle gets the stub: no server SDK, an error at import", async () => {
    const code = await bundleFor("browser");
    expect(code).toContain("@mirafive/next/server was imported in browser code");
    expect(code).not.toContain("@mirafive/node");
    expect(code).not.toContain("after(");
  });

  test("a server bundle gets the client", async () => {
    const code = await bundleFor("node");
    expect(code).toContain(`from "@mirafive/node"`);
    expect(code).toContain("after(");
  });

  test("the stub throws when it is evaluated", async () => {
    expect(import("./server.browser")).rejects.toThrow(
      "@mirafive/next/server was imported in browser code",
    );
  });
});
