import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

import { parseBackupJson } from "../src/domain/backup.js";
import { createInitialState, setPlannedCompletion } from "../src/domain/state.js";
import { expectNoPendingGuestWrite, openToday } from "./helpers.js";
import { installSyntheticAccount } from "./synthetic-account.js";

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const day = new Date(2026, 9, 2, 12);
const initial = createInitialState(day);
const matthew = setPlannedCompletion(initial, "gospels", 0, true);
const acts = setPlannedCompletion(initial, "acts", 0, true);

async function interruptWrite(tab: Page, chapter: string) {
  // Fail the actual IDB commit after the journal was written. Prevent a
  // focus refresh from retrying the failed save before the tab closes.
  await tab.evaluate(() => {
    sessionStorage.setItem("fail-cloud-read", "yes");
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "appStateV3") {
        throw new DOMException("Synthetic storage failure", "QuotaExceededError");
      }
      return put.call(this, value, key);
    };
  });
  await tab.getByRole("checkbox", { name: `Mark read: ${chapter}` }).click();
  await expect(tab.getByRole("alert")).toContainText("could not save locally");
  expect(await tab.evaluate(() => sessionStorage.getItem("cloud-saves"))).toBeNull();
  await tab.close();
}

for (const profile of ["guest", "account"] as const) {
  test(`interrupted ${profile} writes in separate tabs remain recoverable until chosen`, async ({
    context, page, baseURL,
  }) => {
    await context.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
    const first = await context.newPage();
    const second = await context.newPage();
    for (const tab of [first, second]) {
      await installSyntheticAccount(tab, baseURL!);
      if (profile === "guest") {
        await openToday(tab);
      } else {
        await tab.goto("/");
        await tab.getByRole("button", { name: "Sign in with Google" }).click();
        await expect(tab.getByRole("button", { name: /Cloud saved/ })).toBeEnabled();
      }
    }
    await interruptWrite(first, "Matthew 1");
    await interruptWrite(second, "Acts 1");

    await installSyntheticAccount(page, baseURL!);
    const heading = page.getByRole("heading", { name: "Choose a reading copy" });
    const cloud = () => page.evaluate(() => JSON.parse(localStorage.getItem("test-cloud")!));
    if (profile === "account") {
      // A signed-out reader must not see the account's recovery choices.
      await openToday(page);
      await expect(heading).toHaveCount(0);
      await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
      await page.getByRole("checkbox", { name: "Mark read: Job 1" }).click();
      await expectNoPendingGuestWrite(page);
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: "Sign in with Google" }).click();
    } else {
      await page.goto("/");
    }
    await expect(heading).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(heading).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByRole("navigation")).toHaveCount(0);
    expect(await page.evaluate(() =>
      Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) <= window.innerWidth,
    )).toBe(true);
    const copy = (chapter: string) => page.getByRole("article").filter({ hasText: chapter });
    async function downloadCopy(chapter: string) {
      const download = page.waitForEvent("download");
      await copy(chapter).getByRole("button", { name: "Download JSON" }).click();
      const file = await download;
      return parseBackupJson(await readFile(await file.path(), "utf8"), day);
    }
    expect(await downloadCopy("Matthew 1")).toEqual(matthew);
    expect(await downloadCopy("Acts 1")).toEqual(acts);
    if (profile === "account") {
      expect(await cloud()).toEqual(initial);
      expect(await page.evaluate(() => sessionStorage.getItem("cloud-saves"))).toBeNull();
      // Switching away keeps the decision pending and hides private copies.
      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("checkbox", { name: "Mark unread: Job 1" })).toBeEnabled();
      await expect(page.getByRole("article")).toHaveCount(0);
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: "Sign in with Google" }).click();
      await expect(heading).toBeVisible();
      expect(await cloud()).toEqual(initial);
    }

    const chosen = profile === "guest" ? "Matthew 1" : "Acts 1";
    await copy(chosen).getByRole("button", { name: "Use this copy" }).click();
    const checked = page.getByRole("checkbox", { name: `Mark unread: ${chosen}` });
    await expect(checked).toBeChecked();
    if (profile === "account") {
      await expect.poll(cloud).toMatchObject({ activeSession: acts.activeSession });
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(checked).toBeEnabled();
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    if (profile === "account") {
      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeEnabled();
      await expect(page.getByText(/Recovered copies/)).toHaveCount(0);
      await page.getByRole("button", { name: "Today", exact: true }).click();
      await expect(page.getByRole("checkbox", { name: "Mark unread: Job 1" })).toBeChecked();
      await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
    } else {
      await page.locator("summary").filter({ hasText: "Recovered copies" }).click();
      expect(await downloadCopy("Acts 1")).toEqual(acts);
      const remove = copy("Acts 1").getByRole("button", { name: "Delete copy" });
      page.once("dialog", dialog => dialog.dismiss());
      await remove.click();
      await expect(copy("Acts 1")).toBeVisible();
      page.once("dialog", dialog => dialog.accept());
      await remove.click();
      await expect(copy("Acts 1")).toHaveCount(0);
      await page.reload();
      await expect(checked).toBeChecked();
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByText("Recovered copies (1)").click();
      expect(await downloadCopy("Matthew 1")).toEqual(matthew);
    }
  });
}

test("a third guest tab advances without losing two interrupted edits", async ({ page, context, baseURL }) => {
  await context.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
  const first = await context.newPage();
  const second = await context.newPage();
  for (const tab of [page, first, second]) {
    await installSyntheticAccount(tab, baseURL!);
    await openToday(tab);
  }
  await interruptWrite(first, "Matthew 1");
  await interruptWrite(second, "Acts 1");
  // No tab has yet reopened the profile to discover the interrupted edits.
  await page.getByRole("checkbox", { name: "Mark read: Job 1" }).click();
  await expectNoPendingGuestWrite(page);
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Mark unread: Job 1" })).toBeChecked();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByText("Recovered copies (2)").click();
  for (const chapter of ["Matthew 1", "Acts 1"]) {
    await expect(page.getByRole("article").filter({ hasText: chapter })).toHaveCount(1);
  }
});

test("two recovery screens cannot apply different choices", async ({ page, context, baseURL }) => {
  await context.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
  const other = await context.newPage();
  const first = await context.newPage();
  const second = await context.newPage();
  for (const tab of [first, second, page, other]) await installSyntheticAccount(tab, baseURL!);
  await openToday(first);
  await openToday(second);
  await interruptWrite(first, "Matthew 1");
  await interruptWrite(second, "Acts 1");

  for (const tab of [page, other]) {
    await tab.goto("/");
    await expect(tab.getByRole("article")).toHaveCount(2);
  }
  const choose = (tab: Page, chapter: string) => tab.getByRole("article").filter({ hasText: chapter })
    .getByRole("button", { name: "Use this copy" }).click();
  await choose(page, "Matthew 1");
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
  await choose(other, "Acts 1");
  await other.getByRole("button", { name: "Reload" }).click();
  await expect(other.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
  await other.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(other.getByText("Recovered copies (2)")).toBeVisible();
});
