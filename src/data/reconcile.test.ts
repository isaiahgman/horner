import { describe, expect, it, vi } from "vitest";

import {
  completeNextAdditionalChapter,
  createInitialState,
  createSession,
  DEFAULT_ROLLOVER_HOUR,
  rolloverIfNeeded,
  setPlannedCompletion,
} from "../domain/state.js";
import {
  type ReconciliationPolicy,
  decideReconciliation,
  resolveLoadedCloudState,
} from "./reconcile.js";

const NOW = new Date("2026-08-03T12:00:00");

describe("cloud reconciliation", () => {
  it("asks once only for a conflict and checks the reading day after the decision", () => {
    const local = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    const remote = { state: setPlannedCompletion(createInitialState(NOW), "gospels", 0, true), needsMigration: false };
    let now = NOW;
    const chooseConflict = vi.fn(() => {
      now = new Date("2026-08-04T12:00:00");
      return "remote" as const;
    });
    const policy: ReconciliationPolicy = { now: () => now, chooseConflict, preferExistingRemote: false };
    resolveLoadedCloudState(local, undefined, policy);
    resolveLoadedCloudState(remote.state, remote, policy);
    resolveLoadedCloudState(local, remote, { ...policy, preferExistingRemote: true });
    expect(chooseConflict).not.toHaveBeenCalled();

    const result = resolveLoadedCloudState(local, remote, policy);
    expect(chooseConflict).toHaveBeenCalledTimes(1);
    expect(result.state.activeSession.readingDate).toBe("2026-08-04");
    expect(result.state.activeSession.chapters.gospels).toBe("matthew:2");
  });

  it("preserves a chosen goal even before the first checkmark", () => {
    const local = createInitialState(NOW, { rolloverHour: 4, dailyGoal: 2 });
    expect(decideReconciliation(local, createInitialState(NOW))).toBe("conflict");
  });

  it("keeps newer local progress made while signed out", () => {
    const remote = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    const local = setPlannedCompletion(remote, "acts", 0, true);
    expect(decideReconciliation(local, remote)).toBe("local");
  });

  it("restores newer cloud progress after browser storage is cleared", () => {
    const local = createInitialState(NOW);
    let remote = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    remote = setPlannedCompletion(remote, "acts", 0, true);
    expect(decideReconciliation(local, remote)).toBe("remote");
  });

  it("restores legacy cloud progress over a genuinely fresh local state", () => {
    const local = createInitialState(NOW);
    const remote = {
      ...setPlannedCompletion(createInitialState(NOW), "gospels", 0, true),
      revision: 0,
    };
    expect(decideReconciliation(local, remote)).toBe("remote");
  });

  it("preserves a choice for an unmarked legacy profile at a later chapter", () => {
    const remote = createInitialState(NOW);
    // A legacy profile without a stored revision normalizes to revision zero.
    const cursors = { ...remote.cursors, gospels: 23 };
    const local = {
      ...remote,
      cursors,
      activeSession: createSession(remote.activeSession.readingDate, cursors),
    };

    expect(decideReconciliation(local, remote)).toBe("conflict");
    const kept = resolveLoadedCloudState(
      local,
      { state: remote, needsMigration: false },
      { now: () => NOW, chooseConflict: () => "local", preferExistingRemote: false },
    );
    expect(kept.state.activeSession.chapters.gospels).toBe("matthew:24");
    expect(kept.state.revision).toBe(1);
    expect(kept.upload).toBe(true);
  });

  it.each([
    { rolloverHour: 0 },
    { rolloverHour: DEFAULT_ROLLOVER_HOUR, preferredBibleUrl: "https://example.com/" },
  ])("preserves a choice for custom settings at revision zero %#", (settings) => {
    const local = createInitialState(NOW, settings);
    const remote = createInitialState(NOW);
    expect(decideReconciliation(local, remote)).toBe("conflict");
  });

  it("requires an explicit choice for equal-revision divergent progress", () => {
    const base = createInitialState(NOW);
    const local = setPlannedCompletion(base, "gospels", 0, true);
    const remote = setPlannedCompletion(base, "acts", 0, true);
    expect(decideReconciliation(local, remote)).toBe("conflict");
  });

  it("recognizes identical copies", () => {
    const state = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    expect(decideReconciliation(state, state)).toBe("same");
  });

  it("rolls over and uploads local progress when no cloud copy exists", () => {
    const local = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    const result = resolveLoadedCloudState(
      local,
      undefined,
      { now: () => new Date("2026-08-04T12:00:00"), chooseConflict: () => "remote", preferExistingRemote: false },
    );

    expect(result.decision).toBe("local");
    expect(result.upload).toBe(true);
    expect(result.state.activeSession.readingDate).toBe("2026-08-04");
    expect(result.state.activeSession.chapters.gospels).toBe("matthew:2");
  });

  it("compares raw revisions before rolling over the selected copy", () => {
    const base = createInitialState(NOW);
    const local = rolloverIfNeeded(base, new Date("2026-08-04T12:00:00"));
    const remote = setPlannedCompletion(base, "acts", 0, true);
    const result = resolveLoadedCloudState(
      local,
      { state: remote, needsMigration: false },
      { now: () => new Date("2026-08-04T12:00:00"), chooseConflict: () => "local", preferExistingRemote: false },
    );

    expect(local.revision).toBe(remote.revision);
    expect(result.decision).toBe("conflict");
    expect(result.state.activeSession.readingDate).toBe("2026-08-04");
    expect(result.state.activeSession.completedCounts.acts).toBe(0);
    expect(result.state.revision).toBe(2);
    expect(result.upload).toBe(true);
  });

  it("restores a newer remote copy without uploading it again", () => {
    const local = createInitialState(NOW);
    const remote = setPlannedCompletion(local, "acts", 0, true);
    const result = resolveLoadedCloudState(
      local,
      { state: remote, needsMigration: false },
      { now: () => NOW, chooseConflict: () => "local", preferExistingRemote: false },
    );

    expect(result).toEqual({
      state: remote,
      decision: "remote",
      upload: false,
    });
  });

  it("uploads a restored remote copy when rollover or migration changes the cloud", () => {
    const remote = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    const nextDay = new Date("2026-08-04T12:00:00");
    const rolled = resolveLoadedCloudState(
      createInitialState(NOW),
      { state: remote, needsMigration: false },
      { now: () => nextDay, chooseConflict: () => "remote", preferExistingRemote: false },
    );
    const migrated = resolveLoadedCloudState(
      remote,
      { state: remote, needsMigration: true },
      { now: () => NOW, chooseConflict: () => "remote", preferExistingRemote: false },
    );

    expect(rolled.decision).toBe("remote");
    expect(rolled.state.activeSession.readingDate).toBe("2026-08-04");
    expect(rolled.state.activeSession.chapters.gospels).toBe("matthew:2");
    expect(rolled.upload).toBe(true);
    expect(migrated).toEqual({
      state: remote,
      decision: "same",
      upload: true,
    });
  });

  it("honors either explicit choice for divergent equal revisions", () => {
    const base = createInitialState(NOW);
    const local = setPlannedCompletion(base, "gospels", 0, true);
    const remote = setPlannedCompletion(base, "acts", 0, true);
    const keepLocal = resolveLoadedCloudState(
      local,
      { state: remote, needsMigration: false },
      { now: () => NOW, chooseConflict: () => "local", preferExistingRemote: false },
    );
    const keepRemote = resolveLoadedCloudState(
      local,
      { state: remote, needsMigration: false },
      { now: () => NOW, chooseConflict: () => "remote", preferExistingRemote: false },
    );

    expect(keepLocal.decision).toBe("conflict");
    expect(keepLocal.state.activeSession.completedCounts.gospels).toBe(1);
    expect(keepLocal.state.activeSession.completedCounts.acts).toBe(0);
    expect(keepLocal.state.revision).toBe(2);
    expect(keepLocal.upload).toBe(true);

    expect(keepRemote).toEqual({
      state: remote,
      decision: "conflict",
      upload: false,
    });
  });

  it("keeps an existing cloud profile ahead of guest-derived local progress", () => {
    const remote = setPlannedCompletion(createInitialState(NOW), "acts", 0, true);
    let guestDerived = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    guestDerived = setPlannedCompletion(guestDerived, "psalms", 0, true);

    const result = resolveLoadedCloudState(
      guestDerived,
      { state: remote, needsMigration: false },
      { now: () => NOW, chooseConflict: () => "local", preferExistingRemote: true },
    );

    expect(guestDerived.revision).toBeGreaterThan(remote.revision);
    expect(result).toEqual({
      state: remote,
      decision: "remote",
      upload: false,
    });
  });

  it("treats divergent additional progress as a conflict instead of merging counts", () => {
    const base = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    const local = completeNextAdditionalChapter(base, "gospels", 1);
    const remote = setPlannedCompletion(base, "acts", 0, true);

    expect(local.revision).toBe(remote.revision);
    expect(decideReconciliation(local, remote)).toBe("conflict");
    const resolved = resolveLoadedCloudState(
      local,
      { state: remote, needsMigration: false },
      { now: () => NOW, chooseConflict: () => "remote", preferExistingRemote: false },
    );
    expect(resolved.state.activeSession.completedCounts.gospels).toBe(1);
    expect(resolved.state.activeSession.completedCounts.acts).toBe(1);
  });
});
