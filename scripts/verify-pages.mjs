import { chromium, devices, expect } from "@playwright/test";

const sha = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(sha ?? "")) {
  throw new Error("Usage: node scripts/verify-pages.mjs <full deployed commit SHA>");
}

const site = new URL("https://isaiahgman.github.io/horner/");
const build = sha.slice(0, 12);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    ...devices["Pixel 7"],
    locale: "en-US",
    timezoneId: "UTC",
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  // Keep synthetic writes in this disposable browser, even on the live site.
  await page.context().route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    return url.origin === site.origin && url.pathname.startsWith(site.pathname)
      && ["GET", "HEAD"].includes(request.method()) ? route.continue() : route.abort();
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const chapter = (name) => page.getByRole("checkbox", { name, exact: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(15_000);

  await page.clock.setFixedTime(new Date("2026-08-07T12:00:00Z"));
  await page.goto(site.href, { waitUntil: "domcontentloaded" });
  await button("Start reading").click();
  await button("Settings").click();
  await page.getByText("Diagnostics", { exact: true }).click();
  await expect(page.locator('.diagnostics dt:text-is("Build") + dd')).toHaveText(build);

  await button("Today").click();
  await chapter("Mark read: Matthew 1").click();
  await button("Read more from Gospels").click();
  await chapter("Mark additional chapter read: Matthew 2").click();
  await chapter("Mark additional chapter read: Matthew 3").click();
  await chapter("Mark additional chapter unread: Matthew 3").click();
  await page.reload();
  await button("Continue Gospels; 1 additional chapter read").click();
  await expect(chapter("Mark additional chapter unread: Matthew 2")).toBeChecked();
  await expect(chapter("Mark additional chapter read: Matthew 3")).toBeEnabled();

  await page.clock.setFixedTime(new Date("2026-08-10T12:00:00Z"));
  await page.reload();
  await expect(chapter("Mark read: Matthew 3")).toBeEnabled();
  await expect(chapter("Mark read: Genesis 1")).toBeEnabled();
  await button("History").click();
  const days = page.locator(".history-card");
  await expect(days).toHaveCount(1);
  await expect(days).toContainText("Friday, August 7, 2026");
  expect(errors).toEqual([]);
  console.log(`${site.href} build ${build} passed guest save, undo, reload, rollover and history.`);
} finally {
  await browser.close();
}
