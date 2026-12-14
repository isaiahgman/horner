import { expect, test } from "@playwright/test";

import { createInitialState, setPlannedCompletion } from "../src/domain/state.js";
import { expectNoPendingGuestWrite, openToday } from "./helpers.js";
import { installSyntheticAccount } from "./synthetic-account.js";

test.use({ serviceWorkers: "block", timezoneId: "UTC" });

for (const action of ["chapter tap", "reset"] as const) {
  test(`a stale guest ${action} cannot overwrite reading saved in another tab`, async ({ page, context }) => {
    const stale = await context.newPage();
    await context.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
    await openToday(page);
    await openToday(stale);

    // Both tabs now have the same starting revision. Let the first one's
    // IndexedDB commit finish before the second attempts a competing write.
    await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
    await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
    await expectNoPendingGuestWrite(page);
    await expect(stale.getByRole("checkbox", { name: "Mark read: Matthew 1" })).not.toBeChecked();

    if (action === "chapter tap") {
      await stale.getByRole("checkbox", { name: "Mark read: Acts 1" }).click();
    } else {
      await stale.getByRole("button", { name: "Settings", exact: true }).click();
      stale.once("dialog", (dialog) => dialog.accept());
      await stale.getByRole("button", { name: "Reset to Day 1" }).click();
    }

    const reload = stale.getByRole("button", { name: /reload/i });
    await expect(reload).toBeEnabled();
    await reload.click();
    await expect(stale.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
    await expect(stale.getByRole("checkbox", { checked: true })).toHaveCount(1);

    // A fresh retry should preserve both chapters on the next launch.
    await stale.getByRole("checkbox", { name: "Mark read: Acts 1" }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Mark unread: Acts 1" })).toBeChecked();
  });
}

for (const action of ["chapter tap", "first cloud read"] as const) {
  test(`a stale signed-in ${action} cannot replace or upload over another tab's progress`, async ({
    page, context, baseURL,
  }) => {
    const stale = await context.newPage();
    await context.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
    for (const tab of [page, stale]) {
      await installSyntheticAccount(tab, baseURL!);
      await tab.goto("/", { waitUntil: "domcontentloaded" });
      await expect(tab.getByRole("button", { name: "Sign in with Google" })).toBeEnabled();
    }

    // Only the server has a profile. Both tabs start from its first revision.
    const initial = createInitialState(new Date(2026, 9, 2, 12));
    await stale.evaluate(({ state, pause }) => {
      localStorage.setItem("test-cloud", JSON.stringify(state));
      if (pause) sessionStorage.setItem("hold-cloud", "yes");
    }, { state: initial, pause: action === "first cloud read" });
    await stale.getByRole("button", { name: "Sign in with Google" }).click();
    if (action === "first cloud read") {
      // The adapter captured the old snapshot before the other tab finishes setup.
      await expect.poll(() => stale.evaluate(() => sessionStorage.getItem("cloud-waiting"))).toBe("yes");
    } else {
      await expect(stale.getByRole("button", { name: /Cloud saved/ })).toBeEnabled();
    }
    // Prevent focus refresh or a subsequent reload from masking lost local data.
    await stale.evaluate(() => sessionStorage.setItem("fail-cloud-read", "yes"));

    await page.getByRole("button", { name: "Sign in with Google" }).click();
    await expect(page.getByRole("button", { name: /Cloud saved/ })).toBeEnabled();
    await page.getByRole("checkbox", { name: "Mark read: Matthew 1" }).click();
    const winner = setPlannedCompletion(initial, "gospels", 0, true);
    const cloud = () => page.evaluate(() => JSON.parse(localStorage.getItem("test-cloud")!));
    await expect.poll(cloud).toEqual(winner);

    if (action === "first cloud read") {
      await stale.evaluate(() => sessionStorage.removeItem("hold-cloud"));
    } else {
      await stale.getByRole("checkbox", { name: "Mark read: Acts 1" }).click();
    }
    const reload = stale.getByRole("button", { name: /reload/i });
    await expect(reload).toBeEnabled();
    expect(await stale.evaluate(() => sessionStorage.getItem("cloud-saves"))).toBeNull();
    await reload.click();
    await expect(stale.getByRole("checkbox", { name: "Mark unread: Matthew 1" })).toBeEnabled();
    await expect(stale.getByRole("checkbox", { checked: true })).toHaveCount(1);
    expect(await cloud()).toEqual(winner);
  });
}
