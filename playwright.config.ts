import { defineConfig, devices } from "@playwright/test";

const previewCommand = process.env.CI
  ? "npm run preview -- --host 127.0.0.1 --port 4173 --strictPort"
  : "npm run build && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort";

export default defineConfig({
  testIgnore: "**/qa/**",
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  outputDir: "node_modules/.cache/playwright-results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // Browser contexts and the WebKit outage origin are isolated per test.
  // Keep CI parallelism bounded so persistence and accessibility checks stay reliable.
  ...(process.env.CI ? { workers: 2 } : {}),
  reporter: process.env.CI ? [["github"], ["line"]] : "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    colorScheme: "light",
    reducedMotion: "reduce",
    serviceWorkers: "allow",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 7"] },
    },
  ],
  webServer: {
    gracefulShutdown: { signal: "SIGTERM", timeout: 3_000 },
    command: previewCommand,
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
