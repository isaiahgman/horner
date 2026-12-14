import { expect, test, type Page } from "@playwright/test";

import { createInitialState, setPlannedCompletion, setDailyGoal } from "../src/domain/state.js";
import { openToday } from "./helpers.js";
import { installSyntheticAccount } from "./synthetic-account.js";

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const day = new Date(2026, 10, 3, 12);
const alice = setPlannedCompletion(createInitialState(day, { rolloverHour: 4, dailyGoal: 6 }), "gospels", 0, true);
const bob = setPlannedCompletion(createInitialState(day, { rolloverHour: 4, dailyGoal: 8 }), "pentateuch", 0, true);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const profiles = (page: Page) => page.evaluate(() => ({
  alice: JSON.parse(localStorage.getItem("test-cloud:alice")!),
  bob: JSON.parse(localStorage.getItem("test-cloud:bob")!),
  unauthorizedAccess: sessionStorage.getItem("unexpected-account"),
}));

async function signIn(page: Page, uid: "alice" | "bob", goal: number) {
  await page.evaluate((next) => sessionStorage.setItem("next-user", next), uid);
  await button(page, "Sign in with Google").click();
  await expect(button(page, "Sign out")).toBeEnabled();
  await expect(page.locator(".cloud-card")).toContainText(`${uid}@example.test`);
  await expect(page.locator("body")).not.toContainText(uid === "alice" ? "bob@example.test" : "alice@example.test");
  await expect(button(page, "Change daily chapters")).toContainText(String(goal));
  await button(page, "Today").click();
  await expect(page.getByRole("checkbox")).toHaveCount(goal);
}

async function signOut(page: Page) {
  await button(page, "Settings").click();
  await button(page, "Sign out").click();
  await expect(button(page, "Sign in with Google")).toBeEnabled();
  await expect(page.locator("body")).not.toContainText("@example.test");
  await expect(button(page, "Change daily chapters")).toContainText("10");
}

test.beforeEach(async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("A local preview URL is required.");
  await installSyntheticAccount(page, baseURL);
  await page.clock.setFixedTime(new Date("2026-11-03T12:00:00Z"));
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Acts 1" }).click();
  await button(page, "Settings").click();
  await page.evaluate((state) => localStorage.setItem("test-cloud:alice", JSON.stringify(state)), alice);
});

test("two readers on one browser keep their own goals, cloud saves and local guest progress", async ({ page }) => {
  await page.evaluate((state) => localStorage.setItem("test-cloud:bob", JSON.stringify(state)), bob);
  await signIn(page, "alice", 6);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Mark read: Romans 1" }).click();
  const savedAlice = setPlannedCompletion(alice, "romansToHebrews", 0, true);
  await expect.poll(() => profiles(page)).toEqual({ alice: savedAlice, bob, unauthorizedAccess: null });
  await signOut(page);

  await signIn(page, "bob", 8);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(page.getByRole("checkbox", { name: "Mark unread: Genesis 1" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Mark read: Psalm 1" }).click();
  const savedBob = setPlannedCompletion(bob, "psalms", 0, true);
  await expect.poll(() => profiles(page)).toEqual({ alice: savedAlice, bob: savedBob, unauthorizedAccess: null });
  await signOut(page);

  await signIn(page, "alice", 6);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(2);
  await expect(page.getByRole("checkbox", { name: "Mark unread: Romans 1" })).toBeChecked();
  await signOut(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(page.getByRole("checkbox", { name: "Mark unread: Acts 1" })).toBeChecked();
  expect(await profiles(page)).toEqual({ alice: savedAlice, bob: savedBob, unauthorizedAccess: null });
});

test("saving a daily goal updates only the signed-in reader", async ({ page }) => {
  await page.evaluate((state) => localStorage.setItem("test-cloud:bob", JSON.stringify(state)), bob);
  await signIn(page, "alice", 6);
  await button(page, "Settings").click();
  await button(page, "Change daily chapters").click();
  const field = page.getByRole("spinbutton", { name: "Daily chapters" });
  await expect(field).toHaveValue("6");
  await field.fill("14");
  expect(await profiles(page)).toEqual({ alice, bob, unauthorizedAccess: null });
  await button(page, "Save changes").click();
  await expect.poll(() => profiles(page)).toEqual({ alice: setDailyGoal(alice, 14), bob, unauthorizedAccess: null });
  await expect(button(page, "Change daily chapters")).toContainText("14");
  await button(page, "Today").click();
  await expect(page.getByRole("checkbox")).toHaveCount(6);
  await signOut(page);
  await button(page, "Today").click();
  await expect(page.getByRole("checkbox", { name: "Mark unread: Acts 1" })).toBeChecked();
});

test("a late write failure cannot lock a new reader or copy guest progress into their account", async ({ page }) => {
  await signIn(page, "alice", 6);
  await page.evaluate(() => sessionStorage.setItem("reject-late", "alice"));
  await page.getByRole("checkbox", { name: "Mark read: Genesis 1" }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("save-waiting"))).toBe("alice");
  await signOut(page);

  // The shared guest has read Acts. Bob has no existing cloud or local account.
  await signIn(page, "bob", 10);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await page.evaluate(() => sessionStorage.removeItem("reject-late"));
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("save-waiting"))).toBeNull();
  await page.getByRole("checkbox", { name: "Mark read: Job 1" }).click();
  await expect.poll(() => profiles(page)).toEqual({
    alice,
    bob: setPlannedCompletion(createInitialState(day), "wisdom", 0, true),
    unauthorizedAccess: null,
  });
  await signOut(page);
  await button(page, "Today").click();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await expect(page.getByRole("checkbox", { name: "Mark unread: Acts 1" })).toBeChecked();
});

test("a failed device edit waits for a successful retry before cloud backup", async ({ page }) => {
  await signIn(page, "alice", 6);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "appStateV3" && value?.id === "user:alice") {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("Synthetic local failure", "QuotaExceededError");
      }
      return put.call(this, value, key);
    };
  });
  await page.getByRole("checkbox", { name: "Mark read: Romans 1" }).click();
  await expect(page.getByRole("alert")).toContainText("could not save locally");
  expect((await profiles(page)).alice).toEqual(alice);
  expect(await page.evaluate(() => sessionStorage.getItem("cloud-saves"))).toBeNull();

  await button(page, "Settings").click();
  await button(page, "Retry cloud").click();
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect((await profiles(page)).alice).toEqual(setPlannedCompletion(alice, "romansToHebrews", 0, true));
});
