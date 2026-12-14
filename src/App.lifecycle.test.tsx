import { getEventListeners } from "node:events";
import { describe, expect, it, vi } from "vitest";

import { createInitialState, setPlannedCompletion, type ReadingState } from "./domain/state.js";
import {
  deferred, harness, mountApp, unmountApp, NOW, SCOPE_A, SCOPE_B, USER_A, USER_B,
} from "../tests/app-harness.js";

describe("account changes during guest-adoption reconciliation", () => {
  it.each(["cleared", "replaced", "unchanged"])(
    "rechecks the original guest claim on reconnect when another tab left it %s",
    async (marker) => {
      const base = createInitialState(NOW);
      const guest = setPlannedCompletion(setPlannedCompletion(base, "gospels", 0, true), "acts", 0, true);
      const remote = setPlannedCompletion(base, "wisdom", 0, true);
      const pending = { state: guest, claimToken: "a".repeat(32) };
      harness.load.mockResolvedValue(guest);
      harness.readAdoption.mockResolvedValue(pending);
      harness.loadCloud.mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue({ state: remote, needsMigration: false });

      const changeAccount = await mountApp();
      changeAccount(USER_A);
      const offline = { initial: "local", value: "offline" };
      await vi.waitFor(() => expect(harness.stateUpdates).toContainEqual(offline));
      harness.replace.mockClear();

      // A transient metadata read failure must not erase the original claim.
      harness.stateUpdates.length = 0;
      harness.readAdoption.mockRejectedValueOnce(new Error("metadata unavailable"));
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => expect(harness.stateUpdates).toContainEqual(offline));

      if (marker === "cleared") harness.readAdoption.mockResolvedValue(undefined);
      if (marker === "replaced") {
        harness.readAdoption.mockResolvedValue({ ...pending, claimToken: "b".repeat(32) });
      }
      window.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.saveCloud).not.toHaveBeenCalled();
      expect(harness.createCloud).not.toHaveBeenCalled();
      if (marker === "unchanged") {
        expect(harness.replace).toHaveBeenCalledExactlyOnceWith(SCOPE_A, remote, guest, pending.claimToken);
        expect(harness.clearAdoption).toHaveBeenCalledExactlyOnceWith(SCOPE_A, pending.claimToken);
      } else {
        expect(harness.replace).not.toHaveBeenCalled();
        expect(harness.clearAdoption).not.toHaveBeenCalled();
        expect(harness.stateUpdates).toContainEqual({ initial: undefined, value: "setup" });
      }
    },
  );

  const cases = (["recovery write", "adoption cleanup"] as const).flatMap((pauseAt) =>
    (["unchanged", "new account", "sign-out", "new generation", "unmount"] as const)
      .map((transition) => ({ pauseAt, transition })),
  );

  it.each(cases)("keeps recovery scoped after $pauseAt / $transition", async ({ pauseAt, transition }) => {
    const guest = createInitialState(NOW);
    const remoteA = setPlannedCompletion(createInitialState(new Date("2026-10-01T12:00:00")), "gospels", 0, true);
    const nextProfile = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    const pendingA = { state: guest, claimToken: "a".repeat(32) };
    const recoveryWrite = deferred();
    let recoveryStarted = false;
    let changedGeneration = false;

    harness.load.mockImplementation(async () => changedGeneration ? nextProfile : guest);
    harness.readAdoption.mockImplementation(async () => changedGeneration ? undefined : pendingA);
    harness.createCloud.mockResolvedValue(false);
    let readsA = 0;
    harness.loadCloud.mockImplementation(async () => {
      if (changedGeneration) return { state: nextProfile, needsMigration: false };
      readsA += 1;
      return readsA === 1 ? undefined : { state: remoteA, needsMigration: true };
    });
    harness.replace.mockImplementation(async (scope: string, state: ReadingState) => {
      if (scope === SCOPE_A && state === remoteA && pauseAt === "recovery write") {
        recoveryStarted = true;
        await recoveryWrite.promise;
      }
    });
    harness.clearAdoption.mockImplementation(async () => {
      if (pauseAt === "adoption cleanup") {
        recoveryStarted = true;
        await recoveryWrite.promise;
      }
      return true;
    });

    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(recoveryStarted).toBe(true));

    // Firebase can notify this tab when another tab switches accounts, even
    // while the current tab's controls are locked by reconciliation.
    if (transition === "unmount") {
      unmountApp();
    } else if (transition !== "unchanged") {
      changedGeneration = true;
      const nextUser = transition === "sign-out" ? null
        : transition === "new generation" ? USER_A : USER_B;
      changeAccount(nextUser);
      await vi.waitFor(() => expect(harness.load).toHaveBeenLastCalledWith(
        nextUser ? `user:${nextUser.uid}` : "guest",
      ));
      await vi.advanceTimersByTimeAsync(0);
      expect(harness.stateUpdates).toContainEqual({ initial: undefined, value: nextProfile });
    }
    const beforeResume = {
      updates: harness.stateUpdates.length,
      localWrites: harness.replace.mock.calls.length,
      saves: harness.saveCloud.mock.calls.length,
    };
    recoveryWrite.resolve();
    await vi.waitFor(() => expect(harness.clearAdoption).toHaveBeenCalledWith(SCOPE_A, pendingA.claimToken));
    await vi.advanceTimersByTimeAsync(0);

    if (transition !== "unchanged") {
      expect(harness.saveCloud.mock.calls).toHaveLength(beforeResume.saves);
      expect(harness.replace.mock.calls).toHaveLength(beforeResume.localWrites);
      // Releasing the old lock is allowed; publishing old reading/account
      // state or a misleading sync status after the transition is not.
      expect(harness.stateUpdates.slice(beforeResume.updates)
        .filter(({ initial }) => initial === undefined || initial === "local")).toEqual([]);
    } else {
      // Migrate the stored copy. Only the displayed plan advances to Matthew 2.
      expect(harness.saveCloud).toHaveBeenCalledExactlyOnceWith(USER_A.uid, remoteA);
      expect(harness.stateUpdates).toContainEqual({ initial: undefined, value: expect.objectContaining({
        revision: remoteA.revision,
        activeSession: expect.objectContaining({
          chapters: expect.objectContaining({ gospels: "matthew:2" }),
        }),
      }) });
    }
    expect(harness.clearAdoption).toHaveBeenCalledExactlyOnceWith(SCOPE_A, pendingA.claimToken);
  });

  it("keeps the new account's pending-adoption guard and unavailable status", async () => {
    const guest = createInitialState(NOW);
    // No rollover or migration is needed, so the obsolete recovery would
    // previously publish 'saved' even without submitting a cloud write.
    const remoteA = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    const pendingA = { state: guest, claimToken: "a".repeat(32) };
    const pendingB = { state: guest, claimToken: "b".repeat(32) };
    const cleanup = deferred();
    harness.load.mockResolvedValue(guest);
    harness.readAdoption.mockImplementation(async (scope: string) => scope === SCOPE_A ? pendingA : pendingB);
    harness.createCloud.mockResolvedValue(false);
    let readsA = 0;
    harness.loadCloud.mockImplementation(async (uid: string) => {
      if (uid === USER_B.uid) throw new Error("synthetic offline response");
      readsA += 1;
      return readsA === 1 ? undefined : { state: remoteA, needsMigration: false };
    });
    harness.clearAdoption.mockImplementation(async () => {
      await cleanup.promise;
      return true;
    });

    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(harness.clearAdoption).toHaveBeenCalledWith(SCOPE_A, pendingA.claimToken));
    changeAccount(USER_B);
    await vi.waitFor(() => expect(harness.stateUpdates).toContainEqual({ initial: "local", value: "offline" }));
    const updates = harness.stateUpdates.length;
    const localWrites = harness.replace.mock.calls.length;
    cleanup.resolve();
    await vi.advanceTimersByTimeAsync(0);

    expect(harness.saveCloud).not.toHaveBeenCalled();
    expect(harness.replace.mock.calls).toHaveLength(localWrites);
    expect(harness.stateUpdates.slice(updates)
      .filter(({ initial }) => initial === undefined || initial === "local")).toEqual([]);
    expect(harness.clearAdoption).toHaveBeenCalledExactlyOnceWith(SCOPE_A, pendingA.claimToken);
    // Removing B's claim in a second tab must stop the retry before any
    // server read. That proves A's late cleanup left B's guard intact.
    harness.readAdoption.mockResolvedValue(undefined);
    harness.loadCloud.mockClear();
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.readAdoption).toHaveBeenLastCalledWith(SCOPE_B);
    expect(harness.stateUpdates).toContainEqual({ initial: undefined, value: "setup" });
    expect(harness.loadCloud).not.toHaveBeenCalled();
  });
});

describe("profile identity across asynchronous account changes", () => {
  it.each([USER_A, USER_B])("drops the old cloud read after waiting for writes across an auth event for %j", async (next) => {
    const { waitForCloudWrites } = await import("./data/cloud.js");
    const pending = deferred();
    vi.mocked(waitForCloudWrites).mockReturnValueOnce(pending.promise);
    const local = createInitialState(NOW);
    harness.load.mockResolvedValue(local);
    harness.loadCloud.mockResolvedValue({ state: local, needsMigration: false });

    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(waitForCloudWrites).toHaveBeenCalledTimes(1));
    changeAccount(next);
    await vi.waitFor(() => expect(harness.loadCloud).toHaveBeenCalledWith(next.uid));
    pending.resolve();
    await vi.advanceTimersByTimeAsync(0);

    expect(harness.loadCloud).toHaveBeenCalledTimes(1);
    expect(harness.replace).toHaveBeenCalledTimes(1);
    expect(harness.saveCloud).not.toHaveBeenCalled();
  });

  it("does not reread a competing create for an account that signed out", async () => {
    const result = deferred<boolean>();
    const local = createInitialState(NOW);
    const pending = { state: local, claimToken: "a".repeat(32) };
    harness.load.mockResolvedValue(local);
    harness.readAdoption.mockResolvedValue(pending);
    harness.loadCloud.mockResolvedValue(undefined);
    harness.createCloud.mockReturnValue(result.promise);

    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(harness.createCloud).toHaveBeenCalledTimes(1));
    changeAccount(null);
    await vi.waitFor(() => expect(harness.load).toHaveBeenCalledWith("guest"));
    result.resolve(false);
    await vi.advanceTimersByTimeAsync(0);

    expect(harness.loadCloud).toHaveBeenCalledTimes(1);
    expect(harness.clearAdoption).not.toHaveBeenCalled();
    expect(harness.saveCloud).not.toHaveBeenCalled();
  });
});

describe("returning to the reader", () => {
  it("checks the account on each visible return, even on the same day", async () => {
    const saved = createInitialState(NOW);
    harness.load.mockResolvedValue(saved);
    harness.loadCloud.mockResolvedValue({ state: saved, needsMigration: false });
    const change = await mountApp();
    change(USER_A);
    await vi.waitFor(() => expect(harness.loadCloud).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(0);
    Object.assign(document, { hidden: true });
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.loadCloud).toHaveBeenCalledOnce();

    Object.assign(document, { hidden: false });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.loadCloud).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(harness.loadCloud).toHaveBeenCalledTimes(3);
    unmountApp();
    expect(getEventListeners(window, "focus")).toHaveLength(0);
    expect(getEventListeners(document, "visibilitychange")).toHaveLength(0);
  });

  it.each([null, USER_A])("advances offline Today and persists only guest rollover for %j", async (user) => {
    const saved = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    harness.load.mockResolvedValue(saved);
    harness.loadCloud.mockResolvedValue({ state: saved, needsMigration: false });
    const change = await mountApp();
    change(user);
    await vi.waitFor(() => expect(harness.stateUpdates).toContainEqual({ initial: undefined, value: saved }));
    await vi.advanceTimersByTimeAsync(0);
    harness.loadCloud.mockClear();
    Object.assign(navigator, { onLine: false });
    vi.setSystemTime(new Date("2026-10-03T12:00:00"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);

    const next = expect.objectContaining({
      activeSession: expect.objectContaining({ readingDate: "2026-10-03" }),
    });
    expect(harness.stateUpdates).toContainEqual({ initial: undefined, value: next });
    if (user) expect(harness.saveLocal).not.toHaveBeenCalled();
    else {
      expect(harness.saveLocal).toHaveBeenCalledExactlyOnceWith("guest", next, saved);
      expect(harness.saveLocal.mock.calls[0]?.[2]).toBe(saved);
    }
    expect(harness.loadCloud).not.toHaveBeenCalled();
    expect(harness.saveCloud).not.toHaveBeenCalled();
  });
});
