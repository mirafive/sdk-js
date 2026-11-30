/**
 * Checks every built package the way an app meets it, before it can be released.
 *
 *   bun scripts/verify-package.ts [folder...]
 *
 * 1. Every `exports` target exists, with its declarations.
 * 2. Every bare import in the shipped JavaScript and declarations is a declared dependency or peer.
 * 3. A fresh app installs the packed tarball with npm (with the workspace packages it depends on,
 *    packed too, so a release is checked as one set), and type-checks an import of every entry
 *    under `bundler` and `nodenext` resolution.
 * 4. Entries load in plain Node (except those that need a framework to run).
 */
import { builtinModules } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";

import { readWorkspace, runtimeClosure, type WorkspacePackage } from "./workspace";

async function sh(command: string[], cwd: string) {
  const child = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`${command.join(" ")}\n${out}${err}`);
  return out.trim();
}

/** Packs a package as npm will receive it: `workspace:` and `catalog:` ranges resolved. */
export async function pack(dir: string, destination: string): Promise<string> {
  const out = await sh(["bun", "pm", "pack", "--quiet", "--destination", destination], dir);
  const tarball = out.split("\n").at(-1);
  if (!tarball?.endsWith(".tgz"))
    throw new Error(`bun pm pack printed no tarball in ${dir}:\n${out}`);
  return tarball;
}

const packageName = (specifier: string) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

async function verify(
  entry: WorkspacePackage,
  tarballs: ReadonlyMap<string, string>,
  workspace: readonly WorkspacePackage[],
  app: string,
): Promise<string[]> {
  const { dir, manifest } = entry;
  const log: string[] = [];
  const fail = (message: string): never => {
    throw new Error(`✗ ${manifest.name}: ${message}`);
  };

  // 1. Exports.
  const targets: [string, string][] = [];
  for (const [key, value] of Object.entries(manifest.exports)) {
    for (const target of typeof value === "string" ? [value] : Object.values(value)) {
      targets.push([key, target]);
      const found = target.includes("*")
        ? (await Array.fromAsync(new Bun.Glob(target.replace(/^\.\//, "")).scan({ cwd: dir })))
            .length > 0
        : await Bun.file(`${dir}/${target}`).exists();
      if (!found) fail(`export "${key}" points to missing ${target}`);
    }
    if (typeof value !== "string" && value.default?.endsWith(".js") && !value.types) {
      fail(`export "${key}" has no types`);
    }
  }
  log.push(`✓ ${targets.length} export targets exist`);

  // 2. Imports.
  const allowed = new Set([
    ...Object.keys(manifest.dependencies),
    ...Object.keys(manifest.peerDependencies),
    ...(manifest.mira?.external ?? []),
    ...builtinModules,
    ...builtinModules.map((name) => `node:${name}`),
  ]);
  const transpiler = new Bun.Transpiler({ loader: "js" });
  for await (const file of new Bun.Glob("**/*.{js,d.ts}").scan({ cwd: `${dir}/dist` })) {
    const text = (await Bun.file(`${dir}/dist/${file}`).text()).replace(/^#!.*\n/, "");
    // Typings are read by pattern, so their comments go first: they hold usage examples, which
    // import the package itself. JavaScript is parsed, which knows a comment from a string; cutting
    // "comments" out of it by pattern breaks a bundled string that holds `//` or `/*`.
    const specifiers = file.endsWith(".d.ts")
      ? [
          ...text
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/^\s*\/\/.*$/gm, "")
            .matchAll(/(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g),
        ].flatMap((match) => (match[1] === undefined ? [] : [match[1]]))
      : transpiler.scanImports(text).map((found) => found.path);
    for (const specifier of specifiers) {
      if (specifier.startsWith(".")) {
        if (file.endsWith(".d.ts") && !/\.(js|json)$/.test(specifier)) {
          fail(
            `dist/${file} imports ${specifier} without an extension; nodenext cannot resolve it`,
          );
        }
        continue;
      }
      if (!allowed.has(packageName(specifier)) && !allowed.has(specifier)) {
        fail(`dist/${file} imports ${specifier}, which is neither a dependency nor a peer`);
      }
    }
  }
  log.push("✓ every import is a declared dependency or peer");

  // 3. A fresh app.
  await writeFile(
    `${app}/package.json`,
    JSON.stringify({ name: "consumer", private: true, type: "module" }),
  );
  const own = [entry, ...runtimeClosure(entry, workspace)].map((item) => {
    const tarball = tarballs.get(item.manifest.name);
    return tarball ?? fail(`${item.manifest.name} was not packed`);
  });
  // Peers as the app has them, optional ones included (an app using that entry installs it), and
  // their separate types where they have them (`react` gives `@types/react`).
  const peers = Object.entries(manifest.peerDependencies).map(
    ([name, range]) => `${name}@${range}`,
  );
  const typings: string[] = [];
  for (const peer of Object.keys(manifest.peerDependencies)) {
    if (peer.startsWith("@")) continue;
    try {
      await sh(["npm", "view", `@types/${peer}`, "version"], app);
      typings.push(`@types/${peer}`);
    } catch {
      // The peer ships its own types.
    }
  }
  try {
    await sh(
      [
        "npm",
        "install",
        "--no-audit",
        "--no-fund",
        "--loglevel=error",
        ...own,
        ...peers,
        "typescript@7",
        "@types/node",
        ...typings,
      ],
      app,
    );
  } catch (error) {
    fail(`the packed package does not install:\n${String(error)}`);
  }

  const entries = Object.entries(manifest.exports)
    .filter(([key, value]) => key !== "./package.json" && typeof value !== "string" && value.types)
    .map(([key]) => `${manifest.name}${key.slice(1)}`);
  await writeFile(
    `${app}/index.ts`,
    `${entries.map((name, index) => `import * as m${index} from "${name}";`).join("\n")}\nexport const all = [${entries.map((_, index) => `m${index}`).join(", ")}];\n`,
  );
  for (const resolution of ["bundler", "nodenext"] as const) {
    await writeFile(
      `${app}/tsconfig.json`,
      JSON.stringify({
        compilerOptions: {
          target: "es2024",
          module: resolution === "bundler" ? "preserve" : "nodenext",
          moduleResolution: resolution,
          lib: ["es2024", "esnext.disposable", "dom", "dom.iterable"],
          types: ["node"],
          strict: true,
          noEmit: true,
          skipLibCheck: false,
          verbatimModuleSyntax: true,
        },
        files: ["index.ts"],
      }),
    );
    try {
      await sh([`${app}/node_modules/.bin/tsc`, "-p", "tsconfig.json"], app);
    } catch (error) {
      // Only problems in this package's own files count; a peer's own declarations are its business.
      const problems = String(error)
        .split("\n")
        .filter(
          (line) => line.includes(`node_modules/${manifest.name}/`) || line.startsWith("index.ts"),
        );
      if (problems.length) {
        fail(
          `does not type-check for an app (moduleResolution: ${resolution}):\n${problems.join("\n")}`,
        );
      }
    }
  }
  log.push(
    `✓ an app installs it and type-checks ${entries.length} entr${entries.length === 1 ? "y" : "ies"} (bundler, nodenext)`,
  );

  // 4. Node.
  if (manifest.mira?.nodeLoad !== false) {
    for (const name of entries) {
      try {
        await sh(
          ["node", "--input-type=module", "-e", `await import(${JSON.stringify(name)})`],
          app,
        );
      } catch (error) {
        fail(`${name} does not load in Node:\n${String(error)}`);
      }
    }
    log.push("✓ loads in Node");
  }
  return log;
}

if (import.meta.main) {
  const workspace = await readWorkspace();
  const only = new Set(Bun.argv.slice(2));
  const chosen = only.size ? workspace.filter((entry) => only.has(entry.folder)) : workspace;
  const unknown = [...only].filter((folder) => !workspace.some((entry) => entry.folder === folder));
  if (unknown.length) throw new Error(`no package in packages/${unknown.join(", ")}`);

  const destination = await mkdtemp(`${tmpdir()}/mirafive-tarballs-`);
  const tarballs = new Map<string, string>();
  for (const entry of workspace) {
    tarballs.set(entry.manifest.name, await pack(entry.dir, destination));
  }

  // npm installs are network-bound: a few at a time, each package's lines printed together.
  const queue = [...chosen];
  let failed = false;
  const worker = async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const app = await mkdtemp(`${tmpdir()}/mirafive-consumer-`);
      try {
        const lines = await verify(entry, tarballs, workspace, app);
        console.log([entry.manifest.name, ...lines.map((line) => `  ${line}`)].join("\n"));
      } catch (error) {
        failed = true;
        console.error(error instanceof Error ? error.message : String(error));
      } finally {
        await rm(app, { recursive: true, force: true });
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  await rm(destination, { recursive: true, force: true });
  if (failed) process.exit(1);
}
