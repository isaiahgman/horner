import { expect, type Page } from "@playwright/test";

export const guestJournalPrefix = "horner-next-ten-pending-v6:guest:";

export async function expectNoPendingGuestWrite(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(
    (prefix) => Object.keys(localStorage).filter((key) => key.startsWith(prefix)),
    guestJournalPrefix,
  )).toEqual([]);
}

export async function openToday(page: Page, url = "/"): Promise<void> {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { level: 1, name: "Next Ten" })).toBeVisible();
  const start = page.getByRole("button", { name: "Start reading", exact: true });
  if (await start.isVisible()) await start.click();
  await expect(page.getByRole("checkbox")).toHaveCount(10);
  await expect(page.getByRole("checkbox", { name: "Mark read: Matthew 1" })).toBeEnabled();
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const measurements = await page.evaluate(() => {
    const documentElement = document.documentElement;
    const navRect = document.querySelector(".bottom-nav")?.getBoundingClientRect();
    const shellRect = document.querySelector(".app-shell")?.getBoundingClientRect();
    return {
      viewportWidth: window.innerWidth,
      documentWidth: documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      navLeft: navRect?.left ?? -1,
      navRight: navRect?.right ?? window.innerWidth + 1,
      shellLeft: shellRect?.left ?? -1,
      shellRight: shellRect?.right ?? window.innerWidth + 1,
    };
  });

  expect(measurements.documentWidth).toBeLessThanOrEqual(measurements.viewportWidth);
  expect(measurements.bodyWidth).toBeLessThanOrEqual(measurements.viewportWidth);
  expect(measurements.navLeft).toBeGreaterThanOrEqual(0);
  expect(measurements.navRight).toBeLessThanOrEqual(measurements.viewportWidth);
  expect(measurements.shellLeft).toBeGreaterThanOrEqual(0);
  expect(measurements.shellRight).toBeLessThanOrEqual(measurements.viewportWidth);
}
