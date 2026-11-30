/** The parts of a package.json the scripts read, checked as they are read. */
export interface Manifest {
  name: string;
  version: string;
  exports: Record<string, string | Record<string, string>>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  mira?: { external?: string[]; nodeLoad?: boolean };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isStringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((entry) => typeof entry === "string");

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

function strings(value: unknown, field: string, path: string): Record<string, string> {
  if (value === undefined) return {};
  if (!isStringRecord(value)) throw new Error(`${path}: "${field}" is not a map of strings`);
  return value;
}

export function parseManifest(json: unknown, path: string): Manifest {
  if (!isRecord(json)) throw new Error(`${path} is not an object`);
  const { name, version, exports = {}, mira } = json;
  if (typeof name !== "string" || typeof version !== "string") {
    throw new Error(`${path} needs a name and a version`);
  }
  if (!isRecord(exports)) throw new Error(`${path}: "exports" is not an object`);
  const exportMap: Manifest["exports"] = {};
  for (const [key, target] of Object.entries(exports)) {
    if (typeof target !== "string" && !isStringRecord(target)) {
      throw new Error(`${path}: export "${key}" is neither a path nor a map of conditions`);
    }
    exportMap[key] = target;
  }
  const manifest: Manifest = {
    name,
    version,
    exports: exportMap,
    dependencies: strings(json.dependencies, "dependencies", path),
    devDependencies: strings(json.devDependencies, "devDependencies", path),
    peerDependencies: strings(json.peerDependencies, "peerDependencies", path),
  };
  if (mira !== undefined) {
    if (!isRecord(mira)) throw new Error(`${path}: "mira" is not an object`);
    const { external, nodeLoad } = mira;
    if (external !== undefined && !isStringList(external)) {
      throw new Error(`${path}: "mira.external" is not a list of strings`);
    }
    if (nodeLoad !== undefined && typeof nodeLoad !== "boolean") {
      throw new Error(`${path}: "mira.nodeLoad" is not a boolean`);
    }
    manifest.mira = {
      ...(external ? { external } : {}),
      ...(nodeLoad === undefined ? {} : { nodeLoad }),
    };
  }
  return manifest;
}

export async function readManifest(dir: string): Promise<Manifest> {
  const path = `${dir}/package.json`;
  return parseManifest(await Bun.file(path).json(), path);
}
