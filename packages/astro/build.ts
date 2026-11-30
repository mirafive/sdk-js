import { buildPackage } from "../../scripts/build-package";

await buildPackage(import.meta.dir, { entries: ["src/index.ts", "src/client.ts"] });
