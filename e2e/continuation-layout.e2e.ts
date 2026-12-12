import { expect, test, type Locator } from "@playwright/test";
import { openToday } from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openToday(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
});

// Reproduce a reader tapping near the bottom of a phone, just above navigation.
async function placeAboveNavigation(control: Locator) {
  await control.evaluate((button) => {
    const nav = document.querySelector(".bottom-nav")!.getBoundingClientRect();
    window.scrollBy(0, button.getBoundingClientRect().bottom - nav.top + 8);
  });
}

function canTap(control: Locator) {
  return control.evaluate((button) => {
    const nav = document.querySelector(".bottom-nav")!.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return rect.top >= 0 && rect.bottom <= nav.top && button.contains(hit);
  });
}

async function checkInPlace(control: Locator) {
  const top = () => control.evaluate((button) => button.getBoundingClientRect().top);
  const before = await top();
  await control.click();
  await expect(control).toBeChecked();
  expect(Math.abs(await top() - before)).toBeLessThanOrEqual(1);
}

test("opening More near the bottom brings the next chapter above navigation", async ({ page }) => {
  await page.getByRole("checkbox", { name: "Mark read: Acts 1" }).click();
  const more = page.getByRole("button", { name: "Read more from Acts" });
  await placeAboveNavigation(more);
  await more.click();
  const next = page.getByRole("checkbox", { name: "Mark additional chapter read: Acts 2" });
  await expect(next).toBeEnabled();
  await expect.poll(() => canTap(next)).toBe(true);
});

test("Collapse returns keyboard focus to the More button that opened the list", async ({ page }) => {
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("checkbox", { name: "Mark read: Genesis 1" }).click();
  const more = page.getByRole("button", { name: "Read more from Pentateuch" });
  await more.click();
  await page.getByRole("button", { name: "Collapse", exact: true }).press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
});

test("the first additional completion stays in place and leaves the next checkbox clear", async ({ page }) => {
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  const next = page.getByRole("checkbox", { name: "Mark additional chapter read: Matthew 3" });
  await placeAboveNavigation(next);
  await checkInPlace(page.locator(".additional-check").first());
  await expect(next).toBeEnabled();
  // A transient message must never cover the next tap, even for a few seconds.
  expect(await canTap(next)).toBe(true);
});

test("the tenth core completion leaves the checked chapter in place", async ({ page }) => {
  // Finish at the top so scroll anchoring cannot mask a new summary moving the list.
  const core = page.locator(".chapter-row .check-button");
  await core.evaluateAll((buttons) => {
    for (const button of buttons.slice(1)) (button as HTMLButtonElement).click();
  });
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "9");
  await checkInPlace(core.first());
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "10");
});
