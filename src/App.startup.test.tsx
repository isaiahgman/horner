import { beforeEach, describe, expect, it, vi } from "vitest";

import { createInitialState, setPlannedCompletion, type ReadingState } from "./domain/state.js";
import {
  deferred, harness, mountApp, NOW, SCOPE_A, SCOPE_B, USER_A, USER_B,
} from "../tests/app-harness.js";

const records = new Map<string, ReadingState>();

beforeEach(() => {
  records.clear();
  harness.load.mockImplementation(async (scope: string) => records.get(scope));
  harness.replace.mockImplementation(async (scope: string, state: ReadingState) => {
    records.set(scope, structuredClone(state));
  });
  const staged = new Map<string, { state: ReadingState; claimToken: string }>();
  harness.stageAdoption.mockImplementation(async (scope: string, state: ReadingState) => {
    const candidate = { state, claimToken: "a".repeat(32) };
    staged.set(scope, candidate);
    return candidate;
  });
  harness.readAdoption.mockImplementation(async (scope: string) => staged.get(scope));
  harness.createCloud.mockResolvedValue(true);
  harness.loadCloud.mockResolvedValue(undefined);
  harness.clearAdoption.mockImplementation(async (scope: string) => staged.delete(scope));
});

function publishedReadingStates(): ReadingState[] {
  return harness.stateUpdates.map(({ value }) => value).filter((value): value is ReadingState =>
    typeof value === "object" && value !== null && "activeSession" in value,
  );
}

function hasOpenError(): boolean {
  return harness.stateUpdates.some(({ value }) =>
    typeof value === "string" && value.includes("could not be opened"),
  );
}

describe("failed profile reads", () => {
  it.each([null, USER_A])("preserves durable progress and blocks refresh writes for %j", async (user) => {
    const scope = user ? SCOPE_A : "guest";
    const saved = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    records.set(scope, saved);
    harness.load.mockRejectedValue(new Error("synthetic local read failure"));
    // Even an available older cloud copy must not replace unreadable local data.
    harness.loadCloud.mockResolvedValue({ state: createInitialState(NOW), needsMigration: false });
    const changeAccount = await mountApp();
    changeAccount(user);
    await vi.waitFor(() => expect(hasOpenError()).toBe(true));

    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(records.get(scope)).toEqual(saved);
    expect(publishedReadingStates()).toEqual([]);
    expect(harness.replace).not.toHaveBeenCalled();
    expect(harness.saveCloud).not.toHaveBeenCalled();
    expect(harness.loadCloud).not.toHaveBeenCalled();
  });

  it.each([null, USER_A])("recovers unchanged saved progress after a successful retry for %j", async (user) => {
    const scope = user ? SCOPE_A : "guest";
    const saved = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    records.set(scope, saved);
    harness.load.mockRejectedValueOnce(new Error("synthetic transient read failure"));
    harness.loadCloud.mockResolvedValue({ state: saved, needsMigration: false });
    const changeAccount = await mountApp();
    changeAccount(user);
    await vi.waitFor(() => expect(hasOpenError()).toBe(true));
    expect(harness.replace).not.toHaveBeenCalled();

    // A fresh profile activation retries loading. The browser test covers the
    // actual Retry button's full reload against a real IndexedDB record.
    changeAccount(user);
    await vi.waitFor(() => expect(publishedReadingStates()).toContainEqual(saved));
    await vi.advanceTimersByTimeAsync(0);
    expect(records.get(scope)).toEqual(saved);
    expect(harness.saveCloud).not.toHaveBeenCalled();
  });

  it.each([null, USER_A])("still initializes genuinely absent progress for %j", async (user) => {
    const scope = user ? SCOPE_A : "guest";
    const changeAccount = await mountApp();
    changeAccount(user);
    await vi.waitFor(() => expect(publishedReadingStates()).toContainEqual(createInitialState(NOW)));
    await vi.advanceTimersByTimeAsync(0);
    if (user) expect(records.get(scope)).toEqual(createInitialState(NOW));
    else expect(records.has(scope)).toBe(false);
    expect(hasOpenError()).toBe(false);
    if (user) expect(harness.createCloud).toHaveBeenCalledWith(user.uid, createInitialState(NOW));
    else expect(harness.createCloud).not.toHaveBeenCalled();
    expect(harness.saveCloud).not.toHaveBeenCalled();
  });

  it("keeps a restored login provisional when the local profile is missing and the first read fails", async () => {
    harness.loadCloud.mockRejectedValueOnce(new Error("synthetic outage"));
    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(harness.loadCloud).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(0);
    expect(records.has(SCOPE_A)).toBe(false);
    expect(harness.stageAdoption).toHaveBeenCalledTimes(1);
    expect(harness.createCloud).not.toHaveBeenCalled();
    expect(harness.saveCloud).not.toHaveBeenCalled();

    const remote = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    harness.loadCloud.mockResolvedValue({ state: remote, needsMigration: false });
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(records.get(SCOPE_A)).toEqual(remote));
    expect(harness.clearAdoption).toHaveBeenCalledTimes(1);
    expect(harness.createCloud).not.toHaveBeenCalled();
    expect(harness.saveCloud).not.toHaveBeenCalled();
  });

  it("still restores a valid cloud copy when local progress is genuinely absent", async () => {
    const cloudState = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    harness.loadCloud.mockResolvedValue({ state: cloudState, needsMigration: false });
    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(records.get(SCOPE_A)).toEqual(cloudState));
    expect(publishedReadingStates().at(-1)).toEqual(cloudState);
    expect(hasOpenError()).toBe(false);
    expect(harness.saveCloud).not.toHaveBeenCalled();
  });

  it("keeps pending-adoption metadata failures from rewriting an account", async () => {
    const saved = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    records.set(SCOPE_A, saved);
    harness.readAdoption.mockRejectedValue(new Error("synthetic metadata read failure"));
    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(hasOpenError()).toBe(true));
    expect(records.get(SCOPE_A)).toEqual(saved);
    expect(publishedReadingStates()).toEqual([]);
    expect(harness.replace).not.toHaveBeenCalled();
    expect(harness.loadCloud).not.toHaveBeenCalled();
  });

  it("ignores an earlier account's late load after the new account fails to open", async () => {
    const oldLoad = deferred<ReadingState>();
    const oldState = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    const newState = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    records.set(SCOPE_A, oldState);
    records.set(SCOPE_B, newState);
    harness.load.mockImplementation((scope: string) => scope === SCOPE_A
      ? oldLoad.promise : Promise.reject(new Error("synthetic new-profile failure")));
    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(harness.load).toHaveBeenCalledWith(SCOPE_A));
    changeAccount(USER_B);
    await vi.waitFor(() => expect(hasOpenError()).toBe(true));
    oldLoad.resolve(oldState);
    await vi.advanceTimersByTimeAsync(0);

    expect(publishedReadingStates()).toEqual([]);
    expect(harness.replace).not.toHaveBeenCalled();
    expect(harness.saveCloud).not.toHaveBeenCalled();
    expect(records.get(SCOPE_A)).toEqual(oldState);
    expect(records.get(SCOPE_B)).toEqual(newState);
  });

  it("ignores an earlier account's late cloud response after the new account fails to open", async () => {
    const oldCloud = deferred<{ state: ReadingState; needsMigration: boolean }>();
    const oldState = createInitialState(NOW);
    const newerCloudState = setPlannedCompletion(oldState, "gospels", 0, true);
    records.set(SCOPE_A, oldState);
    harness.load.mockImplementation(async (scope: string) => {
      if (scope === SCOPE_B) throw new Error("synthetic new-profile failure");
      return records.get(scope);
    });
    harness.loadCloud.mockImplementation(() => oldCloud.promise);
    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(harness.loadCloud).toHaveBeenCalledWith(USER_A.uid));
    changeAccount(USER_B);
    await vi.waitFor(() => expect(hasOpenError()).toBe(true));
    const stateCount = publishedReadingStates().length;
    const localWrites = harness.replace.mock.calls.length;
    oldCloud.resolve({ state: newerCloudState, needsMigration: false });
    await vi.advanceTimersByTimeAsync(0);

    expect(publishedReadingStates()).toHaveLength(stateCount);
    expect(harness.replace.mock.calls).toHaveLength(localWrites);
    expect(harness.saveCloud).not.toHaveBeenCalled();
    expect(records.get(SCOPE_A)).toEqual(oldState);
  });

  it.each([null, USER_B])("can open another valid profile after the current one fails: %j", async (user) => {
    const nextScope = user ? SCOPE_B : "guest";
    const nextState = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    records.set(nextScope, nextState);
    harness.load.mockImplementation(async (scope: string) => {
      if (scope === SCOPE_A) throw new Error("synthetic account A read failure");
      return records.get(scope);
    });
    harness.loadCloud.mockResolvedValue({ state: nextState, needsMigration: false });
    const changeAccount = await mountApp();
    changeAccount(USER_A);
    await vi.waitFor(() => expect(hasOpenError()).toBe(true));
    changeAccount(user);
    await vi.waitFor(() => expect(publishedReadingStates()).toContainEqual(nextState));
    expect(harness.replace.mock.calls.every(([scope]) => scope === nextScope)).toBe(true);
    expect(harness.saveCloud).not.toHaveBeenCalled();
  });
});
