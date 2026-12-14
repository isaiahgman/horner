import { expect, test } from "@playwright/test";

import { openToday } from "./helpers.js";
import { installSyntheticAccount } from "./synthetic-account.js";
import { createInitialState, setPlannedCompletion } from "../src/domain/state.js";

test.use({ serviceWorkers: "block" });

test("first sign-in waits for a successful cloud read before allowing edits or exports", async ({ page, baseURL }) => {
  const date = new Date(2026, 10, 3, 12);
  await page.clock.setFixedTime(date);
  await installSyntheticAccount(page, baseURL!);
  await openToday(page);
  // Even a higher-revision guest copy must yield to this returning account.
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("checkbox", { name: "Mark read: Genesis 1" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("checkbox", { name: "Use guest progress for a new account" }).check();
  const remote = setPlannedCompletion(createInitialState(date), "acts", 0, true);
  await page.evaluate((state) => {
    localStorage.setItem("test-cloud", JSON.stringify(state));
    sessionStorage.setItem("fail-cloud-read", "yes");
  }, remote);
  await page.getByRole("button", { name: "Sign in with Google" }).click();

  const retry = page.getByRole("button", { name: "Retry cloud" });
  await expect(retry).toBeEnabled();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeEnabled();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Today", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export JSON backup" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toHaveCount(0);

  await page.evaluate(() => sessionStorage.removeItem("fail-cloud-read"));
  await retry.click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Mark unread: Acts 1" })).toBeEnabled();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  expect(await page.evaluate(() => sessionStorage.getItem("cloud-saves"))).toBeNull();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("test-cloud")!))).toEqual(remote);
});

for (const hasAccount of [false, true]) {
  test(`failed first-sign-in cleanup cannot report a saved ${hasAccount ? "returning" : "new"} profile or lose later edits`,
    async ({ page, baseURL }) => {
      const date = new Date(2026, 10, 3, 12);
      await page.clock.setFixedTime(date);
      await installSyntheticAccount(page, baseURL!);
      await openToday(page);
      await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
      await page.getByRole("button", { name: "Settings", exact: true }).click();

      await page.getByRole("checkbox", { name: "Use guest progress for a new account" }).check();
      const existing = hasAccount ? setPlannedCompletion(createInitialState(date), "acts", 0, true) : null;
      await page.evaluate((state) => {
        if (state) localStorage.setItem("test-cloud", JSON.stringify(state));
        const remove = IDBObjectStore.prototype.delete;
        IDBObjectStore.prototype.delete = function (key) {
          if (key === "pending-guest-adoption:user:synthetic") {
            throw new DOMException("Synthetic adoption cleanup failure", "UnknownError");
          }
          return remove.call(this, key);
        };
      }, existing);
      await page.getByRole("button", { name: "Sign in with Google" }).click();
      await expect(page.getByRole("button", { name: /Reload to finish/ })).toBeVisible();
      await expect(page.getByText("All changes saved", { exact: false })).toHaveCount(0);
      await page.getByRole("button", { name: "Today", exact: true }).click();
      await expect(page.getByRole("checkbox").first()).toBeDisabled();

      // The real pending marker survives the failed deletion and a page reload.
      await page.getByRole("button", { name: /Reload to finish/ }).click();
      await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeVisible();
      await expect(page.getByRole("checkbox", {
        name: hasAccount ? "Mark unread: Acts 1" : "Mark unread: Matthew 1",
      })).toBeEnabled();
      await page.getByRole("checkbox", { name: "Mark read: Genesis 1" }).click();
      await expect.poll(() => page.evaluate(() =>
        JSON.parse(localStorage.getItem("test-cloud")!).activeSession.completedCounts,
      )).toMatchObject({ pentateuch: 1, acts: hasAccount ? 1 : 0, gospels: hasAccount ? 0 : 1 });
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("button", { name: /Device only/ })).toBeVisible();
      await page.getByRole("button", { name: "Today", exact: true }).click();
      await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeEnabled();
      await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
    });
}
