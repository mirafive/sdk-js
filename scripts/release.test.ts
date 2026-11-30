import { describe, expect, test } from "bun:test";

import { parseManifest } from "./manifest";
import { planRelease, releaseNotes } from "./release";
import { dependencyOrder, root } from "./workspace";

// The headings as the changelogs write them, with an em dash before the date.
const changelog = `# Changelog

## 2.6.0 \u2014 2026-11-28

- Behavior signals.

## 2.5.0 \u2014 2026-11-20

- Older.
`;

const candidate = (name: string, version: string) => ({
  name: `@mirafive/${name}`,
  version,
  folder: name,
  changelog: `## ${version} (2026-12-01)\n\n- ${name} ${version}\n`,
});

const entry = (name: string, dependencies: Record<string, string> = {}) => ({
  manifest: parseManifest(
    { name: `@mirafive/${name}`, version: "1.0.0", dependencies },
    `${name}/package.json`,
  ),
});

describe("releaseNotes", () => {
  test("takes the version's section up to the next one", () => {
    expect(releaseNotes(changelog, "2.6.0")).toBe("- Behavior signals.");
    expect(releaseNotes(changelog, "2.5.0")).toBe("- Older.");
  });

  test("does not take a version that only starts the same", () => {
    expect(releaseNotes("## 2.6.10\n\n- x\n", "2.6.1")).toBeUndefined();
  });
});

describe("planRelease", () => {
  test("releases only what npm does not have, in the order given", () => {
    const plan = planRelease(
      [candidate("protocol", "2.7.0"), candidate("web", "2.5.0"), candidate("react", "2.1.0")],
      (name) => name === "@mirafive/web",
    );
    expect(plan.map((release) => `${release.name}@${release.version}`)).toEqual([
      "@mirafive/protocol@2.7.0",
      "@mirafive/react@2.1.0",
    ]);
    expect(plan[0]?.notes).toBe("- protocol 2.7.0");
  });

  test("a prerelease goes to the next tag", () => {
    const [release] = planRelease([candidate("web", "3.0.0-beta.1")], () => false);
    expect(release?.distTag).toBe("next");
  });

  test("refuses a new version without its changelog section", () => {
    expect(() =>
      planRelease([{ ...candidate("node", "2.4.0"), changelog: "## 2.3.2\n" }], () => false),
    ).toThrow('packages/node/CHANGELOG.md has no "## 2.4.0" section');
  });

  test("an empty plan when every version is published", () => {
    expect(planRelease([candidate("web", "2.5.0")], () => true)).toEqual([]);
  });
});

describe("dependencyOrder", () => {
  test("puts every package after the workspace packages it uses", () => {
    const ordered = dependencyOrder([
      entry("next", {
        "@mirafive/react": "workspace:^2.0.3",
        "@mirafive/node": "workspace:^2.3.2",
      }),
      entry("react", { "@mirafive/web": "workspace:^2.1.1" }),
      entry("node", { "@mirafive/protocol": "workspace:^2.3.0" }),
      entry("web", { "@mirafive/protocol": "workspace:^2.6.0" }),
      entry("protocol"),
    ]).map((item) => item.manifest.name.slice("@mirafive/".length));
    expect(ordered).toEqual(["protocol", "node", "web", "react", "next"]);
  });

  test("refuses a cycle", () => {
    expect(() =>
      dependencyOrder([
        entry("a", { "@mirafive/b": "workspace:*" }),
        entry("b", { "@mirafive/a": "workspace:*" }),
      ]),
    ).toThrow("dependency cycle");
  });
});

describe("release.yml", () => {
  // npm 11 reads `release/x.tgz` as the GitHub repository release/x.tgz (run 46413503411).
  test("hands npm publish a file path, never something npm could read as a package spec", async () => {
    const workflow = await Bun.file(`${root}/.github/workflows/release.yml`).text();
    expect([...workflow.matchAll(/npm publish "([^"]+)"/g)].map((match) => match[1])).toEqual([
      "$file",
    ]);
    expect(workflow).toContain('file="./release/$tarball"');
  });
});
