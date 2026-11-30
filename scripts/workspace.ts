import { readdir } from "node:fs/promises";

import { type Manifest, readManifest } from "./manifest";

export const root = `${import.meta.dir}/..`;

export interface WorkspacePackage {
  /** The directory name under packages/. */
  folder: string;
  dir: string;
  manifest: Manifest;
}

export async function readWorkspace(): Promise<WorkspacePackage[]> {
  const entries = await readdir(`${root}/packages`, { withFileTypes: true });
  const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  return Promise.all(
    folders.toSorted().map(async (folder) => {
      const dir = `${root}/packages/${folder}`;
      return { folder, dir, manifest: await readManifest(dir) };
    }),
  );
}

/** The workspace packages a manifest uses, whatever kind of dependency. */
export function internalDependencies(manifest: Manifest, names: ReadonlySet<string>): string[] {
  const all = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies,
  };
  return Object.keys(all).filter((name) => names.has(name));
}

/**
 * Packages in an order where each comes after every workspace package it uses: protocol, then
 * web and node, then the packages on them. Ties keep the order given.
 */
export function dependencyOrder<T extends { manifest: Manifest }>(packages: readonly T[]): T[] {
  const names = new Set(packages.map((entry) => entry.manifest.name));
  const ordered: T[] = [];
  const placed = new Set<string>();
  let pending = [...packages];
  while (pending.length) {
    const ready = pending.filter((entry) =>
      internalDependencies(entry.manifest, names).every((name) => placed.has(name)),
    );
    if (!ready.length) {
      throw new Error(
        `dependency cycle among ${pending.map((entry) => entry.manifest.name).join(", ")}`,
      );
    }
    for (const entry of ready) {
      ordered.push(entry);
      placed.add(entry.manifest.name);
    }
    pending = pending.filter((entry) => !ready.includes(entry));
  }
  return ordered;
}

/** A manifest's workspace runtime dependencies and theirs, which an app installs with it. */
export function runtimeClosure<T extends { manifest: Manifest }>(
  entry: T,
  packages: readonly T[],
): T[] {
  const byName = new Map(packages.map((item) => [item.manifest.name, item]));
  const found = new Map<string, T>();
  const visit = (current: T) => {
    for (const name of Object.keys(current.manifest.dependencies)) {
      const dependency = byName.get(name);
      if (dependency && !found.has(name)) {
        found.set(name, dependency);
        visit(dependency);
      }
    }
  };
  visit(entry);
  return [...found.values()];
}
