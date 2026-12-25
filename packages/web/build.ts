/**
 * Besides the npm entry (scripts/build-package.ts), the script-tag files (IIFE, bundled by Bun,
 * minified by terser), with their sizes: dist/mira.js and its siblings, each loaded only on a page
 * that needs it (`mira-consent.js`, `mira-shopify.js`, `mira-recorder.js`, `mira-signals.js`, `mira-handoff.js`,
 * `mira-experiments.js`),
 * and pixel mode's `mira-shopify-pixel.js`. The recorder is also dist/replay/recorder.js, the chunk
 * `createMira` imports dynamically. Both bundle `@rrweb/record`, so the package has no dependency
 * on it and records with exactly the release whose defaults its tests pin.
 */
import type { BunPlugin } from "bun";

import { minify } from "terser";

import { buildPackage, bundle } from "../../scripts/build-package";

const dir = import.meta.dir;

/**
 * The npm entry imports the recorder and the signals detector at runtime only: each stays a chunk
 * of its own (built below).
 */
const recorderApart: BunPlugin = {
  name: "recorder-apart",
  setup(bundler) {
    bundler.onResolve({ filter: /^\.\/replay\/recorder$/ }, () => ({
      path: "./replay/recorder.js",
      external: true,
    }));
    bundler.onResolve({ filter: /^\.\/signals\/detector$/ }, () => ({
      path: "./signals/detector.js",
      external: true,
    }));
    bundler.onResolve({ filter: /^\.\/handoff\/handoff$/ }, () => ({
      path: "./handoff/handoff.js",
      external: true,
    }));
    bundler.onResolve({ filter: /^\.\/experiments\/experiments$/ }, () => ({
      path: "./experiments/experiments.js",
      external: true,
    }));
  },
};
await buildPackage(dir, { plugins: [recorderApart] });

/** rrweb's license travels with the files that contain it. */
const RRWEB_NOTICE =
  "/*! Contains @rrweb/record (https://github.com/rrweb-io/rrweb), MIT License, Copyright (c) 2018 Contributors (https://github.com/rrweb-io/rrweb/graphs/contributors) and SmartX Inc. */";
await bundle({
  entrypoints: [`${dir}/src/replay/recorder.ts`],
  root: `${dir}/src`,
  outdir: `${dir}/dist`,
  format: "esm",
  target: "browser",
  external: ["@mirafive/protocol"],
  sourcemap: "linked",
  banner: RRWEB_NOTICE,
});

// The signals detector, the visitor id handoff and the experiments file for npm: a chunk of their own
// each, like the recorder's.
await bundle({
  entrypoints: [
    `${dir}/src/signals/detector.ts`,
    `${dir}/src/handoff/handoff.ts`,
    `${dir}/src/experiments/experiments.ts`,
  ],
  root: `${dir}/src`,
  outdir: `${dir}/dist`,
  format: "esm",
  target: "browser",
  external: ["@mirafive/protocol"],
  sourcemap: "linked",
});

/**
 * One script-tag file: an IIFE bundled by Bun and minified by terser, whose output is about 6%
 * smaller than Bun's own, gzip and brotli alike. Comments starting with `!` (licenses) stay.
 * Returns its Subresource Integrity hash.
 */
async function scriptFile(
  entry: string,
  naming: string,
  options: { banner?: string; define?: Record<string, string> } = {},
): Promise<string> {
  const result = await bundle({
    entrypoints: [`${dir}/src/${entry}`],
    format: "iife",
    target: "browser",
    ...options,
  });
  const output = result.outputs[0];
  if (!output) process.exit(1);
  const { code } = await minify(await output.text(), {
    ecma: 2020,
    compress: { ecma: 2020, passes: 2 },
    mangle: true,
    format: { ecma: 2020, comments: /^!/ },
  });
  if (!code) process.exit(1);
  const bytes = new TextEncoder().encode(code);
  await Bun.write(`${dir}/dist/${naming}`, bytes);
  return `sha256-${new Bun.CryptoHasher("sha256").update(bytes).digest("base64")}`;
}

// The siblings first: mira.js carries their integrity hashes, so a page that pins mira.js with
// Subresource Integrity pins every file it loads with it.
const integrity = {
  recorder: await scriptFile("replay/recorder-script.ts", "mira-recorder.js", {
    banner: RRWEB_NOTICE,
  }),
  signals: await scriptFile("signals/signals-script.ts", "mira-signals.js"),
  consent: await scriptFile("consent/consent-script.ts", "mira-consent.js"),
  shopify: await scriptFile("shopify/shopify-script.ts", "mira-shopify.js"),
  handoff: await scriptFile("handoff/handoff-script.ts", "mira-handoff.js"),
  experiments: await scriptFile("experiments/experiments-script.ts", "mira-experiments.js"),
};
await scriptFile("snippet.ts", "mira.js", {
  define: { MIRA_INTEGRITY: JSON.stringify(integrity) },
});
// Pixel mode for Shopify custom pixels: its own file, so the script every site loads stays small.
await scriptFile("shopify/pixel-snippet.ts", "mira-shopify-pixel.js");

const kb = (size: number) => `${(size / 1024).toFixed(2)} kB`;
/**
 * Gzip budgets. `mira.js` loads on every page; the siblings are fetched only on a page that needs
 * them, the recorder only for a recorded session, after the page has loaded.
 */
const BUDGETS: Record<string, number> = {
  "mira.js": 9_728,
  "mira-consent.js": 3_072,
  "mira-shopify.js": 2_048,
  "mira-shopify-pixel.js": 9_216,
  "mira-recorder.js": 40_960,
  "mira-signals.js": 8_192,
  "mira-handoff.js": 2_048,
  "mira-experiments.js": 2_048,
};
for (const file of Object.keys(BUDGETS)) {
  const bytes = await Bun.file(`${dir}/dist/${file}`).bytes();
  const gzip = Bun.gzipSync(bytes, { level: 9 }).length;
  console.log(`dist/${file}  ${kb(bytes.length)} min  ${kb(gzip)} gzip (${gzip} bytes)`);
  const budget = BUDGETS[file];
  if (budget && gzip > budget) {
    console.error(`${file} is ${gzip} bytes gzip, over its budget of ${budget}`);
    process.exit(1);
  }
}
/** Text only a part has, so a file that must not carry the part must not contain it. */
const MARKS = {
  "the recorder": "rr-block",
  "the signals detector": "$rage_click",
  "the CMP adapters' subscriptions": "CookiebotOnConsentReady",
  "Shopify mode's parts": "consent-tracking-api",
  autocapture: "$outbound_click",
  "the visitor id handoff": "salesforce_uuid",
  "the experiments file": "mira_variant",
};
const FORBIDDEN: Record<string, (keyof typeof MARKS)[]> = {
  "mira.js": [
    "the recorder",
    "the signals detector",
    "the CMP adapters' subscriptions",
    "Shopify mode's parts",
    "the visitor id handoff",
    "the experiments file",
  ],
  "mira-shopify-pixel.js": [
    "the recorder",
    "the signals detector",
    "the CMP adapters' subscriptions",
    "Shopify mode's parts",
    "the visitor id handoff",
    "the experiments file",
    "autocapture",
  ],
};
for (const [file, parts] of Object.entries(FORBIDDEN)) {
  const text = await Bun.file(`${dir}/dist/${file}`).text();
  for (const part of parts) {
    if (text.includes(MARKS[part])) {
      console.error(`dist/${file} contains ${part}`);
      process.exit(1);
    }
  }
}
