import { expect, test, type Page } from "@playwright/test";
import { createInitialState, setPlannedCompletion } from "../src/domain/state.js";
import { installSyntheticAccount } from "./synthetic-account.js";

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const initial = createInitialState(new Date(2026, 10, 3, 12));
const device = setPlannedCompletion(initial, "gospels", 0, true);
const other = setPlannedCompletion(initial, "acts", 0, true);
const cloud = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("test-cloud")!));
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test.beforeEach(async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("A local preview URL is required.");
  await installSyntheticAccount(page, baseURL);
  await page.clock.setFixedTime(new Date("2026-11-03T12:00:00Z"));
  await page.goto("/");
  await page.evaluate((state) => localStorage.setItem("test-cloud", JSON.stringify(state)), initial);
  await button(page, "Sign in with Google").click();
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeVisible();

  // Only the write fails. Keep the real account profile and IndexedDB path.
  await page.evaluate(() => sessionStorage.setItem("fail-cloud-write", "yes"));
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await expect(page.getByRole("button", { name: /Cloud unavailable/ })).toBeVisible();
  expect(await cloud(page)).toEqual(initial);
});

test("a cloud quota failure preserves local edits through an offline restart and a later retry", async ({ page }) => {
  await button(page, "Settings").click();
  await page.locator("summary").filter({ hasText: /diagnostics/i }).click();
  await expect(page.getByText("Cloud quota reached")).toBeVisible();

  await page.evaluate(() => sessionStorage.setItem("fail-cloud-read", "yes"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Mark read: Genesis 1" }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("cloud-saves"))).toBe("2");
  expect(await cloud(page)).toEqual(initial);

  await button(page, "Settings").click();
  await page.evaluate(() => {
    sessionStorage.removeItem("fail-cloud-read");
    sessionStorage.removeItem("fail-cloud-write");
  });
  await button(page, "Retry cloud").click();
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeVisible();
  expect(await cloud(page)).toEqual(setPlannedCompletion(device, "pentateuch", 0, true));
  await page.locator("summary").filter({ hasText: /diagnostics/i }).click();
  await expect(page.getByText("Cloud quota reached")).toHaveCount(0);
  await expect(page.getByText("Up to date", { exact: true })).toBeVisible();
});

test("diagnostics are scoped to the current session and omit reading and account data", async ({ page }) => {
  await button(page, "Settings").click();
  const details = page.locator("details.diagnostics");
  await details.locator("summary").click();
  await expect(details.locator("time")).toHaveAttribute("datetime", "2026-11-03T12:00:00.000Z");
  await expect(details).not.toContainText(/reader@example|synthetic|Matthew|resource-exhausted/);
  await button(page, "Sign out").click();
  await expect(button(page, "Sign in with Google")).toBeVisible();
  await button(page, "Start reading").click();
  await button(page, "Settings").click();
  await details.locator("summary").click();
  await expect(details).toContainText("Off");
  await expect(details.locator("time")).toHaveCount(0);
  await expect(details).not.toContainText("Cloud quota");
});

test("a damaged import cannot replace an unsynced profile", async ({ page }) => {
  await button(page, "Settings").click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "truncated.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":3,'),
  });
  await expect(page.getByText(/not valid JSON/)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem("fail-cloud-read", "yes"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  expect(await cloud(page)).toEqual(initial);
});

// The synthetic server starts from the same revision. Model a second device
// committing independent edits while this browser's upload is blocked.
for (const choice of ["device", "cloud", "higher cloud revision"] as const) {
  test(`divergent progress on reconnect uses the ${choice}`, async ({ page }) => {
    const equalRevision = choice !== "higher cloud revision";
    const remote = equalRevision ? other : setPlannedCompletion(other, "pentateuch", 0, true);
    const prompts: string[] = [];
    page.on("dialog", async (dialog) => {
      prompts.push(dialog.message());
      if (choice === "device") await dialog.accept();
      else await dialog.dismiss();
    });
    await button(page, "Settings").click();
    await page.evaluate((state) => {
      localStorage.setItem("test-cloud", JSON.stringify(state));
      sessionStorage.removeItem("fail-cloud-write");
    }, remote);
    await button(page, "Retry cloud").click();
    await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeVisible();

    const keepDevice = choice === "device";
    expect(await cloud(page)).toEqual(keepDevice ? { ...device, revision: remote.revision + 1 } : remote);
    // A failed server read proves which version was actually committed locally.
    await page.evaluate(() => sessionStorage.setItem("fail-cloud-read", "yes"));
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(equalRevision ? 1 : 2);
    await expect(page.getByRole("checkbox", { name: /Matthew 1$/ })).toBeChecked({ checked: keepDevice });
    await expect(page.getByRole("checkbox", { name: /Acts 1$/ })).toBeChecked({ checked: !keepDevice });
    expect(prompts).toEqual(equalRevision ? [expect.stringContaining("different progress")] : []);
  });
}
