import { buildPackage, bundle } from "../../scripts/build-package";
import { readManifest } from "../../scripts/manifest";

const dir = import.meta.dir;
const { mira } = await readManifest(dir);

// The module runs in Node at build time. The runtime files go to dist/runtime, the folder Nitro
// inlines, so a chunk they share stays inside it: Nitro and the browser plugin on their targets.
await buildPackage(dir, { entries: ["src/index.ts"], target: "node" });
for (const [entries, target] of [
  [["src/runtime/server.ts", "src/runtime/nitro.ts"], "node"],
  [["src/runtime/plugin.ts", "src/runtime/composables.ts"], "browser"],
] as const) {
  await bundle({
    entrypoints: entries.map((entry) => `${dir}/${entry}`),
    root: `${dir}/src/runtime`,
    outdir: `${dir}/dist/runtime`,
    format: "esm",
    target,
    packages: "external",
    external: mira?.external ?? [],
    splitting: true,
    sourcemap: "linked",
  });
}
