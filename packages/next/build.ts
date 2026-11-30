import { buildPackage, bundle } from "../../scripts/build-package";

// The client entry runs in browsers, `server` on Node and edge runtimes, and `server.browser` is
// what browser bundlers get instead of `server`.
await buildPackage(import.meta.dir, { entries: ["src/index.ts"], target: "browser" });
for (const [entry, target] of [
  ["src/server.ts", "node"],
  ["src/server.browser.ts", "browser"],
] as const) {
  await bundle({
    entrypoints: [`${import.meta.dir}/${entry}`],
    root: `${import.meta.dir}/src`,
    outdir: `${import.meta.dir}/dist`,
    format: "esm",
    target,
    packages: "external",
    sourcemap: "linked",
  });
}
