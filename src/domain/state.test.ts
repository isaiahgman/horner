import { describe, expect, it } from "vitest";

import {
  chapterAt,
  cursorForChapter,
  LIST_IDS,
  READING_LIST_BY_ID,
  type ChapterId,
  type ListId,
} from "./lists.js";
import {
  chapterAtOffset,
  completeNextAdditionalChapter,
  coreCompleted,
  createInitialState,
  createSession,
  dailyGoal,
  extraCount,
  LEGACY_MAX_DAILY_GOAL,
  MAX_DAILY_GOAL,
  MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION,
  MAX_READING_HISTORY_SESSIONS,
  plannedCompletedCount,
  plannedCount,
  plannedLists,
  readingDateFor,
  rebaseReadingState,
  resetReadingState,
  rolloverIfNeeded,
  setCompletion,
  setDailyGoal,
  setPlannedCompletion,
  setPreviousSessionCompletedCount,
  setPreviousSessionCompletion,
  setReadingSettings,
  totalCompletedCount,
  toggleCompletion,
  undoLastAdditionalChapter,
  undoLastRollover,
  type ListRecord,
  type ReadingState,
} from "./state.js";

const localDate = (value: string): Date => new Date(value);

function stateAt(
  now: Date,
  chapterIds: Partial<Record<ListId, ChapterId>>,
): ReadingState {
  const initial = createInitialState(now);
  const cursors = Object.fromEntries(
    LIST_IDS.map((listId) => {
      const chapterId = chapterIds[listId];
      return [
        listId,
        chapterId === undefined
          ? initial.cursors[listId]
          : cursorForChapter(listId, chapterId),
      ];
    }),
  ) as ListRecord<number>;
  return { ...initial, cursors, activeSession: createSession(initial.activeSession.readingDate, cursors) };
}

describe("reading-day calculation", () => {
  it("uses a 4 a.m. local boundary by default", () => {
    expect(readingDateFor(localDate("2026-08-03T03:59:59"), 4)).toBe("2026-08-02");
    expect(readingDateFor(localDate("2026-08-03T04:00:00"), 4)).toBe("2026-08-03");
  });

  it("supports midnight and rejects invalid boundary hours", () => {
    expect(readingDateFor(localDate("2026-08-03T00:00:00"), 0)).toBe("2026-08-03");
    expect(() => readingDateFor(new Date(), 24)).toThrow(RangeError);
    expect(() => readingDateFor(new Date("invalid"), 4)).toThrow(RangeError);
  });
});

describe("daily chapter plans", () => {
  const day = (date: number) => new Date(2026, 7, date, 12);
  const start = (goal: number) => createInitialState(day(1), { rolloverHour: 4, dailyGoal: goal });

  it("keeps the default ten implicit and rejects invalid goals or rotations", () => {
    const state = start(10);
    expect(state).toEqual(createInitialState(day(1)));
    expect(state.settings).toEqual({ rolloverHour: 4 });
    expect(state.activeSession).not.toHaveProperty("goal");
    expect(state.activeSession).not.toHaveProperty("startList");
    expect(dailyGoal(state.activeSession)).toBe(10);
    expect(setDailyGoal(state, 10)).toBe(state);
    expect(MAX_DAILY_GOAL).toBe(30);
    expect(LEGACY_MAX_DAILY_GOAL).toBe(100);
    for (const bad of [-1, 0, 0.5, 31, 100, 101, NaN, Infinity]) {
      expect(() => start(bad)).toThrow(RangeError);
      expect(() => setDailyGoal(state, bad)).toThrow(RangeError);
      expect(() => createSession("2026-08-01", state.cursors, bad)).toThrow(RangeError);
    }
    for (const bad of [-1, 0.5, 10]) {
      expect(() => createSession("2026-08-01", state.cursors, 2, bad)).toThrow(RangeError);
    }
  });

  it.each([1, 2, 3])("cycles a goal of %i through all lists in order, including wraparound", (goal) => {
    let state = start(goal);
    const sequence: ListId[] = [];
    for (let d = 1; d <= 10; d++) {
      const planned = plannedLists(state.activeSession);
      expect(planned).toHaveLength(goal);
      for (const id of planned) state = setCompletion(state, id, true);
      sequence.push(...planned);
      expect(plannedCompletedCount(state.activeSession)).toBe(goal);
      state = rolloverIfNeeded(state, day(d + 1));
    }
    expect(sequence).toEqual(Array(goal).fill(LIST_IDS).flat());
    expect(state.activeSession.startList).toBeUndefined();
    expect(Object.values(state.cursors)).toEqual(Array(10).fill(goal));
  });

  it("rotates once on a partial day, leaves unread cursors alone and holds the plan on empty days", () => {
    const initial = start(3);
    expect(() => setCompletion(initial, "acts", true)).toThrow(/outside/);
    const partial = completeNextAdditionalChapter(setCompletion(initial, "pentateuch", true), "pentateuch", 1);
    expect(plannedCompletedCount(partial.activeSession)).toBe(1);
    const next = rolloverIfNeeded(partial, day(8));
    expect(next.history).toEqual([partial.activeSession]);
    expect(next.cursors).toEqual({ ...initial.cursors, pentateuch: 2 });
    expect(plannedLists(next.activeSession)).toEqual(LIST_IDS.slice(3, 6));
    expect(() => setPreviousSessionCompletion(next, "acts", true)).toThrow(/outside/);
    const skipped = rolloverIfNeeded(next, day(17));
    expect(skipped.cursors).toEqual(next.cursors);
    expect(plannedLists(skipped.activeSession)).toEqual(plannedLists(next.activeSession));
    expect(skipped.history).toHaveLength(2);
  });

  it("rotates the remainder of 15 without moving rows or counting extra reading toward other lists", () => {
    let state = start(15);
    for (const id of LIST_IDS) state = setCompletion(state, id, true);
    state = setPlannedCompletion(state, "gospels", 1, true);
    state = completeNextAdditionalChapter(state, "gospels", 2);
    expect(totalCompletedCount(state.activeSession)).toBe(12);
    expect(plannedCompletedCount(state.activeSession)).toBe(11);
    expect(extraCount(state.activeSession)).toBe(1);
    expect(extraCount(state.activeSession, "gospels")).toBe(1);
    expect(extraCount(state.activeSession, "pentateuch")).toBe(0);
    const next = rolloverIfNeeded(state, day(2));
    expect(plannedLists(next.activeSession)).toEqual(LIST_IDS);
    expect(next.activeSession.chapters.gospels).toBe("matthew:4");
    expect(LIST_IDS.map((id) => plannedCount(state.activeSession, id)))
      .toEqual([2, 2, 2, 2, 2, 1, 1, 1, 1, 1]);
    expect(LIST_IDS.map((id) => plannedCount(next.activeSession, id)))
      .toEqual([1, 1, 1, 1, 1, 2, 2, 2, 2, 2]);
  });

  it("keeps planned and additional controls on their own side of the assignment", () => {
    const initial = start(15);
    expect(setPlannedCompletion(initial, "gospels", 1, true)).toBe(initial);
    expect(() => setPlannedCompletion(initial, "gospels", -1, true)).toThrow(RangeError);
    const first = setPlannedCompletion(initial, "gospels", 0, true);
    expect(setPlannedCompletion(first, "gospels", 0, true)).toBe(first);
    expect(() => completeNextAdditionalChapter(first, "gospels", 1)).toThrow(/planned/);

    const second = setPlannedCompletion(first, "gospels", 1, true);
    expect(second.revision).toBe(initial.revision + 2);
    expect(second.activeSession.chapters).toBe(initial.activeSession.chapters);
    expect(plannedCompletedCount(second.activeSession)).toBe(2);
    expect(extraCount(second.activeSession)).toBe(0);
    expect(setPlannedCompletion(second, "gospels", 0, false)).toBe(second);
    expect(setPlannedCompletion(second, "gospels", 2, true)).toBe(second);
    expect(undoLastAdditionalChapter(second, "gospels", 2)).toBe(second);

    const extra = completeNextAdditionalChapter(second, "gospels", 2);
    expect(extraCount(extra.activeSession)).toBe(1);
    expect(() => setPlannedCompletion(extra, "gospels", 1, false)).toThrow(/Undo additional/);
    const planned = undoLastAdditionalChapter(extra, "gospels", 3);
    const undone = setPlannedCompletion(planned, "gospels", 1, false);
    expect(undone.activeSession).toEqual(first.activeSession);
    expect(setPlannedCompletion(undone, "gospels", 1, false)).toBe(undone);
    expect(setPlannedCompletion(undone, "gospels", 0, false).activeSession)
      .toEqual(initial.activeSession);
  });

  it("ignores a planned control for an unscheduled list", () => {
    const initial = start(2);
    expect(setPlannedCompletion(initial, "acts", 0, true)).toBe(initial);
  });

  it.each([10, 20, 30])("can complete a goal of %i over full rounds", (goal) => {
    let state = start(goal);
    for (const id of LIST_IDS) {
      expect(plannedCount(state.activeSession, id)).toBe(goal / 10);
      for (let offset = 0; offset < goal / 10; offset++) {
        state = setPlannedCompletion(state, id, offset, true);
      }
    }
    expect(plannedCompletedCount(state.activeSession)).toBe(goal);
    expect(rolloverIfNeeded(state, day(2)).activeSession.startList).toBeUndefined();
  });

  it.each(Array.from({ length: MAX_DAILY_GOAL }, (_, index) => index + 1))(
    "gives every list %i consecutive chapters over ten completed days",
    (goal) => {
      // Start at the last chapter of each list so every plan crosses a loop.
      const cursors = Object.fromEntries(LIST_IDS.map((id) => [
        id, READING_LIST_BY_ID[id].chapters.length - 1,
      ])) as ListRecord<number>;
      let state: ReadingState = {
        ...start(goal),
        cursors,
        activeSession: createSession("2026-08-01", cursors, goal),
      };
      const totals = { ...state.activeSession.completedCounts };
      for (let d = 1; d <= 10; d++) {
        const session = state.activeSession;
        for (const id of plannedLists(session)) {
          const chapters = READING_LIST_BY_ID[id].chapters;
          for (let offset = 0; offset < plannedCount(session, id); offset++) {
            const expected = chapters[(cursors[id] + totals[id]) % chapters.length];
            expect(chapterAtOffset(session, id, offset).id).toBe(expected?.id);
            state = setPlannedCompletion(state, id, offset, true);
            totals[id]++;
          }
        }
        expect(plannedCompletedCount(state.activeSession)).toBe(goal);
        expect(Math.max(...Object.values(totals)) - Math.min(...Object.values(totals))).toBeLessThanOrEqual(1);
        state = rolloverIfNeeded(state, day(d + 1));
      }
      expect(Object.values(totals)).toEqual(Array(LIST_IDS.length).fill(goal));
      expect(state.activeSession.startList).toBeUndefined();
      for (const id of LIST_IDS) {
        expect(state.cursors[id]).toBe((cursors[id] + goal) % READING_LIST_BY_ID[id].chapters.length);
      }
    },
  );

  it("assigns the exact requested total for every allowed goal and rotation", () => {
    const { cursors } = start(10);
    for (let goal = 1; goal <= MAX_DAILY_GOAL; goal++) {
      for (let index = 0; index < LIST_IDS.length; index++) {
        const session = createSession("2026-08-01", cursors, goal, index);
        const quotas = LIST_IDS.map((id) => plannedCount(session, id));
        expect(quotas.reduce((sum, count) => sum + count, 0)).toBe(goal);
        expect(Math.max(...quotas) - Math.min(...quotas)).toBeLessThanOrEqual(1);
        expect(plannedLists(session).every((id) => plannedCount(session, id) > 0)).toBe(true);
      }
    }
  });

  it("changes an untouched plan immediately but defers a new goal after progress", () => {
    const rotated = rolloverIfNeeded(setCompletion(start(2), "gospels", true), day(2));
    expect(setDailyGoal(rotated, 2)).toBe(rotated);
    const movedHour = setReadingSettings(rotated, { ...rotated.settings, rolloverHour: 7 });
    expect(movedHour.activeSession).toBe(rotated.activeSession);
    expect(plannedLists(movedHour.activeSession)).toEqual(LIST_IDS.slice(2, 4));
    const changed = setDailyGoal(rotated, 3);
    expect(plannedLists(changed.activeSession)).toEqual(LIST_IDS.slice(0, 3));
    expect(changed.activeSession.chapters.gospels).toBe("matthew:2");
    expect(changed.revision).toBe(rotated.revision + 1);
    const reading = setCompletion(changed, "romansToHebrews", true);
    const pending = setDailyGoal(reading, 1);
    expect(pending.activeSession).toBe(reading.activeSession);
    expect(pending.settings.dailyGoal).toBe(1);
    const next = rolloverIfNeeded(pending, day(3));
    expect(plannedLists(next.activeSession)).toEqual(["gospels"]);
    expect(next.history.at(-1)?.goal).toBe(3);
    expect(next.activeSession.chapters.romansToHebrews).toBe("romans:2");
    expect(setDailyGoal(next, 10).settings).toEqual({ rolloverHour: 4 });
    const reset = resetReadingState(pending, day(5));
    expect(reset.activeSession).toEqual(createInitialState(day(5), pending.settings).activeSession);
    expect(reset.history).toEqual([]);
  });

  it("keeps today's original plan through undo and restores the default goal on rollover", () => {
    const reading = setCompletion(start(2), "gospels", true);
    const pending = setDailyGoal(reading, 10);
    expect(pending.settings).not.toHaveProperty("dailyGoal");
    const undone = setCompletion(pending, "gospels", false);
    expect(dailyGoal(undone.activeSession)).toBe(2);
    const next = rolloverIfNeeded(undone, day(2));
    expect(dailyGoal(next.activeSession)).toBe(10);
    expect(next.cursors).toEqual(reading.cursors);
    expect(next.history[0]?.goal).toBe(2);
  });

  it("keeps the rotated list positions after undoing progress and cancelling a pending goal", () => {
    const rotated = rolloverIfNeeded(setCompletion(start(2), "gospels", true), day(2));
    const pending = setDailyGoal(setCompletion(rotated, "romansToHebrews", true), 30);
    const undone = setCompletion(pending, "romansToHebrews", false);
    const cancelled = setDailyGoal(undone, 2);
    expect(cancelled.activeSession).toEqual(rotated.activeSession);
    expect(plannedLists(cancelled.activeSession)).toEqual(LIST_IDS.slice(2, 4));
    const next = rolloverIfNeeded(cancelled, day(3));
    expect(plannedLists(next.activeSession)).toEqual(LIST_IDS.slice(2, 4));
    expect(next.cursors).toEqual(rotated.cursors);
  });

  it("preserves a legacy goal in history and caps it only on reactivation without losing progress", () => {
    let state = start(30);
    for (let offset = 0; offset < 3; offset++) state = setPlannedCompletion(state, "gospels", offset, true);
    for (let count = 4; count <= 10; count++) state = completeNextAdditionalChapter(state, "gospels", count - 1);
    const archived = { ...state.activeSession, goal: LEGACY_MAX_DAILY_GOAL };
    const rolled = { ...rolloverIfNeeded(state, day(2)), history: [archived] };
    expect(plannedCompletedCount(archived)).toBe(10);
    const reopened = undoLastRollover(rolled);
    expect(dailyGoal(archived)).toBe(100);
    expect(dailyGoal(reopened.activeSession)).toBe(30);
    expect(plannedCompletedCount(reopened.activeSession)).toBe(3);
    expect(extraCount(reopened.activeSession)).toBe(7);
    expect(rolloverIfNeeded(reopened, day(2)).cursors).toEqual(rolled.cursors);
  });
});

describe("reading state machine", () => {
  it("creates one fixed chapter from each list", () => {
    const state = createInitialState(localDate("2026-08-03T12:00:00"));
    expect(state.version).toBe(3);
    expect(state.revision).toBe(0);
    expect(Object.values(state.activeSession.chapters)).toHaveLength(10);
    expect(Object.values(state.activeSession.chapters)).toEqual([
      "matthew:1",
      "genesis:1",
      "romans:1",
      "1-thessalonians:1",
      "job:1",
      "psalm:1",
      "proverbs:1",
      "joshua:1",
      "isaiah:1",
      "acts:1",
    ]);
    expect(plannedCompletedCount(state.activeSession)).toBe(0);
  });

  it("records completion without replacing the visible chapter", () => {
    const state = createInitialState(localDate("2026-08-03T12:00:00"));
    const checked = toggleCompletion(state, "gospels");
    expect(checked.activeSession.chapters.gospels).toBe("matthew:1");
    expect(checked.activeSession.completedCounts.gospels).toBe(1);
    expect(coreCompleted(checked.activeSession, "gospels")).toBe(true);
    expect(checked.revision).toBe(1);
    expect(state.activeSession.completedCounts.gospels).toBe(0);
    expect(setCompletion(checked, "gospels", true)).toBe(checked);
  });

  it("tracks contiguous additional chapters without changing the core ten count", () => {
    let state = createInitialState(localDate("2026-08-03T12:00:00"));

    for (const listId of LIST_IDS) state = setCompletion(state, listId, true);
    for (let index = 0; index < 20; index += 1) {
      state = completeNextAdditionalChapter(state, "gospels", index + 1);
    }
    state = completeNextAdditionalChapter(state, "acts", 1);

    expect(plannedCompletedCount(state.activeSession)).toBe(10);
    expect(totalCompletedCount(state.activeSession)).toBe(31);
    expect(extraCount(state.activeSession)).toBe(21);
    expect(extraCount(state.activeSession, "gospels")).toBe(20);
    expect(state.activeSession.completedCounts.gospels).toBe(21);
    expect(state.activeSession.chapters.gospels).toBe("matthew:1");
    expect([21, 22, 23].map((offset) => chapterAtOffset(state.activeSession, "gospels", offset).label))
      .toEqual(["Matthew 22", "Matthew 23", "Matthew 24"]);
  });

  it("keeps a large safe offset exact when the starting cursor is nonzero", () => {
    const { activeSession } = stateAt(localDate("2026-08-03T12:00:00"), { acts: "acts:27" });
    const expected = Number((26n + BigInt(Number.MAX_SAFE_INTEGER)) % 28n) + 1;
    expect(chapterAtOffset(activeSession, "acts", Number.MAX_SAFE_INTEGER).label).toBe(`Acts ${expected}`);
  });

  it("derives offset chapters across book and list boundaries", () => {
    const state = createInitialState(localDate("2026-08-03T12:00:00"));
    expect(chapterAtOffset(state.activeSession, "gospels", 0).label).toBe("Matthew 1");
    expect(chapterAtOffset(state.activeSession, "gospels", 28).label).toBe("Mark 1");
    expect(chapterAtOffset(state.activeSession, "acts", 28).label).toBe("Acts 1");
    expect(() => chapterAtOffset(state.activeSession, "acts", -1)).toThrow(RangeError);
    expect(() => chapterAtOffset(state.activeSession, "acts", 1.5)).toThrow(
      RangeError,
    );
  });

  it("guards append, duplicate invocation, suffix undo, and core uncheck", () => {
    const initial = createInitialState(localDate("2026-08-03T12:00:00"));
    expect(() => completeNextAdditionalChapter(initial, "gospels", 0)).toThrow(
      /Complete the core chapter/,
    );

    const core = setCompletion(initial, "gospels", true);
    const withExtra = completeNextAdditionalChapter(core, "gospels", 1);
    expect(withExtra.activeSession.completedCounts.gospels).toBe(2);
    expect(withExtra.revision).toBe(core.revision + 1);
    expect(completeNextAdditionalChapter(withExtra, "gospels", 1)).toBe(withExtra);
    expect(undoLastAdditionalChapter(withExtra, "gospels", 1)).toBe(withExtra);
    expect(() => setCompletion(withExtra, "gospels", false)).toThrow(
      /additional chapters/,
    );

    const undone = undoLastAdditionalChapter(withExtra, "gospels", 2);
    expect(undone.activeSession.completedCounts.gospels).toBe(1);
    expect(undone.revision).toBe(withExtra.revision + 1);
    expect(undoLastAdditionalChapter(undone, "gospels", 1)).toBe(undone);
    expect(setCompletion(undone, "gospels", false).activeSession.completedCounts.gospels)
      .toBe(0);
  });

  it("replaying an undo cannot remove a second extra chapter", () => {
    const initial = createInitialState(localDate("2026-08-03T12:00:00"));
    const core = setPlannedCompletion(initial, "acts", 0, true);
    const first = completeNextAdditionalChapter(core, "acts", 1);
    const second = completeNextAdditionalChapter(first, "acts", 2);
    const undone = undoLastAdditionalChapter(second, "acts", 3);
    expect(undone.activeSession.completedCounts.acts).toBe(2);
    expect(undoLastAdditionalChapter(undone, "acts", 3)).toBe(undone);
  });

  it("enforces the defensive per-list session limit", () => {
    const initial = createInitialState(localDate("2026-08-03T12:00:00"));
    const atLimit: ReadingState = {
      ...initial,
      activeSession: {
        ...initial.activeSession,
        completedCounts: {
          ...initial.activeSession.completedCounts,
          gospels: MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION,
        },
      },
    };
    expect(() => completeNextAdditionalChapter(atLimit, "gospels", MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION)).toThrow(
      /limit has been reached/,
    );
    expect(() => completeNextAdditionalChapter(atLimit, "acts", -1)).toThrow(
      RangeError,
    );
  });

  it("advances only checked lists at the next reading day", () => {
    let state = stateAt(localDate("2026-08-03T12:00:00"), {
      gospels: "matthew:24",
      pentateuch: "genesis:24",
      romansToHebrews: "1-corinthians:8",
      thessaloniansToRevelation: "james:2",
      wisdom: "job:24",
      psalms: "psalm:24",
      proverbs: "proverbs:24",
      history: "joshua:24",
      prophets: "isaiah:24",
      acts: "acts:24",
    });
    const completed: ListId[] = [
      "gospels",
      "pentateuch",
      "thessaloniansToRevelation",
      "psalms",
      "proverbs",
      "prophets",
      "acts",
    ];
    for (const listId of completed) state = setCompletion(state, listId, true);

    const next = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));
    const labels = Object.fromEntries(
      LIST_IDS.map((listId) => [listId, chapterAt(listId, next.cursors[listId]).label]),
    );
    expect(labels).toEqual({
      gospels: "Matthew 25",
      pentateuch: "Genesis 25",
      romansToHebrews: "1 Corinthians 8",
      thessaloniansToRevelation: "James 3",
      wisdom: "Job 24",
      psalms: "Psalm 25",
      proverbs: "Proverbs 25",
      history: "Joshua 24",
      prophets: "Isaiah 25",
      acts: "Acts 25",
    });
    expect(next.history).toHaveLength(1);
    expect(plannedCompletedCount(next.activeSession)).toBe(0);
    expect(next.revision).toBe(state.revision + 1);
  });

  it("advances by the full contiguous count and archives the additional reading", () => {
    let state = stateAt(localDate("2026-08-03T12:00:00"), {
      acts: "acts:28",
    });
    state = setCompletion(state, "acts", true);
    expect([1, 2, 3].map((offset) => chapterAtOffset(state.activeSession, "acts", offset).label))
      .toEqual(["Acts 1", "Acts 2", "Acts 3"]);
    state = completeNextAdditionalChapter(state, "acts", 1);
    state = completeNextAdditionalChapter(state, "acts", 2);

    const next = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));
    expect(next.activeSession.chapters.acts).toBe("acts:3");
    expect(next.activeSession.completedCounts.acts).toBe(0);
    expect(next.history[0]?.completedCounts.acts).toBe(3);
    expect(next.history[0]?.chapters.acts).toBe("acts:28");
  });

  it("creates no phantom sessions or extra advancement after skipped days", () => {
    let friday = createInitialState(localDate("2026-07-31T12:00:00"));
    for (const listId of LIST_IDS.slice(0, 6)) {
      friday = setCompletion(friday, listId, true);
    }

    const monday = rolloverIfNeeded(friday, localDate("2026-08-03T12:00:00"));
    expect(monday.history).toHaveLength(1);
    expect(monday.history[0]?.readingDate).toBe("2026-07-31");
    expect(monday.activeSession.readingDate).toBe("2026-08-03");
    for (const [index, listId] of LIST_IDS.entries()) {
      expect(monday.cursors[listId]).toBe(
        friday.cursors[listId] + (index < 6 ? 1 : 0),
      );
    }
  });

  it("keeps a bounded rolling history without affecting current pointers", () => {
    const initial = createInitialState(localDate("2026-08-03T12:00:00"));
    const full = {
      ...initial,
      history: Array.from(
        { length: MAX_READING_HISTORY_SESSIONS },
        () => initial.activeSession,
      ),
    };
    const rolled = rolloverIfNeeded(full, localDate("2026-08-04T12:00:00"));
    expect(rolled.history).toHaveLength(MAX_READING_HISTORY_SESSIONS);
    expect(rolled.history.at(-1)).toBe(initial.activeSession);
    expect(rolled.activeSession.chapters).toEqual(initial.activeSession.chapters);
  });

  it("is idempotent within one reading day", () => {
    const state = setCompletion(
      createInitialState(localDate("2026-08-03T10:00:00")),
      "gospels",
      true,
    );
    const sameDay = rolloverIfNeeded(state, localDate("2026-08-03T23:00:00"));
    expect(sameDay).toBe(state);
  });

  it("loops every list independently", () => {
    for (const listId of LIST_IDS) {
      const list = READING_LIST_BY_ID[listId];
      const finalChapter = list.chapters.at(-1);
      const firstChapter = list.chapters[0];
      expect(finalChapter).toBeDefined();
      expect(firstChapter).toBeDefined();
      let state = stateAt(localDate("2026-08-03T12:00:00"), {
        [listId]: finalChapter!.id,
      });
      state = setCompletion(state, listId, true);
      const next = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));
      expect(next.activeSession.chapters[listId]).toBe(firstChapter!.id);
      for (const otherListId of LIST_IDS) {
        if (otherListId !== listId) {
          expect(next.activeSession.chapters[otherListId]).toBe(
            state.activeSession.chapters[otherListId],
          );
        }
      }
    }
  });

  it("supports a full same-day cycle in every list without confusing it with no progress", () => {
    for (const listId of LIST_IDS) {
      const listLength = READING_LIST_BY_ID[listId].chapters.length;
      const initial = createInitialState(localDate("2026-08-03T12:00:00"));
      const cycled: ReadingState = {
        ...initial,
        activeSession: {
          ...initial.activeSession,
          completedCounts: {
            ...initial.activeSession.completedCounts,
            [listId]: listLength,
          },
        },
      };

      const next = rolloverIfNeeded(cycled, localDate("2026-08-04T12:00:00"));
      expect(next.activeSession.chapters[listId]).toBe(
        initial.activeSession.chapters[listId],
      );
      expect(next.history[0]?.completedCounts[listId]).toBe(listLength);
      expect(totalCompletedCount(next.activeSession)).toBe(0);
    }
  });

  it("can undo a rollover before the new session has progress", () => {
    let state = createInitialState(localDate("2026-08-03T12:00:00"));
    state = setCompletion(state, "gospels", true);
    const rolled = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));
    const undone = undoLastRollover(rolled);
    expect(undone).toEqual({ ...state, revision: rolled.revision + 1 });
  });

  it("refuses to discard progress while undoing a rollover", () => {
    let state = createInitialState(localDate("2026-08-03T12:00:00"));
    state = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));
    state = setCompletion(state, "acts", true);
    expect(() => undoLastRollover(state)).toThrow(/new session has progress/);
  });

  it("repairs the latest session and recalculates the current chapter", () => {
    let state = createInitialState(localDate("2026-08-03T12:00:00"));
    state = setCompletion(state, "gospels", true);
    state = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));
    expect(state.activeSession.chapters.gospels).toBe("matthew:2");

    const repaired = setPreviousSessionCompletion(state, "gospels", false);
    expect(repaired.history[0]?.completedCounts.gospels).toBe(0);
    expect(repaired.activeSession.chapters.gospels).toBe("matthew:1");
    expect(repaired.revision).toBe(state.revision + 1);
  });

  it("can add a missed completion and advance the current chapter", () => {
    let state = createInitialState(localDate("2026-08-03T12:00:00"));
    state = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));
    expect(state.activeSession.chapters.gospels).toBe("matthew:1");

    const repaired = setPreviousSessionCompletion(state, "gospels", true);
    expect(repaired.history[0]?.completedCounts.gospels).toBe(1);
    expect(repaired.activeSession.chapters.gospels).toBe("matthew:2");
    expect(repaired.cursors.gospels).toBe(cursorForChapter("gospels", "matthew:2"));
  });

  it("corrects the latest session's full count and recalculates its successor", () => {
    let state = createInitialState(localDate("2026-08-03T12:00:00"));
    state = setCompletion(state, "gospels", true);
    state = completeNextAdditionalChapter(state, "gospels", 1);
    state = completeNextAdditionalChapter(state, "gospels", 2);
    state = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));
    expect(state.activeSession.chapters.gospels).toBe("matthew:4");

    const shortened = setPreviousSessionCompletedCount(state, "gospels", 2);
    expect(shortened.history[0]?.completedCounts.gospels).toBe(2);
    expect(shortened.activeSession.chapters.gospels).toBe("matthew:3");
    expect(shortened.cursors.gospels).toBe(
      cursorForChapter("gospels", "matthew:3"),
    );
    expect(shortened.revision).toBe(state.revision + 1);

    const fullCycle = setPreviousSessionCompletedCount(
      shortened,
      "gospels",
      READING_LIST_BY_ID.gospels.chapters.length,
    );
    expect(fullCycle.activeSession.chapters.gospels).toBe("matthew:1");
    expect(fullCycle.history[0]?.completedCounts.gospels).toBe(89);
  });

  it("guards core and count-aware previous-session corrections", () => {
    let state = createInitialState(localDate("2026-08-03T12:00:00"));
    state = setCompletion(state, "gospels", true);
    state = completeNextAdditionalChapter(state, "gospels", 1);
    state = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));

    expect(() => setPreviousSessionCompletion(state, "gospels", false)).toThrow(
      /additional chapters/,
    );
    expect(() =>
      setPreviousSessionCompletedCount(
        state,
        "gospels",
        MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION + 1,
      ),
    ).toThrow(RangeError);

    state = setCompletion(state, "gospels", true);
    expect(() => setPreviousSessionCompletedCount(state, "gospels", 3)).toThrow(
      /successor has progress/,
    );
  });

  it("refuses to change history after its current successor has progress", () => {
    let state = createInitialState(localDate("2026-08-03T12:00:00"));
    state = setCompletion(state, "gospels", true);
    state = rolloverIfNeeded(state, localDate("2026-08-04T12:00:00"));
    state = setCompletion(state, "gospels", true);
    expect(() => setPreviousSessionCompletion(state, "gospels", false)).toThrow(
      /successor has progress/,
    );
  });

  it("leaves state unchanged when there is no correction to make", () => {
    const initial = createInitialState(localDate("2026-08-03T12:00:00"));
    expect(setPreviousSessionCompletion(initial, "gospels", true)).toBe(initial);

    const rolled = rolloverIfNeeded(initial, localDate("2026-08-04T12:00:00"));
    expect(setPreviousSessionCompletion(rolled, "gospels", false)).toBe(rolled);
  });

  it("does not roll backward when the device clock moves backward", () => {
    const state = createInitialState(localDate("2026-08-03T12:00:00"));
    expect(rolloverIfNeeded(state, localDate("2026-08-02T12:00:00"))).toBe(state);
  });

  it("applies an earlier start once without rewinding when moved later again", () => {
    const now = localDate("2026-08-03T03:15:00");
    const read = completeNextAdditionalChapter(setCompletion(createInitialState(now), "gospels", true), "gospels", 1);
    const earlier = rolloverIfNeeded(setReadingSettings(read, { rolloverHour: 2 }), now);
    expect(earlier.history).toEqual([read.activeSession]);
    expect(earlier.activeSession.chapters.gospels).toBe("matthew:3");
    expect(earlier.activeSession.chapters.pentateuch).toBe("genesis:1");
    expect(rolloverIfNeeded(earlier, now)).toBe(earlier);
    const later = setReadingSettings(earlier, { rolloverHour: 6 });
    expect(rolloverIfNeeded(later, now)).toBe(later);
  });

  it("revisions settings, reset, and imported-state rebases", () => {
    const initial = createInitialState(localDate("2026-08-03T12:00:00"));
    expect(setReadingSettings(initial, initial.settings)).toBe(initial);

    const configured = setReadingSettings(initial, {
      rolloverHour: 3,
      preferredBibleUrl: "https://example.com/read",
    });
    expect(configured.revision).toBe(1);
    expect(configured.settings).toEqual({
      rolloverHour: 3,
      preferredBibleUrl: "https://example.com/read",
    });
    expect(() => setReadingSettings(configured, { rolloverHour: 24 })).toThrow(
      RangeError,
    );
    expect(() =>
      setReadingSettings(configured, {
        rolloverHour: 4,
        preferredBibleUrl: "javascript:alert(1)",
      }),
    ).toThrow(/valid HTTPS URL/);

    const reset = resetReadingState(configured, localDate("2026-08-05T12:00:00"));
    expect(reset.revision).toBe(2);
    expect(reset.activeSession.chapters).toEqual(initial.activeSession.chapters);
    expect(reset.settings).toEqual(configured.settings);

    expect(rebaseReadingState(reset, 40).revision).toBe(41);
    expect(rebaseReadingState({ ...reset, revision: 50 }, 40).revision).toBe(51);
    expect(() => rebaseReadingState(reset, -1)).toThrow(RangeError);
  });
});
