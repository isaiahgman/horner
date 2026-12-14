import { expect, test, type Page } from "@playwright/test";
import { createInitialState, setPlannedCompletion } from "../src/domain/state.js";
import { installSyntheticAccount } from "./synthetic-account.js";

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

const day = (n: number) => new Date(Date.UTC(2026, 10, n, 12));
const initial = createInitialState(new Date(2026, 10, 3, 12));
const cloud = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("test-cloud")!));

test.beforeEach(async ({ page, baseURL }) => {
  await installSyntheticAccount(page, baseURL!);
  await page.clock.setFixedTime(day(3));
  await page.goto("/");
  await page.evaluate(state => localStorage.setItem("test-cloud", JSON.stringify(state)), initial);
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeVisible();
});

async function reopen(page: Page, date: number, status: RegExp) {
  await page.clock.setFixedTime(day(date));
  await page.reload();
  await expect(page.getByRole("button", { name: status })).toBeVisible();
}

test("two days of failed reads cannot outrank a phone edit", async ({ page }) => {
  const phone = setPlannedCompletion(initial, "acts", 0, true);
  await page.evaluate(state => {
    sessionStorage.setItem("fail-cloud-read", "yes");
    localStorage.setItem("test-cloud", JSON.stringify(state));
  }, phone);
  await reopen(page, 4, /Cloud unavailable/);
  await reopen(page, 5, /Cloud unavailable/);
  const prompts: string[] = [];
  page.on("dialog", dialog => { prompts.push(dialog.message()); return dialog.dismiss(); });
  await page.evaluate(() => sessionStorage.removeItem("fail-cloud-read"));
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Retry cloud" }).click();
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeVisible();
  expect(await cloud(page)).toEqual(phone);
  expect(prompts).toEqual([]);
  await page.evaluate(() => sessionStorage.setItem("fail-cloud-read", "yes"));
  await reopen(page, 5, /Cloud unavailable/);
  await expect(page.getByRole("checkbox", { name: "Mark read: Acts 2", exact: true })).toBeEnabled();
});

test("opening Today online and tapping a stale row never publishes a date change", async ({ page }) => {
  await reopen(page, 4, /Cloud saved/);
  await page.clock.setFixedTime(day(5));
  const row = page.getByRole("checkbox", { name: "Mark read: Matthew 1" });
  await row.click();
  await expect(page.getByText(/Your tap was not applied/)).toBeVisible();
  await expect(row).toBeEnabled();
  expect(await cloud(page)).toEqual(initial);
  expect(await page.evaluate(() => sessionStorage.getItem("cloud-saves"))).toBeNull();
  await row.click();
  await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeVisible();
  expect(await cloud(page)).toMatchObject({
    revision: 1,
    history: [initial.activeSession],
    activeSession: { readingDate: "2026-11-05", completedCounts: { gospels: 1 } },
  });
});

test("the first offline edit saves the displayed day and survives a restart", async ({ page }) => {
  await page.evaluate(() => {
    sessionStorage.setItem("fail-cloud-read", "yes");
    sessionStorage.setItem("fail-cloud-write", "yes");
  });
  await reopen(page, 4, /Cloud unavailable/);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("cloud-saves"))).toBe("1");
  await reopen(page, 4, /Cloud unavailable/);
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
  expect(await cloud(page)).toEqual(initial);
});
