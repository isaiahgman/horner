import { defineConfig, devices } from "@playwright/test";

// Explicit opt-in. Timings compare runs on the same machine, not a CI threshold.
export default defineConfig({
  testDir: ".",
  testMatch: "benchmark.history.ts",
  timeout: 120_000,
  workers: 1,
  outputDir: "../node_modules/.cache/benchmark",
  reporter: "list",
  use: {
    ...devices["Pixel 7"],
    baseURL: "http://127.0.0.1:4189",
    timezoneId: "UTC",
    serviceWorkers: "block",
  },
  webServer: {
    command: "npm run preview -- --mode benchmark --outDir dist-qa --host 127.0.0.1 --port 4189 --strictPort",
    cwd: process.cwd(),
    url: "http://127.0.0.1:4189/qa-build.json",
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 3_000 },
  },
});
