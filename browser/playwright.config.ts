import { defineConfig, devices } from "@playwright/test";

/**
 * The script tag as a visitor's browser runs it: the built `packages/web/dist/mira.js` and its
 * sibling files, in three engines. Run on demand with `bun run test:browser` (see README.md).
 */
export default defineConfig({
  testDir: ".",
  outputDir: "test-results",
  fullyParallel: true,
  timeout: 20_000,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // The whole browser rather than the headless shell, and with the back-forward cache that
        // Playwright turns off: as a visitor has it.
        channel: "chromium",
        launchOptions: { ignoreDefaultArgs: ["--disable-back-forward-cache"] },
      },
    },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
  ],
});
