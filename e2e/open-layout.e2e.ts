import { expect, test, type Locator } from "@playwright/test";
import { serializeBackup } from "../src/domain/backup.js";
import {
  completeNextAdditionalChapter,
  createInitialState,
  rolloverIfNeeded,
  setPlannedCompletion,
} from "../src/domain/state.js";
import { expectNoHorizontalOverflow, openToday } from "./helpers.js";

async function expectColumns(left: Locator, right: Locator) {
  await expect(left).toBeInViewport();
  await expect(right).toBeInViewport();
  await expect.poll(async () => {
    const [a, b] = await Promise.all([left.boundingBox(), right.boundingBox()]);
    return !!a && !!b && a.x + a.width <= b.x && a.y < b.y + b.height && b.y < a.y + a.height;
  }).toBe(true);
}

test("History keeps the selected reading when folding and reopening", async ({ page }) => {
  const date = (day: number) => new Date(2026, 8, day, 12);
  const first = setPlannedCompletion(createInitialState(date(1)), "gospels", 0, true);
  const second = rolloverIfNeeded(completeNextAdditionalChapter(first, "gospels", 1), date(2));
  const today = rolloverIfNeeded(second, date(3));
  await page.clock.setFixedTime(date(3));
  await page.setViewportSize({ width: 713, height: 544 });
  await openToday(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "history.json", mimeType: "application/json", buffer: Buffer.from(serializeBackup(today)),
  });
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByText("Backup restored.")).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();

  const dates = page.locator("button.history-card");
  const detail = page.locator(".history-detail");
  await expect(dates).toHaveCount(2);
  await expect(page.getByRole("heading", { name: "History" })).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
  await expectColumns(dates.first(), detail);
  await expect(dates.first()).toHaveAttribute("aria-current", "true");
  await expect(detail.getByRole("img", { name: "Unread: Matthew 3", exact: true })).toBeVisible();
  await dates.first().press("ArrowDown");
  await expect(dates.last()).toBeFocused();
  await expect(dates.last()).toHaveAttribute("aria-current", "true");
  await dates.last().press("ArrowUp");
  await expect(dates.first()).toHaveAttribute("aria-current", "true");
  await dates.last().click();
  await expect(detail.getByRole("img", { name: "Read: Matthew 1", exact: true })).toBeVisible();
  await expect(page.locator(".chapter-row")).toHaveCount(10);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 390, height: 844 });
  const expanded = page.locator(".history-card[open]");
  await expect(expanded.getByRole("img", { name: "Read: Matthew 1", exact: true })).toBeVisible();
  await expect(expanded.locator(".chapter-row")).toHaveCount(10);
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 600, height: 470 });
  await expectColumns(dates.first(), detail);
  await expect(dates.last()).toHaveAttribute("aria-current", "true");
  await expect(detail.getByRole("img", { name: "Read: Matthew 1", exact: true })).toBeVisible();
  await detail.locator(".history-additional-group > summary").click();
  await expect(detail.getByRole("link", { name: /Open additional Matthew 2 / }))
    .toHaveAttribute("href", "https://www.esv.org/Matthew+2/");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test("Settings puts backups beside preferences and retains the selection when folded", async ({ page }) => {
  await page.setViewportSize({ width: 713, height: 544 });
  await openToday(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const cloud = page.locator(".cloud-card");
  const backups = page.locator(".backup-settings");
  const appearance = page.getByRole("radiogroup", { name: "Appearance" });
  const light = appearance.getByRole("radio", { name: "Light" });
  await expectColumns(cloud, backups);
  await expectNoHorizontalOverflow(page);
  await light.click();
  await page.setViewportSize({ width: 600, height: 470 });
  await expectColumns(cloud, backups);
  await expectNoHorizontalOverflow(page);
  await expect(page.getByRole("button", { name: "Import JSON backup" })).toBeInViewport();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(light).toBeChecked();
  await expect.poll(async () => {
    const [a, b] = await Promise.all([cloud.boundingBox(), backups.boundingBox()]);
    return !!a && !!b && a.y + a.height <= b.y;
  }).toBe(true);
  await expectNoHorizontalOverflow(page);
  await appearance.getByRole("radio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-palette", "dark");
});
