import { buildPackage } from "../../scripts/build-package";

await buildPackage(import.meta.dir, {
  entries: [
    "src/index.ts",
    "src/runtime/plugin.ts",
    "src/runtime/composables.ts",
    "src/runtime/server.ts",
    "src/runtime/nitro.ts",
  ],
  target: "node",
});
