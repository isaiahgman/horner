import { expect, test } from "@playwright/test";
import { openToday } from "./helpers.js";

test("Welcome previews appearance without changing the chapter draft and carries it into Settings", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const appearance = page.getByRole("radiogroup", { name: "Appearance" });
  const dark = appearance.getByRole("radio", { name: "Dark" });
  const light = appearance.getByRole("radio", { name: "Light" });
  const chapters = page.getByRole("spinbutton", { name: "Daily chapters" });
  const root = page.locator("html");
  const color = page.locator('meta[name="theme-color"]');
  await expect(dark).toBeChecked();
  await expect(root).toHaveAttribute("data-palette", "dark");
  await expect(color).toHaveAttribute("content", "#0d0d0d");

  await chapters.fill("7");
  await light.click();
  await expect(light).toBeChecked();
  await expect(dark).not.toBeChecked();
  await expect(root).toHaveAttribute("data-palette", "light");
  await expect(color).toHaveAttribute("content", "#ffffff");
  await expect(chapters).toHaveValue("7");

  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(light).toBeChecked();
  await page.getByRole("button", { name: "Start reading" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Appearance" })).toHaveValue("light");
  await page.getByRole("button", { name: "Change daily chapters" }).click();
  await expect(page.getByRole("dialog", { name: "How many chapters a day?" })).toBeVisible();
  await expect(appearance).toHaveCount(0);
});

test("Welcome follows System until the reader slides or uses the arrow keys", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("horner-next-ten-appearance", "system"));
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const light = page.getByRole("radio", { name: "Light" });
  const dark = page.getByRole("radio", { name: "Dark" });
  await expect(light).toBeChecked();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(dark).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");

  const slider = await page.getByRole("radiogroup", { name: "Appearance" }).boundingBox();
  if (!slider) throw new Error("Appearance switch is hidden");
  const y = slider.y + slider.height / 2;
  await page.mouse.move(slider.x + slider.width / 4, y);
  await page.mouse.down();
  await page.mouse.move(slider.x + slider.width * 0.75, y, { steps: 6 });
  await page.mouse.up();
  await expect(light).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await light.press("ArrowLeft");
  await expect(dark).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("Welcome tabs share appearance but keep independent chapter drafts", async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto("/", { waitUntil: "domcontentloaded" });
    await expect(tab.getByRole("radio", { name: "Dark" })).toBeChecked();
  }
  await page.getByRole("button", { name: "15", exact: true }).click();
  await other.getByRole("radio", { name: "Light" }).click();
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
  await expect(page.getByRole("spinbutton", { name: "Daily chapters" })).toHaveValue("15");
  await page.getByRole("radio", { name: "Dark" }).click();
  await expect(other.getByRole("radio", { name: "Dark" })).toBeChecked();
  await expect(other.getByRole("spinbutton", { name: "Daily chapters" })).toHaveValue("10");
});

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

test("open tabs share appearance while System uses each tab's device colors", async ({ page, context }) => {
  const other = await context.newPage();
  await page.emulateMedia({ colorScheme: "light" });
  await other.emulateMedia({ colorScheme: "dark" });
  for (const tab of [page, other]) {
    await openToday(tab);
    await tab.getByRole("button", { name: "Settings", exact: true }).click();
  }

  await page.getByLabel("Appearance").selectOption("light");
  await expect(other.getByLabel("Appearance")).toHaveValue("light");
  await expect(other.locator("html")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(other.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#ffffff");

  await other.getByLabel("Appearance").selectOption("system");
  await expect(page.getByLabel("Appearance")).toHaveValue("system");
  await expect(page.locator("html")).toHaveAttribute("data-palette", "light");
  await expect(other.locator("html")).toHaveAttribute("data-palette", "dark");
  await other.getByLabel("Appearance").selectOption("dark");
  await expect(page.getByLabel("Appearance")).toHaveValue("dark");
  await expect(page.locator("html")).toHaveCSS("background-color", "rgb(13, 13, 13)");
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
