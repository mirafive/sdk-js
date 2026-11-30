import { buildPackage, bundle } from "../../scripts/build-package";

await buildPackage(import.meta.dir);

// dist/cli.js, the `mirafive-validate` command.
await bundle({
  entrypoints: [`${import.meta.dir}/src/cli.ts`],
  outdir: `${import.meta.dir}/dist`,
  format: "esm",
  target: "node",
  banner: "#!/usr/bin/env node",
});
