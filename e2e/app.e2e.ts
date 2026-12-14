import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test } from "@playwright/test";

import { expectNoHorizontalOverflow, openToday } from "./helpers.js";
import { parseBackupJson } from "../src/domain/backup.js";
import { createInitialState, setPlannedCompletion } from "../src/domain/state.js";

const STARTING_CHAPTERS = [
  "Matthew 1",
  "Genesis 1",
  "Romans 1",
  "1 Thessalonians 1",
  "Job 1",
  "Psalm 1",
  "Proverbs 1",
  "Joshua 1",
  "Isaiah 1",
  "Acts 1",
] as const;

test("rapid checkbox taps persist in order across an immediate reload", async ({ page }) => {
  await openToday(page);

  await page.locator(".check-button").evaluateAll((buttons) => {
    const controls = buttons as HTMLButtonElement[];
    controls[0]?.click();
    controls[0]?.click();
    controls[0]?.click();
    for (const control of controls.slice(1, 6)) control.click();
  });

  // Reload as soon as the synchronous burst finishes. This deliberately gives
  // IndexedDB no artificial settling delay and catches stale-state/write-order bugs.
  await page.reload({ waitUntil: "domcontentloaded" });

  await expect(page.getByRole("checkbox")).toHaveCount(10);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(6);
  await expect(page.getByRole("checkbox", { checked: false })).toHaveCount(4);
  await expect(page.getByRole("progressbar", { name: "Chapters completed today" }))
    .toHaveAttribute("aria-valuenow", "6");

  for (const chapter of STARTING_CHAPTERS.slice(0, 6)) {
    await expect(page.getByRole("checkbox", { name: `Mark unread: ${chapter}` })).toBeVisible();
    await expect(page.getByRole("link", { name: `Open ${chapter} on ESV.org in a new tab` })).toBeVisible();
  }
  for (const chapter of STARTING_CHAPTERS.slice(6)) {
    await expect(page.getByRole("checkbox", { name: `Mark read: ${chapter}` })).toBeVisible();
  }
});

test("additional chapters preserve 10 of 10 and survive an immediate reload", async ({ page }) => {
  await openToday(page);

  await page.locator(".chapter-row .check-button").evaluateAll((buttons) => {
    for (const button of buttons) (button as HTMLButtonElement).click();
  });
  await expect(page.getByRole("progressbar", { name: "Chapters completed today" }))
    .toHaveAttribute("aria-valuenow", "10");
  await expect(page.getByText("Today's ten are complete.")).toBeVisible();

  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  const matthew2 = page.getByRole("checkbox", {
    name: "Mark additional chapter read: Matthew 2",
  });
  const matthew3 = page.getByRole("checkbox", {
    name: "Mark additional chapter read: Matthew 3",
  });
  await expect(matthew2).toBeEnabled();
  await expect(matthew3).toBeDisabled();
  await matthew2.click();
  await page.getByRole("checkbox", {
    name: "Mark additional chapter read: Matthew 3",
  }).click();
  await page.getByRole("checkbox", {
    name: "Mark additional chapter read: Matthew 4",
  }).click();

  await expect(page.getByText("Beyond the ten · 3 chapters")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Chapters completed today" }))
    .toHaveAttribute("aria-valuenow", "10");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox")).toHaveCount(10);
  await expect(page.getByRole("progressbar", { name: "Chapters completed today" }))
    .toHaveAttribute("aria-valuenow", "10");
  await page.getByRole("button", {
    name: "Continue Gospels; 3 additional chapters read",
  }).click();
  await expect(page.getByRole("checkbox", {
    name: "Mark additional chapter unread: Matthew 4",
  })).toBeEnabled();
  await expect(page.getByRole("checkbox", {
    name: "Mark additional chapter unread: Matthew 2",
  })).toBeDisabled();
  await page.getByRole("checkbox", { name: "Mark unread: Matthew 1" }).click();
  await expect(page.getByText(
    "Undo 3 additional chapters before marking the core chapter unread.",
  )).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Chapters completed today" }))
    .toHaveAttribute("aria-valuenow", "10");
});

test("additional chapters reveal stable batches and allow tail-only undo", async ({ page }) => {
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  await expect(page.locator(".continuation-panel")).toBeVisible();
  await page.getByRole("checkbox", { name: "Mark unread: Matthew 1" }).click();
  await expect(page.locator(".continuation-panel")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Read more from Gospels" }))
    .toHaveCount(0);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();

  for (const chapter of ["Matthew 2", "Matthew 3", "Matthew 4"]) {
    await page.getByRole("checkbox", {
      name: `Mark additional chapter read: ${chapter}`,
    }).click();
  }

  await expect(page.getByRole("link", {
    name: "Open additional Matthew 5 on ESV.org in a new tab",
  })).toHaveCount(0);
  const showNext = page.getByRole("button", { name: "Show next 3 chapters" });
  await expect(showNext).toBeVisible();
  await showNext.press("Enter");
  await expect(page.getByRole("link", {
    name: "Open additional Matthew 5 on ESV.org in a new tab",
  })).toBeVisible();
  const nextChapter = page.getByRole("checkbox", {
    name: "Mark additional chapter read: Matthew 5",
  });
  await expect(nextChapter).toBeFocused();
  await expect(nextChapter).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("checkbox", {
    name: "Mark additional chapter read: Matthew 6",
  })).toBeDisabled();

  await page.getByRole("button", { name: "History", exact: true }).click();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(nextChapter).toBeEnabled();
  await nextChapter.click();
  await page.getByRole("checkbox", {
    name: "Mark additional chapter unread: Matthew 5",
  }).click();
  await expect(page.getByText("Beyond the ten · 3 chapters")).toBeVisible();
  await expect(page.getByRole("checkbox", {
    name: "Mark additional chapter unread: Matthew 4",
  })).toBeEnabled();
});

test("one list can track twenty chapters through quiet three-chapter batches", async ({ page }) => {
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();

  for (let chapter = 2; chapter <= 20; chapter += 1) {
    await page.getByRole("checkbox", {
      name: `Mark additional chapter read: Matthew ${chapter}`,
    }).click();
    if (chapter < 20 && (chapter - 1) % 3 === 0) {
      await page.getByRole("button", { name: "Show next 3 chapters" }).click();
    }
  }

  await expect(page.getByText("Beyond the ten · 19 chapters")).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Chapters completed today" }))
    .toHaveAttribute("aria-valuenow", "1");
  const earlier = page.getByRole("button", {
    name: "Show 15 earlier additional chapters",
  });
  await earlier.press("Enter");
  const hide = page.getByRole("button", { name: "Hide 15 earlier additional chapters" });
  await expect(hide).toBeFocused();
  const first = page.getByRole("link", { name: /Open additional Matthew 2 / });
  await expect(first).toBeInViewport({ ratio: 1 });
  await hide.press("Enter");
  await expect(first).toHaveCount(0);
  const next = page.getByRole("checkbox", { name: "Mark additional chapter read: Matthew 21" });
  await expect(next).toBeFocused();
  await expect(next).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("Beyond the ten · 19 chapters")).toBeVisible();
  for (let chapter = 20; chapter >= 14; chapter -= 1) {
    await page.getByRole("checkbox", {
      name: `Mark additional chapter unread: Matthew ${chapter}`,
    }).click();
  }
  await expect(page.getByText("Beyond the ten · 12 chapters")).toBeVisible();
  await expect(page.getByRole("checkbox", {
    name: "Mark additional chapter unread: Matthew 13",
  })).toBeEnabled();
  await expect(page.getByRole("checkbox", {
    name: "Mark additional chapter read: Matthew 14",
  })).toBeEnabled();
  await page.getByRole("button", { name: "Collapse" }).click();
  await expect(page.getByRole("button", {
    name: "Continue Gospels; 12 additional chapters read",
  })).toBeVisible();
});

test("a boundary-crossing tap rolls over without changing the stale chapter", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 7, 15, 3, 59, 0) });
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();

  await page.clock.setFixedTime(new Date(2026, 7, 15, 4, 0, 0));
  await page.getByRole("checkbox", {
    name: "Mark additional chapter read: Matthew 2",
  }).click();

  await expect(page.getByText(
    "A new reading day has begun. Your tap was not applied; please try again.",
  )).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Mark read: Matthew 2" })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Chapters completed today" }))
    .toHaveAttribute("aria-valuenow", "0");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("checkbox", { name: "Mark read: Matthew 2" })).toBeVisible();
});

test("history keeps the original ten count separate from exact additional chapters", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 7, 15, 12, 0, 0) });
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  for (const chapter of ["Matthew 2", "Matthew 3"]) {
    await page.getByRole("checkbox", {
      name: `Mark additional chapter read: ${chapter}`,
    }).click();
  }

  await page.clock.setFixedTime(new Date(2026, 7, 16, 12, 0, 0));
  await page.getByRole("checkbox", { name: "Mark read: Genesis 1" }).click();
  const rollover = page.getByText(/A new reading day has begun/);
  await expect(rollover).toBeVisible();
  await page.getByRole("button", { name: "History" }).click();
  await expect(rollover).toHaveCount(0);

  const historyCard = page.locator(".history-card").first();
  await expect(historyCard.getByText("1 of 10 completed · +2 more")).toBeVisible();
  await historyCard.locator("summary").first().click();
  await expect(historyCard.getByText("Beyond the ten")).toBeVisible();
  const extras = historyCard.locator(".history-additional-group");
  await expect(extras.locator(".additional-row")).toHaveCount(0);
  await extras.locator("summary").click();
  await expect(historyCard.getByRole("link", {
    name: "Open additional Matthew 2 on ESV.org in a new tab",
  })).toBeVisible();
  await expect(historyCard.getByRole("link", {
    name: "Open additional Matthew 3 on ESV.org in a new tab",
  })).toBeVisible();
  await expect(historyCard.getByRole("checkbox")).toHaveCount(0);
  await expect(historyCard.getByRole("button")).toHaveCount(0);
  for (const chapter of ["Matthew 1", "Matthew 2", "Matthew 3"]) {
    await expect(historyCard.getByRole("img", { name: `Read: ${chapter}`, exact: true })).toBeVisible();
  }
  await historyCard.getByRole("img", { name: "Read: Matthew 3", exact: true }).click();
  await extras.locator("summary").click();
  await expect(extras.locator(".additional-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Today" }).click();
  await expect(page.getByRole("checkbox", { name: "Mark read: Matthew 4" })).toBeEnabled();
});

test("past chapters stay read-only while today's progress is editable", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 7, 15, 12) });
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.clock.setFixedTime(new Date(2026, 7, 16, 12));
  await page.reload();
  await page.getByRole("checkbox", { name: "Mark read: Matthew 2" }).click();
  await page.getByRole("button", { name: "History" }).click();

  const day = page.locator(".history-card").first();
  await day.locator("summary").first().click();
  await expect(day.getByRole("checkbox")).toHaveCount(0);
  await day.getByRole("img", { name: "Read: Matthew 1", exact: true }).click();
  await day.getByRole("img", { name: "Unread: Genesis 1", exact: true }).click();
  await expect(day.getByText("1 of 10 completed")).toBeVisible();
  await expect(day.getByRole("link", { name: /Open Matthew 1 / })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 2" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Mark read: Genesis 1" })).toBeEnabled();
  await page.getByRole("button", { name: "History" }).click();
  await day.locator("summary").first().click();
  await expect(day.getByRole("img", { name: "Read: Matthew 1", exact: true })).toBeVisible();
  await expect(day.getByRole("img", { name: "Unread: Genesis 1", exact: true })).toBeVisible();
});

test.describe("portable backup recovery", () => {
  test.use({ timezoneId: "UTC", serviceWorkers: "block" });

  test("exported reading recovers in a fresh browser and keeps the pre-import safety copy", async ({ browser, browserName, baseURL, ignoreHTTPSErrors, context, page }) => {
    if (!baseURL) throw new Error("The recovery test requires a local baseURL.");
    const previewUrl = new URL(baseURL);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(previewUrl.hostname)) {
      throw new Error("The recovery test must only run against a loopback preview.");
    }
    const origin = previewUrl.origin;
    // Both profiles are synthetic and signed out. Deny all non-preview traffic,
    // including Firebase, rather than exercising recovery against a live account.
    await context.route("**/*", (route) => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    const yesterday = new Date("2026-10-01T12:00:00Z");
    const today = new Date("2026-10-02T12:00:00Z");
    // Domain assertions run in Node, whose timezone is independent of the browser.
    const assertionDay = new Date(2026, 9, 2, 12);
    await page.clock.setFixedTime(yesterday);
    await openToday(page);
    await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
    await page.getByRole("button", { name: "Read more from Gospels" }).click();
    await page.getByRole("checkbox", { name: "Mark additional chapter read: Matthew 2" }).click();
    await page.getByRole("checkbox", { name: "Mark read: Acts 1" }).click();
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByLabel("Reading day begins").selectOption("6");

    await page.clock.setFixedTime(today);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("checkbox", { name: "Mark read: Matthew 3" }).click();
    await page.getByRole("button", { name: "Read more from Gospels" }).click();
    await page.getByRole("checkbox", { name: "Mark additional chapter read: Matthew 4" }).click();
    await page.getByRole("checkbox", { name: "Mark read: Genesis 1" }).click();
    await page.getByRole("button", { name: "Settings" }).click();
    const exportedDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export JSON backup" }).click();
    const exportedPath = await (await exportedDownloadPromise).path();
    expect(exportedPath).toBeTruthy();
    const exported = parseBackupJson(await readFile(exportedPath!, "utf8"), assertionDay);
    expect(exported.history).toHaveLength(1);
    expect(exported.history[0]?.completedCounts).toMatchObject({ gospels: 2, acts: 1 });
    expect(exported.activeSession.completedCounts).toMatchObject({ gospels: 2, pentateuch: 1 });
    expect(exported.settings.rolloverHour).toBe(6);

    // A new context has no source IndexedDB, journal, service worker, or auth
    // session. The downloaded file is the only recovery input carried across.
    const restoredContext = await browser.newContext({
      ...devices[browserName === "webkit" ? "iPhone 13" : "Pixel 7"],
      baseURL,
      ignoreHTTPSErrors,
      timezoneId: "UTC",
      serviceWorkers: "block",
      acceptDownloads: true,
    });
    try {
      await restoredContext.route("**/*", (route) => new URL(route.request().url()).origin === origin
        ? route.continue() : route.abort());
      const restoredPage = await restoredContext.newPage();
      await restoredPage.clock.setFixedTime(today);
      await openToday(restoredPage);
      await expect(restoredPage.getByRole("checkbox", { checked: true })).toHaveCount(0);
      // Make the destination different so the safety copy must preserve the
      // pre-import profile, not the imported data or an empty placeholder.
      await restoredPage.getByRole("checkbox", { name: "Mark read: Job 1" }).click();
      await restoredPage.getByRole("button", { name: "Settings" }).click();
      const fileChooserPromise = restoredPage.waitForEvent("filechooser");
      await restoredPage.getByRole("button", { name: "Import JSON backup" }).focus();
      await restoredPage.keyboard.press("Enter");
      const chooser = await fileChooserPromise;
      const safetyDownloadPromise = restoredPage.waitForEvent("download");
      await chooser.setFiles(exportedPath!);
      await restoredPage.getByRole("button", { name: "Restore", exact: true }).click();
      const safetyDownload = await safetyDownloadPromise;
      const safetyPath = await safetyDownload.path();
      expect(safetyDownload.suggestedFilename()).toContain("-before-import.json");
      expect(safetyPath).toBeTruthy();
      expect(parseBackupJson(await readFile(safetyPath!, "utf8"), assertionDay))
        .toEqual(setPlannedCompletion(createInitialState(assertionDay), "wisdom", 0, true));
      await expect(restoredPage.getByText("Backup restored.")).toBeVisible();

      await restoredPage.reload({ waitUntil: "domcontentloaded" });
      await expect(restoredPage.getByRole("checkbox", { name: "Mark unread: Matthew 3" })).toBeVisible();
      await expect(restoredPage.getByRole("checkbox", { name: "Mark unread: Genesis 1" })).toBeVisible();
      await expect(restoredPage.getByRole("checkbox", { name: "Mark read: Job 1" })).toBeVisible();
      await expect(restoredPage.getByRole("checkbox", { name: "Mark read: Acts 2" })).toBeVisible();
      await restoredPage.getByRole("button", { name: "Continue Gospels; 1 additional chapter read" }).click();
      await expect(restoredPage.getByRole("checkbox", { name: "Mark additional chapter unread: Matthew 4" })).toBeVisible();
      await restoredPage.getByRole("button", { name: "History", exact: true }).click();
      const historyCard = restoredPage.locator(".history-card");
      await expect(historyCard).toHaveCount(1);
      await historyCard.locator("summary").first().click();
      await expect(historyCard.getByRole("img", { name: "Read: Matthew 1", exact: true })).toBeVisible();
      await historyCard.locator(".history-additional-group summary").click();
      await expect(historyCard.getByRole("img", { name: "Read: Matthew 2", exact: true })).toBeVisible();
      await restoredPage.getByRole("button", { name: "Settings" }).click();
      await expect(restoredPage.getByLabel("Reading day begins")).toHaveValue("6");
      const restoredDownloadPromise = restoredPage.waitForEvent("download");
      await restoredPage.getByRole("button", { name: "Export JSON backup" }).click();
      const restoredPath = await (await restoredDownloadPromise).path();
      expect(restoredPath).toBeTruthy();
      const restored = parseBackupJson(await readFile(restoredPath!, "utf8"), assertionDay);
      expect(restored.revision).toBeGreaterThan(exported.revision);
      expect({ ...restored, revision: exported.revision }).toEqual(exported);
    } finally {
      await restoredContext.close();
    }
  });
});

test("confirmed reset returns to Day 1 and downloads a safety backup", async ({ page }) => {
  await openToday(page);
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Settings" }).click();

  page.once("dialog", (dialog) => dialog.accept());
  const safetyDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Reset to Day 1" }).click();
  await safetyDownloadPromise;
  await expect(page.getByText(/Progress reset to Day 1/)).toBeVisible();

  await page.getByRole("button", { name: "Today" }).click();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  for (const chapter of STARTING_CHAPTERS) {
    await expect(page.getByRole("link", { name: `Open ${chapter} on ESV.org in a new tab` })).toBeVisible();
  }
});

test("chapter links go to ESV.org and the Apple Books shortcut opens the Reader’s Bible edition", async ({ page }) => {
  await openToday(page);
  for (const chapter of STARTING_CHAPTERS) {
    const link = page.getByRole("link", { name: `Open ${chapter} on ESV.org in a new tab` });
    await expect(link).toHaveAttribute("href", `https://www.esv.org/${chapter.replaceAll(" ", "+")}/`);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
  }

  const edition = page.getByRole("link", { name: /Apple Books/ });
  await expect(edition).toHaveAttribute("href", "https://books.apple.com/us/book/esv-readers-bible-ebook/id943512322");
  await expect(edition).toHaveAttribute("referrerpolicy", "no-referrer");
  await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
  await page.getByRole("button", { name: "Read more from Gospels" }).click();
  await expect(page.getByRole("link", { name: /Open additional Matthew 2 / }))
    .toHaveAttribute("href", "https://www.esv.org/Matthew+2/");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme} mode has no automated WCAG A/AA violations`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await openToday(page);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("radio", { name: colorScheme === "light" ? "Light" : "Dark" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-palette", colorScheme);
    await page.getByRole("button", { name: "Today", exact: true }).click();
    await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
    await page.getByRole("button", { name: "Read more from Gospels" }).click();
    await page.getByRole("checkbox", {
      name: "Mark additional chapter read: Matthew 2",
    }).click();

    const todayResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(todayResults.violations, JSON.stringify(todayResults.violations, null, 2)).toEqual([]);

    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Settings" })).toBeVisible();
    const settingsResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(settingsResults.violations, JSON.stringify(settingsResults.violations, null, 2)).toEqual([]);

    await page.getByRole("button", { name: "Change daily chapters" }).click();
    await page.getByRole("button", { name: "2", exact: true }).click();
    const pickerResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(pickerResults.violations, JSON.stringify(pickerResults.violations, null, 2)).toEqual([]);
    await page.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "History" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "History" })).toBeVisible();
    const historyResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    expect(historyResults.violations, JSON.stringify(historyResults.violations, null, 2)).toEqual([]);
  });
}

test("phone layouts do not overflow horizontally", async ({ page }) => {
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 412, height: 915 },
  ]) {
    await page.setViewportSize(viewport);
    await openToday(page);
    const coreMatthew = page.getByRole("checkbox", { name: "Mark read: Matthew 1" });
    if (await coreMatthew.isVisible()) await coreMatthew.click();
    await page.getByRole("button", { name: /Gospels/ }).click();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Settings" })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("button", { name: "Today" }).click();
    await page.getByRole("checkbox", { name: "Mark unread: Matthew 1" }).click();
    await expect(page.getByRole("checkbox", { name: "Mark read: Matthew 1" })).toBeEnabled();
  }
});
