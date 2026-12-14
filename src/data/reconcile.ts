import { cursorForChapter, LIST_IDS } from "../domain/lists.js";
import {
  DAY_ONE_STARTING_CHAPTERS,
  DEFAULT_ROLLOVER_HOUR,
  DEFAULT_DAILY_GOAL,
  dailyGoal,
  rebaseReadingState,
  type ReadingState,
} from "../domain/state.js";

type ReconciliationChoice = "local" | "remote";
type ReconciliationDecision = ReconciliationChoice | "same" | "conflict";

export interface LoadedCloudState {
  readonly state: ReadingState;
  readonly needsMigration: boolean;
}

interface ResolvedCloudState {
  readonly state: ReadingState;
  readonly upload: boolean;
}

function equivalentState(left: ReadingState, right: ReadingState): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isFreshLocalState(state: ReadingState): boolean {
  // Legacy profiles can have revision zero and no checkmarks while still
  // carrying a reader's starting positions or settings.
  return (
    state.revision === 0 &&
    state.history.length === 0 &&
    state.settings.rolloverHour === DEFAULT_ROLLOVER_HOUR &&
    (state.settings.dailyGoal ?? DEFAULT_DAILY_GOAL) === DEFAULT_DAILY_GOAL &&
    dailyGoal(state.activeSession) === DEFAULT_DAILY_GOAL &&
    !state.activeSession.startList &&
    state.settings.preferredBibleUrl === undefined &&
    LIST_IDS.every((listId) =>
      state.activeSession.completedCounts[listId] === 0 &&
      state.cursors[listId] === cursorForChapter(listId, DAY_ONE_STARTING_CHAPTERS[listId])
    )
  );
}

export function decideReconciliation(
  local: ReadingState,
  remote: ReadingState,
): ReconciliationDecision {
  if (local.revision > remote.revision) return "local";
  if (remote.revision > local.revision) return "remote";
  if (equivalentState(local, remote)) return "same";
  if (isFreshLocalState(local)) return "remote";
  return "conflict";
}

export interface ReconciliationPolicy {
  /** Guest-derived revisions cannot outrank an existing account document. */
  readonly preferExistingRemote: boolean;
  readonly chooseConflict: () => ReconciliationChoice;
}

export function resolveLoadedCloudState(
  local: ReadingState,
  loaded: LoadedCloudState | undefined,
  policy: ReconciliationPolicy,
): ResolvedCloudState {
  if (!loaded) return { state: local, upload: true };

  // Only stored snapshots participate. A displayed date cannot win a conflict.
  const decision = policy.preferExistingRemote
    ? "remote"
    : decideReconciliation(local, loaded.state);
  if (decision === "local") return { state: local, upload: true };
  if (decision === "conflict" && policy.chooseConflict() === "local") {
    return { state: rebaseReadingState(local, loaded.state.revision), upload: true };
  }

  // Keep the original device token on a no-op refresh so other tabs stay valid.
  return { state: decision === "same" ? local : loaded.state, upload: loaded.needsMigration };
}
