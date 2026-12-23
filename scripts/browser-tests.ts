/**
 * Runs the browser suite (browser/) against a fresh build of `@mirafive/web`. On demand: it needs
 * browsers, so `bun run check` leaves it out.
 *
 *   bun run test:browser             the browsers of this machine (bunx playwright install)
 *   bun run test:browser --docker    the official Playwright container, which brings its own
 *
 * Other arguments go to Playwright: `bun run test:browser --docker --project=firefox -g offline`.
 */
import manifest from "../package.json";
import { root } from "./workspace";

const args = Bun.argv.slice(2);
const docker = args.includes("--docker");
const playwright = [
  "node_modules/.bin/playwright",
  "test",
  "--config",
  "browser",
  ...args.filter((argument) => argument !== "--docker"),
];
// The container's browsers belong to exactly this version of Playwright.
const image = `mcr.microsoft.com/playwright:v${manifest.devDependencies["@playwright/test"]}-noble`;

const run = async (command: string[]) => {
  const child = Bun.spawn(command, { cwd: root, stdio: ["inherit", "inherit", "inherit"] });
  const code = await child.exited;
  if (code !== 0) process.exit(code);
};

await run(["bun", "--filter", "@mirafive/protocol", "build"]);
await run(["bun", "--filter", "@mirafive/web", "build"]);
await run(
  docker
    ? ["docker", "run", "--rm", "--ipc=host", "-v", `${root}:/work`, "-w", "/work", image].concat(
        playwright,
      )
    : playwright,
);
