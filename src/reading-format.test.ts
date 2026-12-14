import { afterEach, expect, it, vi } from "vitest";
import { formatDate } from "./reading-format.js";

afterEach(() => vi.unstubAllEnvs());

it("keeps Friday in a backup after moving to a zone that skipped that date", () => {
  vi.stubEnv("TZ", "Pacific/Apia");
  expect(new Date(2011, 11, 30, 12).getDate()).toBe(31);
  const original = new Date("2011-12-30T12:00:00-05:00");
  const label = (style: "long" | "short", year?: "numeric") =>
    original.toLocaleDateString(undefined, {
      timeZone: "America/New_York", weekday: style, month: style, day: "numeric", year,
    });
  expect(formatDate("2011-12-30")).toBe(label("long"));
  expect(formatDate("2011-12-30", "compact")).toBe(label("short", "numeric"));
  expect(formatDate("2011-12-30", "full")).toBe(label("long", "numeric"));
});
