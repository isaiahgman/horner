import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { parseBackupJson, serializeBackup } from "../src/domain/backup.js";
import { createInitialState, setCompletion } from "../src/domain/state.js";
import { openToday } from "./helpers.js";
import { installSyntheticAccount } from "./synthetic-account.js";

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

// The reading engine runs in Node's local timezone. Use the same civil date
// as the browser, regardless of the test runner's timezone.
const day = new Date(2026, 9, 2, 12);
const original = setCompletion(createInitialState(day), "gospels", true);
const backup = setCompletion(createInitialState(day), "wisdom", true);
const file = {
  name: "synthetic-backup.json",
  mimeType: "application/json",
  buffer: Buffer.from(serializeBackup(backup)),
};

async function openImportPicker(page: Page) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import JSON backup" }).focus();
  await page.keyboard.press("Enter");
  return chooser;
}

test.beforeEach(async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("A local preview URL is required.");
  await installSyntheticAccount(page, baseURL);
  await page.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
  await openToday(page);
});

test("import waits for the cloud refresh triggered by returning from the file picker", async ({ page }) => {
  await page.evaluate((state) => localStorage.setItem("test-cloud", JSON.stringify(state)), original);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeEnabled();

  const chooser = await openImportPicker(page);
  const newer = setCompletion(setCompletion(original, "acts", true), "psalms", true);
  // Another device has read two chapters. Focus can fire before the file
  // input's change event, while the newer server copy is still in flight.
  await page.evaluate((state) => {
    localStorage.setItem("test-cloud", JSON.stringify(state));
    sessionStorage.setItem("hold-cloud", "yes");
    window.dispatchEvent(new Event("focus"));
  }, newer);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("cloud-waiting"))).toBe("yes");

  const download = page.waitForEvent("download");
  await chooser.setFiles(file);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeDisabled();
  expect(await page.evaluate(() => Number(sessionStorage.getItem("cloud-saves")))).toBe(0);
  await page.evaluate(() => sessionStorage.removeItem("hold-cloud"));

  await expect(page.getByRole("dialog")).toContainText("syncs them to your account");
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  const safetyCopy = await download;
  expect(safetyCopy.suggestedFilename()).toContain("-before-import.json");
  expect(parseBackupJson(await readFile(await safetyCopy.path(), "utf8"), day)).toEqual(newer);
  await expect(page.getByText("Backup restored.")).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("test-cloud")!)))
    .toEqual({ ...backup, revision: newer.revision + 1 });
  expect(await page.evaluate(() => sessionStorage.getItem("cloud-saves"))).toBe("1");
});

for (const action of ["import", "reset"] as const) {
  test(`a rejected ${action} leaves guest reading intact after reload`, async ({ page }) => {
    await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
    await page.getByRole("button", { name: "Settings" }).click();
    await expect.poll(() => page.evaluate(() =>
      localStorage.getItem("horner-next-ten-pending-v5:guest"),
    )).toBeNull();

    // Reject just the replacement. Ordinary saves and reload recovery still
    // use the browser's real IndexedDB and localStorage journal.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === "appStateV3" && value?.id === "guest") {
          IDBObjectStore.prototype.put = put;
          throw new DOMException("Synthetic replacement failure", "QuotaExceededError");
        }
        return put.call(this, value, key);
      };
    });
    const download = page.waitForEvent("download");
    if (action === "reset") {
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "Reset to Day 1" }).click();
    } else {
      await (await openImportPicker(page)).setFiles(file);
      await page.getByRole("button", { name: "Restore", exact: true }).click();
    }
    const safetyCopy = await download;
    expect(parseBackupJson(await readFile(await safetyCopy.path(), "utf8"), day)).toEqual(original);
    await expect(page.getByText(action === "reset" ? /could not be reset/ : /backup could not be saved/))
      .toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeEnabled();
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  });
}

test("a backup can be previewed and cancelled without saving or downloading", async ({ page }) => {
  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Restore this backup?" });
  for (const cancel of ["button", "escape"]) {
    await (await openImportPicker(page)).setFiles(file);
    await expect(dialog).toContainText(file.name);
    await expect(dialog).toContainText("1 of 10 completed");
    await expect(dialog).toContainText("0 days in History");
    await expect(dialog).toContainText("guest reading progress");
    await expect(page.locator(".sync-status")).toHaveText("Device only");
    await expect(dialog.getByRole("button", { name: "Restore" })).toBeInViewport({ ratio: 1 });
    if (cancel === "escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Import JSON backup" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Import JSON backup" })).toBeFocused();
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Mark read: Job 1" })).not.toBeChecked();
  expect(downloads).toEqual([]);
});
