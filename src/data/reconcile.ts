import { cursorForChapter, LIST_IDS } from "../domain/lists.js";
import {
  DAY_ONE_STARTING_CHAPTERS,
  DEFAULT_ROLLOVER_HOUR,
  DEFAULT_DAILY_GOAL,
  dailyGoal,
  rebaseReadingState,
  rolloverIfNeeded,
  type ReadingState,
} from "../domain/state.js";

export type ReconciliationDecision = "local" | "remote" | "same" | "conflict";
export type ReconciliationConflictChoice = "local" | "remote";

export interface LoadedCloudState {
  readonly state: ReadingState;
  readonly needsMigration: boolean;
}

export interface ResolvedCloudState {
  readonly state: ReadingState;
  readonly decision: ReconciliationDecision;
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
  readonly chooseConflict: () => ReconciliationConflictChoice;
  /** Read the clock after a possibly long user decision. */
  readonly now: () => Date;
}

export function resolveLoadedCloudState(
  local: ReadingState,
  loaded: LoadedCloudState | undefined,
  policy: ReconciliationPolicy,
): ResolvedCloudState {
  if (!loaded) {
    return {
      state: rolloverIfNeeded(local, policy.now()),
      decision: "local",
      upload: true,
    };
  }

  // Compare the stored copies before applying today's rollover. Otherwise an
  // older copy can appear newer solely because it was rolled over first.
  const decision = policy.preferExistingRemote
    ? "remote"
    : decideReconciliation(local, loaded.state);
  let selected: ReadingState;
  let upload = loaded.needsMigration;

  if (decision === "local") {
    selected = local;
    upload = true;
  } else if (decision === "same") {
    // Preserve the local snapshot so a refresh need not invalidate other tabs.
    selected = local;
  } else if (decision === "remote") {
    selected = loaded.state;
  } else if (policy.chooseConflict() === "local") {
    selected = rebaseReadingState(local, loaded.state.revision);
    upload = true;
  } else {
    selected = loaded.state;
  }

  const rolled = rolloverIfNeeded(selected, policy.now());
  return {
    state: rolled,
    decision,
    upload: upload || rolled !== selected,
  };
}
