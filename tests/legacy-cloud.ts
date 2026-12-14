import { createInitialState, rolloverIfNeeded, setPlannedCompletion } from "../src/domain/state.js";

// Fixed schema 1 examples keep recovery independent of today's writer.
export const legacyCurrent = {
  schemaVersion: 1,
  cursorIndexes: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  activeReadingDate: "2026-08-04",
  activeCompletedMask: 512,
  rolloverHour: 4,
  preferredBibleUrl: null,
};

export const legacySession = {
  schemaVersion: 1,
  readingDate: "2026-08-03",
  cursorIndexes: Array(10).fill(0),
  completedMask: 1,
};

export function expectedLegacyState() {
  let state = createInitialState(new Date("2026-08-03T12:00:00"));
  state = setPlannedCompletion(state, "gospels", 0, true);
  state = rolloverIfNeeded(state, new Date("2026-08-04T12:00:00"));
  return setPlannedCompletion(state, "acts", 0, true);
}
