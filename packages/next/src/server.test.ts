import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname } from "node:path";

// Which file a bundler takes for `@mirafive/next/server` follows package.json's export
// conditions, so this bundles an import of it the way an app's build does (needs `bun run build`).
async function bundleFor(target: "browser" | "node") {
  const result = await Bun.build({
    entrypoints: [`${import.meta.dir}/test/server-import.ts`],
    target,
    external: ["@mirafive/node", "next/server.js", "react"],
  });
  expect(result.success).toBe(true);
  return (await Promise.all(result.outputs.map((output) => output.text()))).join("\n");
}

test("on React 18, which has no `cache`, it loads and flushes after the response", async () => {
  // Bundled with stand-ins of its own, so no other test sees them.
  const stubs: Record<string, string> = {
    react: "export const createElement = () => null;",
    "next/server.js": "export const after = (task) => void globalThis.afterResponse.push(task);",
  };
  const afterResponse: (() => Promise<void>)[] = [];
  Reflect.set(globalThis, "afterResponse", afterResponse);
  const { outputs } = await Bun.build({
    entrypoints: [`${import.meta.dir}/server.ts`],
    target: "node",
    plugins: [
      {
        name: "react-18",
        setup(build) {
          build.onResolve({ filter: /^(react|next\/server\.js)$/ }, ({ path }) => ({
            path,
            namespace: "stub",
          }));
          build.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({
            contents: stubs[path] ?? "",
            loader: "js",
          }));
        },
      },
    ],
  });
  const file = `${await mkdtemp(`${tmpdir()}/mirafive-next-`)}/server.mjs`;
  await Bun.write(file, (await outputs[0]?.text()) ?? "");
  const { mira }: typeof import("./server") = await import(file);
  await rm(dirname(file), { recursive: true });

  const batches: string[] = [];
  mira({
    secretKey: "mira_sk_test",
    flushIntervalMs: 60_000,
    fetch: async (_url, init) => {
      batches.push(typeof init.body === "string" ? init.body : "");
      return Response.json({ accepted: 1, duplicates: 0, rejected: [] }, { status: 202 });
    },
  }).track({ event: "order_paid", userId: "u1" });
  expect(batches).toEqual([]);
  await afterResponse[0]?.();
  expect(batches.join()).toContain("order_paid");
  Reflect.deleteProperty(globalThis, "afterResponse");
});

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
