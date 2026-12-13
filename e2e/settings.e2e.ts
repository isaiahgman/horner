import { expect, test } from "@playwright/test";
import { openToday } from "./helpers.js";

test("changing the reading hour updates Today before the first tap", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 7, 3, 3, 15));
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  await page.getByLabel("Reading day begins").selectOption("2");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await page.getByRole("checkbox", { name: "Mark read: Matthew 2" }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
  await settings.click();
  await page.getByLabel("Reading day begins").selectOption("6");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 2" })).toBeChecked();
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(page.locator(".history-card")).toHaveCount(1);
});

test("persistent storage shows the browser grant on later visits without requesting again", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "storage", { value: {
      persisted: async () => sessionStorage.getItem("requests") === "2",
      persist: async () => {
        const count = Number(sessionStorage.getItem("requests")) + 1;
        sessionStorage.setItem("requests", String(count));
        return count === 2;
      },
    } });
  });
  await openToday(page);
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  const request = page.getByRole("button", { name: "Request persistent storage" });
  await request.click();
  await expect(page.getByText(/browser declined/)).toBeVisible();
  await request.click();
  await expect(page.getByText("Persistent storage is on")).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await settings.click();
  await expect(page.getByText("Persistent storage is on")).toBeVisible();
  await expect(request).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("requests"))).toBe("2");
});

test("unsupported storage offers a backup instead of an unusable request", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "storage", { value: undefined }));
  await openToday(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByText("Persistent storage unavailable")).toBeVisible();
  await expect(page.getByRole("button", { name: "Request persistent storage" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Export JSON backup" })).toBeEnabled();
});
