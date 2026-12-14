import { getEventListeners } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { watchForPwaUpdates } from "./pwa-updates.js";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function resume(target: Window | Document) {
  target.dispatchEvent(new Event(target === window ? "focus" : "visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
}

describe("PWA update checks", () => {
  it("allows the first event immediately and the next exactly 30 seconds later", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    watchForPwaUpdates({ update });

    await resume(window);
    expect(update).toHaveBeenCalledOnce();
    await resume(document);
    await vi.advanceTimersByTimeAsync(29_999);
    await resume(window);
    expect(update).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    await resume(document);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("ignores hidden events without spending the first visible check", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    watchForPwaUpdates({ update });
    Object.assign(document, { hidden: true });
    await resume(window);
    await resume(document);
    expect(update).not.toHaveBeenCalled();

    Object.assign(document, { hidden: false });
    await resume(document);
    expect(update).toHaveBeenCalledOnce();
  });

  it("waits for a pending check but measures the interval from its start", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    const update = vi.fn().mockReturnValue(pending);
    watchForPwaUpdates({ update });

    await resume(window);
    await vi.advanceTimersByTimeAsync(30_000);
    await resume(document);
    expect(update).toHaveBeenCalledOnce();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    await resume(window);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("recovers from a failed check and detaches both listeners on stop", async () => {
    const update = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const stop = watchForPwaUpdates({ update });
    await resume(window);
    await vi.advanceTimersByTimeAsync(30_000);
    await resume(document);
    expect(update).toHaveBeenCalledTimes(2);

    stop();
    expect(getEventListeners(window, "focus")).toHaveLength(0);
    expect(getEventListeners(document, "visibilitychange")).toHaveLength(0);
  });
});
