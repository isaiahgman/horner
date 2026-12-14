import { randomUUID } from "node:crypto";
import type { RulesTestContext } from "@firebase/rules-unit-testing";
import type { Firestore, Transaction } from "firebase/firestore";
import { expect, it, onTestFinished, vi } from "vitest";

// Opt-in browser + emulator measurement. Build first, see docs/firestore-usage.md.
// Substitute identity and SDK initialization only. Never initialize a live app.
const reader = {
  uid: `usage-${randomUUID()}`,
  email: "reader@example.test",
  emailVerified: true,
  providerData: [{ providerId: "google.com" }],
};
let database: ReturnType<RulesTestContext["firestore"]>;
vi.mock("firebase/app", () => ({ initializeApp: () => ({}) }));
vi.mock("firebase/auth", () => ({ getAuth: () => ({ currentUser: reader }) }));

const operations = { reads: 0, writes: 0 };
vi.mock("firebase/firestore", async (importOriginal) => {
  const sdk = await importOriginal<typeof import("firebase/firestore")>();
  return {
    ...sdk,
    initializeFirestore: () => database,
    getDocFromServer: (ref: Parameters<typeof sdk.getDocFromServer>[0]) => {
      operations.reads++;
      return sdk.getDocFromServer(ref);
    },
    getDocsFromServer: () => { throw new Error("Unexpected query for current schema"); },
    setDoc: (ref: Parameters<typeof sdk.setDoc>[0], data: Record<string, unknown>) => {
      operations.writes++;
      return sdk.setDoc(ref, data);
    },
    runTransaction: (db: Firestore, update: (tx: Transaction) => Promise<boolean>) =>
      sdk.runTransaction(db, async (tx) => {
        const reads = vi.spyOn(tx, "get");
        const writes = vi.spyOn(tx, "set");
        const result = await update(tx);
        operations.reads += reads.mock.calls.length;
        operations.writes += writes.mock.calls.length;
        return result;
      }),
  };
});

it.skipIf(process.env.HORNER_USAGE !== "1")("counts document calls from real reading sessions", async () => {
  const address = /^127\.0\.0\.1:(\d+)$/.exec(process.env.FIRESTORE_EMULATOR_HOST ?? "");
  if (!address) throw new Error("Use emulators:exec with the local Firestore emulator");
  const { initializeTestEnvironment } = await import("@firebase/rules-unit-testing");
  const { preview } = await import("vite");
  const { chromium, devices } = await import("@playwright/test");
  const env = await initializeTestEnvironment({
    projectId: "demo-horner",
    firestore: { host: "127.0.0.1", port: Number(address[1]) },
  });
  onTestFinished(() => env.cleanup());
  const server = await preview({
    configFile: false,
    preview: { host: "127.0.0.1", port: 4178, strictPort: true },
  });
  onTestFinished(() => server.close());
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  database = env.authenticatedContext(reader.uid, {
    email: reader.email,
    email_verified: true,
    firebase: { sign_in_provider: "google.com" },
  }).firestore();
  const cloud = await import("../src/data/cloud.js");
  const page = await browser.newPage({
    ...devices["Pixel 7"], timezoneId: "UTC", serviceWorkers: "block",
  });
  // Forward the built UI's calls to the original adapter in this test process.
  const bridge = ["loadCloudState", "createCloudStateIfAbsent", "saveCloudState", "waitForCloudWrites"] as const;
  for (const name of bridge) await page.exposeFunction(name, cloud[name]);
  const origin = "http://127.0.0.1:4178";
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!/^\/assets\/cloud-[\w-]+\.js$/.test(url.pathname)) return route.continue();
    return route.fulfill({ contentType: "text/javascript", body: `
      export function observeCloudAccount(listener) {
        queueMicrotask(() => listener(${JSON.stringify(reader)}));
        return () => {};
      }
      ${bridge.map(name => `export const ${name} = window.${name};`).join("\n")}
    ` });
  });
  const saved = async () => {
    await page.locator(".sync-status", { hasText: "Cloud saved" }).waitFor();
  };
  function check(phase: string, reads: number, writes: number) {
    console.log(phase, { ...operations });
    expect(operations, phase).toEqual({ reads, writes });
    operations.reads = operations.writes = 0;
  }
  await page.clock.setFixedTime(new Date("2026-12-01T12:00:00Z"));
  await page.goto(origin);
  await saved();
  check("First setup", 2, 1);

  const chapters = page.getByRole("checkbox");
  for (const day of [2, 3]) {
    await page.clock.setFixedTime(new Date(`2026-12-0${day}T12:00:00Z`));
    await page.reload();
    await saved();
    for (let i = 0; i < 10; i++) {
      if (day === 3) {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await saved();
      }
      await chapters.nth(i).check();
      await saved();
    }
    const resumes = day === 3 ? 10 : 0;
    check(`Rollover, ten checks, ${resumes} resumes`, 1 + resumes, 10);
  }
  await page.reload();
  await saved();
  expect(await page.getByRole("checkbox", { checked: true }).count()).toBe(10);
  check("Same-day reload", 1, 0);
}, 60_000);
