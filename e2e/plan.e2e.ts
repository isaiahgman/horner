import { expect, test, type Page } from "@playwright/test";

import { expectNoHorizontalOverflow } from "./helpers.js";
import { installSyntheticAccount } from "./synthetic-account.js";

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

async function openPicker(page: Page) {
  await page.clock.setFixedTime(new Date("2026-08-03T12:00:00Z"));
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "How many chapters a day?" })).toBeVisible();
  const input = page.getByRole("spinbutton", { name: "Daily chapters" });
  await expect(input).toHaveValue("10");
  return input;
}

async function chooseGoal(page: Page, goal: number) {
  const input = await openPicker(page);
  await input.fill(String(goal));
  await page.getByRole("button", { name: "Start reading" }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", String(goal));
  await expect(page.getByRole("checkbox")).toHaveCount(goal);
}

async function openGoalEditor(page: Page, expectedGoal: number) {
  const change = page.getByRole("button", { name: "Change daily chapters" });
  await change.click();
  const dialog = page.getByRole("dialog", { name: "How many chapters a day?" });
  const input = dialog.getByRole("spinbutton", { name: "Daily chapters" });
  const save = dialog.getByRole("button", { name: "Save changes" });
  await expect(input).toHaveValue(String(expectedGoal));
  await expect(save).toBeDisabled();
  return { change, dialog, input, save };
}

test("custom goals reject invalid entries and the stepper stops at both limits", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const input = await openPicker(page);
  const start = page.getByRole("button", { name: "Start reading" });
  const signIn = page.getByRole("button", { name: "Sign in with Google" });
  const decrease = page.getByRole("button", { name: "Decrease chapters" });
  const increase = page.getByRole("button", { name: "Increase chapters" });
  await expect(input).toHaveAttribute("min", "1");
  await expect(input).toHaveAttribute("max", "30");
  await page.getByRole("button", { name: "Custom" }).click();
  for (const value of ["", "0", "2.5", "31"]) {
    await input.fill(value);
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(start).toBeDisabled();
    await expect(signIn).toBeDisabled();
  }
  await input.fill("29");
  await increase.click();
  await expect(input).toHaveValue("30");
  await expect(increase).toBeDisabled();
  await expect(start).toBeEnabled();
  await expect(signIn).toBeEnabled();
  await input.fill("2");
  await decrease.click();
  await expect(input).toHaveValue("1");
  await expect(decrease).toBeDisabled();
  await expect(start).toBeEnabled();
});

test("Settings keeps a custom goal through unfolding and saves it for an untouched day", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await chooseGoal(page, 1);
  await expect(page.getByRole("checkbox")).toHaveAccessibleName("Mark read: Matthew 1");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const { change, dialog, input, save } = await openGoalEditor(page, 1);
  await expect(dialog.getByRole("button", { name: "Decrease chapters" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /Start reading|Sign in with Google/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Custom" }).click();
  for (const value of ["0", "2.5", "31"]) {
    await input.fill(value);
    await expect(save).toBeDisabled();
  }
  await input.fill("30");
  await page.setViewportSize({ width: 713, height: 544 });
  await expect(input).toHaveValue("30");
  await expect(dialog.getByRole("button", { name: "Increase chapters" })).toBeDisabled();
  await expect(save).toBeInViewport();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect(change).toContainText("30");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "30");
  await expect(page.getByRole("checkbox")).toHaveCount(30);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox")).toHaveCount(30);
});

test("Cancel and Escape discard the draft and return focus to the Settings button", async ({ page }) => {
  await chooseGoal(page, 7);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  for (const dismiss of ["Cancel", "Escape"]) {
    const { change, dialog, save } = await openGoalEditor(page, 7);
    await dialog.getByRole("button", { name: "15", exact: true }).click();
    await expect(save).toBeEnabled();
    if (dismiss === "Cancel") await dialog.getByRole("button", { name: "Cancel" }).click();
    else await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(change).toBeFocused();
    await expect(change).toContainText("7");
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox")).toHaveCount(7);
});

test("a thirty-chapter plan unlocks Matthew 4 as extra reading after Matthew 1–3", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await chooseGoal(page, 30);
  const more = page.getByRole("button", { name: "Read more from Gospels" });
  const chapter = (n: number) => page.getByRole("checkbox", { name: `Mark read: Matthew ${n}`, exact: true });
  await expect(chapter(2)).toBeDisabled();
  await chapter(1).click();
  await expect(chapter(3)).toBeDisabled();
  await chapter(2).click();
  await expect(more).toHaveCount(0);
  await chapter(3).click();
  await more.click();
  const extra = page.getByRole("checkbox", { name: "Mark additional chapter read: Matthew 4" });
  await expect(extra).toBeEnabled();
  await page.setViewportSize({ width: 713, height: 544 });
  await expectNoHorizontalOverflow(page);
  await extra.click();
  await expect(page.getByRole("checkbox", { name: "Mark additional chapter unread: Matthew 4" })).toBeChecked();
  await expect(page.getByText("Beyond the goal · 1 chapter", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "3");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "30");
});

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
  const { dialog, save } = await openGoalEditor(page, 15);
  await dialog.getByRole("button", { name: "2", exact: true }).click();
  await expect(dialog.getByText("Today stays at 15. Your next reading day starts with 2.")).toBeVisible();
  await save.click();
  await expect(dialog).toBeHidden();
  const pending = await openGoalEditor(page, 2);
  await pending.dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "15");
  await expect(chapters).toHaveCount(15);
  await expect(chapters.nth(0)).toBeChecked();
  await expect(chapters.nth(1)).toBeChecked();
  await page.clock.setFixedTime(new Date("2026-08-04T12:00:00Z"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "2");
  await expect(chapters.first()).toHaveAccessibleName("Mark read: Matthew 3");
  await expect(chapters.last()).toHaveAccessibleName("Mark read: Genesis 1");
});

test("extras follow the whole assignment and stay separate through undo and rollover", async ({ page }) => {
  await chooseGoal(page, 15);
  const checkbox = (name: string) => page.getByRole("checkbox", { name, exact: true });
  await checkbox("Mark read: Matthew 1").click();
  await expect(page.getByRole("button", { name: "Read more from Gospels" })).toHaveCount(0);
  await checkbox("Mark read: Matthew 2").click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  await checkbox("Mark additional chapter read: Matthew 3").click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "2 of 15 chapters read");
  await expect(page.getByText("Beyond the goal · 1 chapter")).toBeVisible();

  await expect(checkbox("Mark unread: Matthew 1")).toBeDisabled();
  await checkbox("Mark unread: Matthew 2").click();
  await expect(checkbox("Mark unread: Matthew 2")).toBeChecked();
  await checkbox("Mark additional chapter unread: Matthew 3").click();
  await checkbox("Mark unread: Matthew 2").click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
  await checkbox("Mark read: Matthew 2").click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  await checkbox("Mark additional chapter read: Matthew 3").click();

  await page.clock.setFixedTime(new Date("2026-08-04T12:00:00Z"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox").first()).toHaveAccessibleName("Mark read: Matthew 4");
  await page.getByRole("button", { name: "History", exact: true }).click();
  const summary = page.getByText("2 of 15 completed · +1 more");
  await expect(summary).toBeVisible();
  await summary.click();
  await page.locator(".history-additional-group > summary").click();
  await expect(page.getByRole("link", { name: /Open additional Matthew 3 / })).toBeVisible();
});

test("welcome waits for a valid choice and applies it only to a new Google profile", async ({ page, baseURL }) => {
  await installSyntheticAccount(page, baseURL!);
  await page.goto("/");
  const field = page.getByRole("spinbutton", { name: "Daily chapters" });
  await field.fill("31");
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
