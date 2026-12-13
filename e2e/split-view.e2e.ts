import { expect, test, type Locator } from "@playwright/test";
import { expectNoHorizontalOverflow, openToday } from "./helpers.js";

async function expectTappable(control: Locator) {
  await expect(control).toBeInViewport({ ratio: 1 });
  await expect.poll(() => control.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return element.contains(hit);
  })).toBe(true);
}

test("resizing beside Books preserves the next tap in an expanded reading", async ({ page }) => {
  await page.setViewportSize({ width: 507, height: 768 });
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  const more = page.getByRole("button", { name: "Read more from Gospels" });
  await more.click();
  const less = page.getByRole("button", { name: "Show less from Gospels" });
  const next = page.getByRole("checkbox", { name: "Mark additional chapter read: Matthew 2" });

  for (const [width, height] of [
    [375, 926], [592, 834], [659, 720], [660, 720], [678, 1024], [744, 560], [810, 390],
  ] as const) {
    await test.step(`${width} × ${height}`, async () => {
      await page.setViewportSize({ width, height });
      await expectNoHorizontalOverflow(page);
      await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
      await expect(less).toHaveAttribute("aria-expanded", "true");
      await expectTappable(less);
      const layout = await page.locator(".chapter-section").first().evaluate((section) => {
        const box = (selector: string) => section.querySelector(selector)!.getBoundingClientRect();
        return {
          checks: box(".check-button").left - box(".additional-check").left,
          titles: box(".chapter-copy a").left - box(".additional-copy a").left,
          height: box(".continue-button").height,
        };
      });
      expect(layout.checks).toBe(0);
      expect(layout.titles).toBe(0);
      expect(layout.height).toBeGreaterThanOrEqual(44);
      await expectTappable(page.locator(".books-link"));
      await expectTappable(next);
    });
  }
  await less.click();
  await expect(page.locator(".continuation-panel")).toHaveCount(0);
  await more.click();
  await next.click();
  await expect(page.getByRole("checkbox", { name: "Mark additional chapter unread: Matthew 2" })).toBeChecked();
});

test("landscape keeps the chapter list in reach without scrolling past the illustration", async ({ page }) => {
  await openToday(page);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const [width, height, visible] of [[568, 320, 1], [810, 390, 5], [1024, 768, 10]] as const) {
    await page.setViewportSize({ width, height });
    await expectNoHorizontalOverflow(page);
    await expectTappable(page.locator(".check-button").nth(visible - 1));
    await expectTappable(page.getByRole("button", { name: "Settings", exact: true }));
  }
});

test("open view keeps progress and navigation beside a scrolled reading", async ({ page }) => {
  await page.setViewportSize({ width: 713, height: 544 });
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  for (const [width, height] of [[713, 544], [713, 496], [600, 470], [625, 545], [810, 390]] as const) {
    await test.step(`${width} × ${height}`, async () => {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expectNoHorizontalOverflow(page);
      await expectTappable(page.locator(".check-button").last());
      await expectTappable(page.locator(".books-link"));
      await expectTappable(page.getByRole("button", { name: "History", exact: true }));
      await expect(page.getByRole("progressbar")).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    });
  }
});
