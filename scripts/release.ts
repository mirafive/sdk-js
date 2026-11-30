/**
 * Plans a release: every package whose version is not on npm yet, in dependency order (protocol,
 * then web and node, then the packages on them), each with its CHANGELOG.md section.
 *
 *   bun scripts/release.ts               prints the plan
 *   bun scripts/release.ts --pack <dir>  also packs the planned packages into <dir>
 *
 * It never publishes. The release workflow packs in a job without publishing rights; a separate
 * job publishes those tarballs with npm (provenance, trusted publishing), tags `<name>@<version>`
 * and creates the GitHub releases, from `<dir>/plan.tsv` and the notes beside it. Bun packs, so
 * `workspace:` and `catalog:` ranges become the real ones.
 */
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

import { pack } from "./verify-package";
import { dependencyOrder, readWorkspace } from "./workspace";

export interface Candidate {
  name: string;
  version: string;
  folder: string;
  changelog: string;
}

export interface Release {
  name: string;
  version: string;
  folder: string;
  /** The npm dist-tag: a prerelease never becomes `latest`. */
  distTag: "latest" | "next";
  notes: string;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The body of the `## <version>` section, whatever follows the version on its heading line. */
export function releaseNotes(changelog: string, version: string): string | undefined {
  const heading = new RegExp(`^## ${escape(version)}(?:\\s|$)`);
  const lines = changelog.split("\n");
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

/**
 * What to release: the candidates, already in dependency order, whose version npm does not have.
 * Every one of them needs its CHANGELOG.md section.
 */
export function planRelease(
  candidates: readonly Candidate[],
  published: (name: string, version: string) => boolean,
): Release[] {
  const releases: Release[] = [];
  const missing: string[] = [];
  for (const { name, version, folder, changelog } of candidates) {
    if (published(name, version)) continue;
    const notes = releaseNotes(changelog, version);
    if (notes === undefined) {
      missing.push(`packages/${folder}/CHANGELOG.md has no "## ${version}" section`);
      continue;
    }
    releases.push({
      name,
      version,
      folder,
      distTag: version.includes("-") ? "next" : "latest",
      notes,
    });
  }
  if (missing.length) throw new Error(missing.join("\n"));
  return releases;
}

async function onNpm(name: string, version: string): Promise<boolean> {
  const response = await fetch(
    `https://registry.npmjs.org/${name.replace("/", "%2f")}/${encodeURIComponent(version)}`,
  );
  if (response.status === 404) return false;
  if (response.ok) return true;
  throw new Error(`npm answered ${response.status} for ${name}@${version}`);
}

if (import.meta.main) {
  const packIndex = Bun.argv.indexOf("--pack");
  const packInto = packIndex > 0 ? Bun.argv[packIndex + 1] : undefined;
  if (packIndex > 0 && !packInto) throw new Error("--pack needs a directory");

  const workspace = dependencyOrder(await readWorkspace());
  const candidates = await Promise.all(
    workspace.map(async ({ folder, dir, manifest }) => {
      const file = Bun.file(`${dir}/CHANGELOG.md`);
      return {
        name: manifest.name,
        version: manifest.version,
        folder,
        changelog: (await file.exists()) ? await file.text() : "",
      };
    }),
  );
  const onRegistry = new Set<string>();
  await Promise.all(
    candidates.map(async ({ name, version }) => {
      if (await onNpm(name, version)) onRegistry.add(`${name}@${version}`);
    }),
  );
  const plan = planRelease(candidates, (name, version) => onRegistry.has(`${name}@${version}`));

  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `count=${plan.length}\n`);
  }
  if (!plan.length) {
    console.log("Every package's version is on npm already; nothing to release.");
  } else {
    console.log("To release, in this order:");
    for (const release of plan) {
      console.log(`  ${release.name}@${release.version} (npm tag ${release.distTag})`);
    }
  }

  if (packInto) {
    const out = resolve(packInto);
    await mkdir(out, { recursive: true });
    const rows: string[] = [];
    for (const release of plan) {
      const entry = workspace.find((item) => item.folder === release.folder);
      if (!entry) throw new Error(`no package in packages/${release.folder}`);
      const tarball = basename(await pack(entry.dir, out));
      await writeFile(`${out}/${release.folder}.md`, `${release.notes}\n`);
      rows.push(
        [release.name, release.version, release.distTag, tarball, `${release.folder}.md`].join(
          "\t",
        ),
      );
    }
    await writeFile(`${out}/plan.tsv`, rows.map((row) => `${row}\n`).join(""));
    console.log(`Packed ${plan.length} into ${out}`);
  }
}
