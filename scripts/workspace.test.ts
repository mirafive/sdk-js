import { describe, expect, test } from "bun:test";

import { guideBody, guideSection } from "./agent-guide";
import { readWorkspace, root } from "./workspace";

const workspace = await readWorkspace();
const versions = new Map(workspace.map(({ manifest }) => [manifest.name, manifest.version]));

describe.each(workspace.map((entry) => [entry.folder, entry] as const))(
  "packages/%s",
  (_, entry) => {
    test("a VERSION constant equals the package.json version", async () => {
      const file = `${entry.dir}/src/version.ts`;
      if (!(await Bun.file(file).exists())) return;
      const module: Record<string, unknown> = await import(file);
      expect(module.VERSION).toBe(entry.manifest.version);
    });

    test("every workspace dependency's range includes the sibling it is tested with", () => {
      for (const ranges of [entry.manifest.dependencies, entry.manifest.devDependencies]) {
        for (const [name, spec] of Object.entries(ranges)) {
          const sibling = versions.get(name);
          if (!sibling) continue;
          expect(spec.startsWith("workspace:")).toBe(true);
          const range = spec.slice("workspace:".length);
          expect({ name, range, satisfied: Bun.semver.satisfies(sibling, range) }).toEqual({
            name,
            range,
            satisfied: true,
          });
        }
      }
    });

    test("points npm at its folder in this repository", async () => {
      const json: unknown = await Bun.file(`${entry.dir}/package.json`).json();
      expect(json).toMatchObject({
        repository: {
          url: "git+https://github.com/mirafive/sdk-js.git",
          directory: `packages/${entry.folder}`,
        },
        bugs: { url: "https://github.com/mirafive/sdk-js/issues" },
        homepage: `https://github.com/mirafive/sdk-js/tree/main/packages/${entry.folder}#readme`,
      });
    });

    test("ships AGENT_GUIDE.md, and the README's last section is its body", async () => {
      const json: unknown = await Bun.file(`${entry.dir}/package.json`).json();
      expect(json).toMatchObject({ files: expect.arrayContaining(["AGENT_GUIDE.md"]) });
      const guide = await Bun.file(`${entry.dir}/AGENT_GUIDE.md`).text();
      const readme = await Bun.file(`${entry.dir}/README.md`).text();
      expect(guide.startsWith(`# ${entry.manifest.name}: guide for coding agents\n\n`)).toBe(true);
      if (guideSection(readme) !== guideBody(guide)) {
        throw new Error(
          `packages/${entry.folder}/README.md differs from AGENT_GUIDE.md: edit the guide, then run bun run guide`,
        );
      }
    });

    test("ships the repository's LICENSE", async () => {
      expect(await Bun.file(`${entry.dir}/LICENSE`).text()).toBe(
        await Bun.file(`${root}/LICENSE`).text(),
      );
    });
  },
);
