import { expect, test } from "@playwright/test";
import { openToday } from "./helpers.js";

test("dark is the default, light persists and System follows the device", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openToday(page);
  const root = page.locator("html");
  const color = page.locator('meta[name="theme-color"]');
  const setting = page.getByLabel("Appearance");
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(root).toHaveCSS("background-color", "rgb(13, 13, 13)");
  await expect(color).toHaveAttribute("content", "#0d0d0d");

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(setting).toHaveValue("dark");
  await setting.selectOption("light");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(color).toHaveAttribute("content", "#ffffff");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(setting).toHaveValue("light");
  await setting.selectOption("system");
  await expect(color).toHaveAttribute("content", "#0d0d0d");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(color).toHaveAttribute("content", "#ffffff");
  await expect(root).toHaveAttribute("data-theme", "system");
  await expect(root).toHaveCSS("background-color", "rgb(255, 255, 255)");
});

test("blocked storage leaves appearance usable for this session", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Storage blocked", "SecurityError"); },
    });
  });
  await openToday(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Appearance").selectOption("light");
  await expect(page.getByText(/Appearance changed for this session only/)).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});
