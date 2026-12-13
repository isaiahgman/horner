import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow, openToday } from "./helpers.js";

async function slideAcrossAppearance(page: Page) {
  const appearance = page.getByRole("radiogroup", { name: "Appearance" });
  await appearance.scrollIntoViewIfNeeded();
  const slider = await appearance.boundingBox();
  if (!slider) throw new Error("Appearance switch is hidden");
  const y = slider.y + slider.height / 2;
  await page.mouse.move(slider.x + slider.width / 6, y);
  await page.mouse.down();
  await page.mouse.move(slider.x + slider.width * 5 / 6, y, { steps: 6 });
  await page.mouse.up();
}

test("Welcome previews appearance without changing the chapter draft and carries it into Settings", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const appearance = page.getByRole("radiogroup", { name: "Appearance" });
  const dark = appearance.getByRole("radio", { name: "Dark" });
  const light = appearance.getByRole("radio", { name: "Light" });
  const chapters = page.getByRole("spinbutton", { name: "Daily chapters" });
  const root = page.locator("html");
  const color = page.locator('meta[name="theme-color"]');
  await expect(appearance.getByRole("radio")).toHaveCount(2);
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
  await expect(appearance.getByRole("radio")).toHaveCount(3);
  await expect(light).toBeChecked();
  await page.getByRole("button", { name: "Change daily chapters" }).click();
  const dialog = page.getByRole("dialog", { name: "How many chapters a day?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("radiogroup", { name: "Appearance" })).toHaveCount(0);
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

  await slideAcrossAppearance(page);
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

test("Settings supports sliding from Dark to System and stepping through Light with the keyboard", async ({ page }) => {
  await openToday(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const appearance = page.getByRole("radiogroup", { name: "Appearance" });
  const dark = appearance.getByRole("radio", { name: "Dark" });
  const light = appearance.getByRole("radio", { name: "Light" });
  const system = appearance.getByRole("radio", { name: "System" });
  await expect(dark).toBeChecked();
  await slideAcrossAppearance(page);
  await expect(system).toBeChecked();
  await expectNoHorizontalOverflow(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
  await system.press("ArrowLeft");
  await expect(light).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await light.press("ArrowLeft");
  await expect(dark).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("dark is the default, light persists and System follows the device", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openToday(page);
  const root = page.locator("html");
  const color = page.locator('meta[name="theme-color"]');
  const appearance = page.getByRole("radiogroup", { name: "Appearance" });
  const light = appearance.getByRole("radio", { name: "Light" });
  const system = appearance.getByRole("radio", { name: "System" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(root).toHaveCSS("background-color", "rgb(13, 13, 13)");
  await expect(color).toHaveAttribute("content", "#0d0d0d");

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(appearance.getByRole("radio", { name: "Dark" })).toBeChecked();
  await light.click();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(color).toHaveAttribute("content", "#ffffff");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(light).toBeChecked();
  await system.click();
  await expect(color).toHaveAttribute("content", "#0d0d0d");
  await expect(system).toBeChecked();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(color).toHaveAttribute("content", "#ffffff");
  await expect(root).toHaveAttribute("data-theme", "system");
  await expect(root).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(system).toBeChecked();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(system).toBeChecked();
  await expect(root).toHaveAttribute("data-palette", "light");
});

test("open tabs share appearance while System uses each tab's device colors", async ({ page, context }) => {
  const other = await context.newPage();
  await page.emulateMedia({ colorScheme: "light" });
  await other.emulateMedia({ colorScheme: "dark" });
  for (const tab of [page, other]) {
    await openToday(tab);
    await tab.getByRole("button", { name: "Settings", exact: true }).click();
  }

  await page.getByRole("radio", { name: "Light" }).click();
  await expect(other.getByRole("radio", { name: "Light" })).toBeChecked();
  await expect(other.locator("html")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(other.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#ffffff");

  await other.getByRole("radio", { name: "System" }).click();
  await expect(page.getByRole("radio", { name: "System" })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-palette", "light");
  await expect(other.locator("html")).toHaveAttribute("data-palette", "dark");
  await other.getByRole("radio", { name: "Dark" }).click();
  await expect(page.getByRole("radio", { name: "Dark" })).toBeChecked();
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
  const light = page.getByRole("radio", { name: "Light" });
  await light.click();
  await expect(light).toBeChecked();
  await expect(page.getByText(/Appearance changed for this session only/)).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});
