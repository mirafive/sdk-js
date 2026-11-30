/**
 * Builds a package's dist/: ES modules with source maps (Bun), and declarations (TypeScript) with
 * explicit `.js` extensions, so they resolve under `moduleResolution: "nodenext"` too.
 * Dependencies and peers stay external. Each package's build.ts calls it with its entries and
 * builds its own extra files after it.
 */
import type { BuildConfig, BunPlugin } from "bun";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { readManifest } from "./manifest";

const tsc = `${import.meta.dir}/../node_modules/.bin/tsc`;

export interface BuildOptions {
  /** Relative to the package, `src/index.ts` when omitted. */
  entries?: string[];
  target?: BuildConfig["target"];
  plugins?: BunPlugin[];
}

/** Runs one Bun build and stops the process with Bun's own messages when it fails. */
export async function bundle(config: BuildConfig) {
  const result = await Bun.build(config);
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
  return result;
}

export async function buildPackage(dir: string, options: BuildOptions = {}) {
  const { entries = ["src/index.ts"], target = "browser", plugins = [] } = options;
  const manifest = await readManifest(dir);
  const external = manifest.mira?.external ?? [];

  await rm(`${dir}/dist`, { recursive: true, force: true });

  // "use client" entries are built one by one, so the directive is the first line of their file.
  const client: string[] = [];
  const rest: string[] = [];
  for (const entry of entries) {
    const head = (await Bun.file(`${dir}/${entry}`).text()).trimStart();
    (head.startsWith('"use client"') ? client : rest).push(`${dir}/${entry}`);
  }
  const build = async (entrypoints: string[], banner?: string) => {
    if (!entrypoints.length) return;
    await bundle({
      entrypoints,
      root: `${dir}/src`,
      outdir: `${dir}/dist`,
      format: "esm",
      target,
      packages: "external",
      external,
      splitting: entrypoints.length > 1,
      sourcemap: "linked",
      plugins,
      ...(banner ? { banner } : {}),
    });
  };
  for (const entry of client) await build([entry], '"use client";');
  await build(rest);

  const declarations = Bun.spawn([tsc, "-p", `${dir}/tsconfig.build.json`], {
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await declarations.exited) !== 0) process.exit(1);

  // `from "./mira"` becomes `from "./mira.js"`; comment lines hold examples, not imports.
  for await (const file of new Bun.Glob("**/*.d.ts").scan({ cwd: `${dir}/dist` })) {
    const path = `${dir}/dist/${file}`;
    const folder = dirname(path);
    const text = (await readFile(path, "utf8"))
      .split("\n")
      .map((line) =>
        /^\s*(\*|\/\/|\/\*)/.test(line)
          ? line
          : line.replace(
              /(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(["'])(\.\.?\/[^"']*)\2/g,
              (match, prefix: string, quote: string, specifier: string) => {
                if (/\.(js|json)$/.test(specifier)) return match;
                if (existsSync(`${folder}/${specifier}.d.ts`))
                  return `${prefix}${quote}${specifier}.js${quote}`;
                if (existsSync(`${folder}/${specifier}/index.d.ts`))
                  return `${prefix}${quote}${specifier}/index.js${quote}`;
                throw new Error(`cannot resolve ${specifier} in ${file}`);
              },
            ),
      )
      .join("\n");
    await writeFile(path, text);
  }

  console.log(`✓ built ${manifest.name}`);
}
