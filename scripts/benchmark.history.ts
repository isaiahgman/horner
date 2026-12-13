import { expect, test, type Page } from "@playwright/test";
import { encodeCloudCurrent } from "../src/data/cloud-codec.js";
import { LIST_IDS, READING_LIST_BY_ID } from "../src/domain/lists.js";
import { createInitialState, createSession, DEFAULT_ROLLOVER_HOUR, type ReadingState } from "../src/domain/state.js";

// Match the preview’s UTC reading date. Playwright’s clock would stub the Performance API.
const today = new Date(Date.now() - DEFAULT_ROLLOVER_HOUR * 3_600_000);
const database = "qa-preview:horner-next-ten";
const trials = 5;

// One chapter on each list every day, followed by an untouched active session.
// Build a linear fixture instead of repeatedly copying growing history arrays.
function profile(days: number): ReadingState {
  const initial = createInitialState(today);
  const cursors = { ...initial.cursors };
  const history = Array.from({ length: days }, (_, i) => {
    const date = new Date(today.getTime() + (i - days) * 86_400_000);
    const session = createSession(date.toISOString().slice(0, 10), cursors);
    const completedCounts = { ...session.completedCounts };
    for (const id of LIST_IDS) {
      completedCounts[id] = 1;
      cursors[id] = (cursors[id] + 1) % READING_LIST_BY_ID[id].chapters.length;
    }
    return { ...session, completedCounts };
  });
  const activeSession = createSession(today.toISOString().slice(0, 10), cursors);
  return { ...initial, cursors, activeSession, history, revision: days * 11 };
}

async function seed(page: Page, state: ReadingState) {
  await page.evaluate(({ database, serialized }) => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(database);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("appStateV3", "readwrite");
      tx.objectStore("appStateV3").put({
        id: "guest", state: JSON.parse(serialized), writeToken: "ab".repeat(16),
      });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }), { database, serialized: JSON.stringify(state) });
}

function observe(database: string) {
  const observer = new MutationObserver(() => {
    if (document.querySelector('[role="checkbox"]:enabled')) {
      performance.mark("ready");
      observer.disconnect();
    }
  });
  observer.observe(document, { childList: true, attributes: true, subtree: true });

  // Include the guarded read, serialization and the asynchronous commit.
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (...args) {
    const tx = transaction.apply(this, args);
    if (this.name === database && tx.mode === "readwrite" && performance.getEntriesByName("tap").length) {
      performance.mark("transaction");
      tx.addEventListener("complete", () => performance.mark("committed"));
    }
    return tx;
  };
  document.addEventListener("click", (event) => {
    const button = (event.target as Element).closest("button");
    if (!button) return;
    const isTap = button.getAttribute("role") === "checkbox";
    const mark = isTap ? "tap" : "navigate";
    performance.mark(mark);
    const render = new MutationObserver(() => {
      if (!isTap && !document.querySelector(".history-card, .empty-state")) return;
      document.body.getBoundingClientRect(); // Include layout up to the DOM change, before paint.
      performance.mark(mark + "Layout");
      render.disconnect();
    });
    if (isTap) render.observe(button, { attributeFilter: ["aria-checked"] });
    else render.observe(document.body, { childList: true, subtree: true });
  }, true);
}

test("measure synthetic history on an isolated guest build", async ({ page, context, browser, baseURL }) => {
  await context.route("**/*", (route) => new URL(route.request().url()).origin === baseURL
    ? route.continue() : route.abort());
  await page.goto("/");
  await expect(page.getByRole("complementary", { name: "QA preview" })).toBeVisible();
  const checkbox = page.getByRole("checkbox").first();
  await expect(checkbox).toBeEnabled();
  const cdp = await context.newCDPSession(page);
  await page.addInitScript(observe, database);
  const rows = [];
  for (const days of [0, 365, 1825, 3650, 7300, 10000]) {
    const state = profile(days);
    const encoded = encodeCloudCurrent(state);
    await seed(page, state);
    const samples: Record<string, number>[] = [];
    for (let i = 0; i < trials; i++) {
      await page.reload();
      await expect(checkbox).toBeEnabled();
      await expect(checkbox).toHaveAttribute("aria-checked", String(Boolean(i % 2)));
      await checkbox.click();
      await page.waitForFunction(() => performance.getEntriesByName("committed").length > 0, null, { timeout: 10_000 });
      await page.getByRole("button", { name: "History", exact: true }).click();
      await expect(page.locator(".history-card")).toHaveCount(Math.min(days, 30));
      const timings = await page.evaluate(() => {
        const time = (name: string) => performance.getEntriesByName(name)[0]!.startTime;
        return {
          ready: time("ready"),
          tap: time("tapLayout") - time("tap"),
          idb: time("committed") - time("transaction"),
          saved: time("committed") - time("tap"),
          history: time("navigateLayout") - time("navigate"),
        };
      });
      await cdp.send("HeapProfiler.collectGarbage");
      const heap = (await cdp.send("Runtime.getHeapUsage")).usedSize / 2 ** 20;
      const json = await page.evaluate((doc) => {
        const start = performance.now();
        for (let n = 0; n < 20; n++) JSON.stringify(doc);
        return (performance.now() - start) / 20;
      }, encoded);
      samples.push({ ...timings, heap, json });
    }
    const medians = Object.keys(samples[0]!).map((key) => {
      const sorted = samples.map((s) => s[key]!).sort((a, b) => a - b);
      return [key, Number(sorted[Math.floor(trials / 2)]!.toFixed(2))];
    });
    rows.push({ days, ...Object.fromEntries(medians), bytes: Buffer.byteLength(JSON.stringify(encoded)) });
  }
  console.log(`Chromium ${browser.version()}, ${trials} runs per size, medians in ms, heap in MiB`);
  console.table(rows);
});
