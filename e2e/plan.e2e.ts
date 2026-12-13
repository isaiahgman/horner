import { expect, test, type Page } from "@playwright/test";

import { installSyntheticAccount } from "./synthetic-account.js";
test.use({ serviceWorkers: "block", timezoneId: "UTC" });

async function chooseGoal(page: Page, goal: number) {
  await page.clock.setFixedTime(new Date("2026-08-03T12:00:00Z"));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "How many chapters a day?" })).toBeVisible();
  const input = page.getByRole("spinbutton", { name: "Daily chapters" });
  await expect(input).toHaveValue("10");
  await input.fill(String(goal));
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", String(goal));
  await expect(page.getByRole("checkbox")).toHaveCount(goal);
}

test("a two-chapter plan rotates once across skipped days and keeps the original history", async ({ page }) => {
  await chooseGoal(page, 2);
  const chapters = page.getByRole("checkbox");
  await expect(chapters.first()).toHaveAccessibleName("Mark read: Matthew 1");
  await expect(chapters.last()).toHaveAccessibleName("Mark read: Genesis 1");
  await chapters.first().click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
  await page.clock.setFixedTime(new Date("2026-08-08T12:00:00Z"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(chapters).toHaveCount(2);
  await expect(chapters.first()).toHaveAccessibleName("Mark read: Romans 1");
  await expect(chapters.last()).toHaveAccessibleName("Mark read: 1 Thessalonians 1");
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(page.locator(".history-card")).toHaveCount(1);
  await expect(page.getByText("1 of 2 completed")).toBeVisible();
});

test("a fifteen-chapter plan keeps each list sequential and defers changes after progress", async ({ page }) => {
  await chooseGoal(page, 15);
  const chapters = page.getByRole("checkbox");
  await expect(chapters.nth(0)).toHaveAccessibleName("Mark read: Matthew 1");
  await expect(chapters.nth(1)).toHaveAccessibleName("Mark read: Matthew 2");
  await expect(chapters.nth(2)).toHaveAccessibleName("Mark read: Genesis 1");
  await expect(chapters.nth(3)).toHaveAccessibleName("Mark read: Genesis 2");
  await expect(chapters.nth(1)).toBeDisabled();
  await chapters.first().click();
  await chapters.nth(1).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Daily chapters").selectOption("2");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "15");
  await page.clock.setFixedTime(new Date("2026-08-04T12:00:00Z"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "2");
  await expect(chapters.first()).toHaveAccessibleName("Mark read: Matthew 3");
  await expect(chapters.last()).toHaveAccessibleName("Mark read: Genesis 1");
});

test("welcome waits for a valid choice and applies it only to a new Google profile", async ({ page, baseURL }) => {
  await installSyntheticAccount(page, baseURL!);
  await page.goto("/");
  const field = page.getByRole("spinbutton", { name: "Daily chapters" });
  await field.fill("101");
  await expect(page.getByRole("button", { name: "Start reading" })).toBeDisabled();
  const signIn = page.getByRole("button", { name: "Sign in with Google" });
  await expect(signIn).toBeDisabled();
  await page.reload();
  await expect(field).toHaveValue("10");
  await page.getByRole("button", { name: "2", exact: true }).click();
  await signIn.click();
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeEnabled();
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  await page.getByRole("checkbox").first().click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("test-cloud")!)))
    .toMatchObject({ settings: { dailyGoal: 2 }, activeSession: { completedCounts: { gospels: 1 } } });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await field.fill("15");
  await signIn.click();
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeEnabled();
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  await expect(page.getByRole("checkbox").first()).toBeChecked();
});
