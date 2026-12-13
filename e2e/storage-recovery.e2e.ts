import { expect, test, type Page } from "@playwright/test";

import { createInitialState, setCompletion } from "../src/domain/state.js";
import { openToday } from "./helpers.js";

async function readGuestRecord(page: Page): Promise<unknown> {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open("horner-next-ten");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const database = open.result;
      const transaction = database.transaction("appStateV3", "readonly");
      const request = transaction.objectStore("appStateV3").get("guest");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
      transaction.oncomplete = () => database.close();
    };
  }));
}

test("a failed saved-profile read preserves IndexedDB and Retry restores the same progress", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("checkbox", { name: "Mark read: Acts 1" }).click();
  await expect.poll(() => readGuestRecord(page)).toMatchObject({
    id: "guest",
    state: { activeSession: { completedCounts: { gospels: 1, acts: 1 } } },
  });
  // Ensure the successful writes are durable before simulating a later read
  // failure. A retained journal would legitimately recover the state instead.
  await expect.poll(() => page.evaluate(() =>
    localStorage.getItem("horner-next-ten-pending-v5:guest"),
  )).toBeNull();
  const savedRecord = await readGuestRecord(page);

  await page.addInitScript(() => {
    const marker = "synthetic-profile-read-failed";
    if (sessionStorage.getItem(marker)) return;
    const originalGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (query) {
      if (this.name === "appStateV3" && query === "guest") {
        sessionStorage.setItem(marker, "true");
        IDBObjectStore.prototype.get = originalGet;
        throw new DOMException("Synthetic saved-profile read failure", "UnknownError");
      }
      return originalGet.call(this, query);
    };
  });
  await page.reload({ waitUntil: "domcontentloaded" });

  await expect(page.getByRole("heading", { name: "Saved progress couldn’t be opened" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Nothing has been replaced");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("combobox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import JSON backup" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reset to Day 1" })).toHaveCount(0);
  expect(await readGuestRecord(page)).toEqual(savedRecord);
  expect(await page.evaluate(() => localStorage.getItem("horner-next-ten-pending-v5:guest"))).toBeNull();

  await page.getByRole("button", { name: "Retry saved progress" }).click();
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeEnabled();
  await expect(page.getByRole("checkbox", { name: "Mark unread: Acts 1" })).toBeEnabled();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(2);
  expect(await readGuestRecord(page)).toEqual(savedRecord);
});

test("the v3 upgrade isolates old clients while retaining every scoped record", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
  const initial = createInitialState(new Date(2026, 9, 2, 12));
  const guest = setCompletion(initial, "gospels", true);
  const records = [
    { id: "guest", state: { ...guest, version: 2 } },
    { id: "user:alice", state: { ...initial, version: 2 } },
    { id: "user:bob", state: { ...setCompletion(initial, "acts", true), version: 2 } },
    { id: "primary", state: { ...initial, version: 2 } },
    {
      id: "pending-guest-adoption:user:bob",
      kind: "pending-guest-adoption",
      claimToken: "ab".repeat(16),
      state: { ...guest, version: 2 },
    },
  ];

  // Seed a same-origin, synthetic pre-upgrade browser before the app opens.
  await page.goto("/eb-garamond-OFL.txt");
  await page.evaluate((profiles) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("horner-next-ten", 20); // Dexie v2
    open.onerror = () => reject(open.error);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore("appState", { keyPath: "id" });
      for (const profile of profiles) store.add(profile);
    };
    open.onsuccess = () => {
      open.result.close();
      resolve();
    };
  }), records);
  await page.goto("/");
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeVisible();

  const migrated = await page.evaluate((stale) => new Promise<{
    previous: unknown[];
    current: unknown[];
  }>((resolve, reject) => {
    const open = indexedDB.open("horner-next-ten");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(["appState", "appStateV3"], "readwrite");
      const old = tx.objectStore("appState");
      const previous = old.getAll();
      // Even if a stale client manages to write, the current profile survives.
      old.put(stale);
      const current = tx.objectStore("appStateV3").getAll();
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        db.close();
        resolve({ previous: previous.result, current: current.result });
      };
    };
  }), { id: "guest", state: { ...initial, version: 2, revision: 99 } });
  expect(migrated.previous).toEqual(expect.arrayContaining(
    records.map(({ id }) => ({ id, state: { version: 3 } })),
  ));
  expect(migrated.current).toEqual(expect.arrayContaining([
    { id: "guest", state: guest },
    ...records.slice(1),
  ]));
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeVisible();
});

test("a stale welcome tab reopens the plan already started in another tab", async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto("/", { waitUntil: "domcontentloaded" });
    await expect(tab.getByRole("button", { name: "Start reading" })).toBeEnabled();
  }

  await page.getByRole("button", { name: "2", exact: true }).click();
  await page.getByRole("button", { name: "Start reading" }).click();
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await expect.poll(() => readGuestRecord(page)).toMatchObject({
    state: { settings: { dailyGoal: 2 }, activeSession: { completedCounts: { gospels: 1 } } },
  });
  await other.getByRole("button", { name: "Start reading" }).click();
  await expect(other.getByRole("checkbox")).toHaveCount(2);
  await expect(other.getByRole("checkbox").first()).toBeChecked();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  await expect(page.getByRole("checkbox").first()).toBeChecked();
});
