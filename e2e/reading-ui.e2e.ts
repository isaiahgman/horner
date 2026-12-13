import { expect, test } from "@playwright/test";
import { openToday } from "./helpers.js";
import { serializeBackup } from "../src/domain/backup.js";
import { createInitialState, rolloverIfNeeded } from "../src/domain/state.js";

test("chapter arrows hit their own links and leave checkboxes separate", async ({ page }) => {
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  for (const selector of [".additional-row", ".chapter-row:not(.has-continuation)"]) {
    const row = page.locator(selector).first();
    const arrow = row.locator(".open-arrow");
    await arrow.scrollIntoViewIfNeeded();
    const link = await arrow.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return document.elementFromPoint(x + width / 2, y + height / 2)?.closest("a")?.href;
    });
    expect(link).toBe(await row.getByRole("link").getAttribute("href"));
  }
  await page.getByRole("checkbox", { name: "Mark read: Genesis 1" }).click();
  await page.getByRole("checkbox", { name: "Mark unread: Genesis 1" }).click();
  await expect(page.locator(".continuation-panel")).toBeVisible();
});

test("navigation returns to the top and device status opens backup settings", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openToday(page);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeInViewport();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await page.getByRole("button", { name: /Device only/ }).click();
  await expect(page.getByRole("button", { name: "Export JSON backup" })).toBeVisible();
});

test("history loads recent summaries first and mounts chapters only on demand", async ({ page }) => {
  const date = (day: number) => new Date(2026, 0, day, 12);
  let state = createInitialState(date(1));
  for (let day = 2; day <= 32; day++) state = rolloverIfNeeded(state, date(day));
  await page.clock.setFixedTime(date(32));
  await openToday(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "history.json", mimeType: "application/json", buffer: Buffer.from(serializeBackup(state)),
  });
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByText("Backup restored.")).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  const days = page.locator(".history-card");
  await expect(days).toHaveCount(30);
  await expect(days.locator(".chapter-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Show older days" }).click();
  await expect(days).toHaveCount(31);
  await expect(days.last()).toContainText("2026");
  const lastSummary = days.last().locator(":scope > summary");
  await lastSummary.locator(".history-toggle").click();
  await expect(days.locator(".chapter-row")).toHaveCount(10);
  await expect(days.last().getByRole("checkbox")).toHaveCount(0);
  await expect(days.last().getByRole("img")).toHaveCount(10);
  await lastSummary.press("Enter");
  await expect(days.locator(".chapter-row")).toHaveCount(0);
});

test("a valid same-day restore replaces the error and clears old continuation controls", async ({ page }) => {
  const now = new Date(2026, 0, 5, 12);
  await page.clock.setFixedTime(now);
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  await expect(page.locator(".continuation-panel")).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const selectBackup = (text: string) => page.locator('input[type="file"]').setInputFiles({
    name: "progress.json", mimeType: "application/json", buffer: Buffer.from(text),
  });
  await selectBackup("{");
  await expect(page.getByText(/not valid JSON/)).toBeVisible();
  await selectBackup(serializeBackup(createInitialState(now)));
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByText("Backup restored.")).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await expect(page.getByRole("button", { name: "Read more from Gospels" }))
    .toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".continuation-panel")).toHaveCount(0);
});
