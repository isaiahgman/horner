import { describe, expect, it } from "vitest";

import { cursorForChapter, type ChapterId } from "./lists.js";
import {
  MAX_BACKUP_HISTORY_SESSIONS,
  normalizeReadingState,
  parseBackupJson,
  serializeBackup,
} from "./backup.js";
import {
  completeNextAdditionalChapter,
  createInitialState,
  createSession,
  CURRENT_SCHEMA_VERSION,
  extraCount,
  LEGACY_MAX_DAILY_GOAL,
  MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION,
  MAX_DAILY_GOAL,
  plannedCompletedCount,
  rolloverIfNeeded,
  setPlannedCompletion,
  setReadingSettings,
  type ListRecord,
  type ReadingState,
} from "./state.js";

interface MutableSession {
  readingDate: string;
  chapters: ListRecord<ChapterId>;
  completedCounts: ListRecord<number>;
  goal?: unknown;
  startList?: unknown;
}

interface LegacyMutableSession {
  readingDate: string;
  chapters: ListRecord<ChapterId>;
  completed: ListRecord<boolean>;
}

interface MutableBackup {
  version: number;
  revision?: unknown;
  cursors: ListRecord<number>;
  activeSession: MutableSession;
  history: MutableSession[];
  settings: {
    rolloverHour: unknown;
    preferredBibleUrl?: unknown;
    dailyGoal?: unknown;
  };
}

interface LegacyMutableBackup {
  version: 1;
  revision?: unknown;
  cursors: ListRecord<number>;
  activeSession: LegacyMutableSession;
  history: LegacyMutableSession[];
  settings: MutableBackup["settings"];
}

const AUGUST_3 = new Date("2026-08-03T12:00:00");
const AUGUST_4 = new Date("2026-08-04T12:00:00");
const AUGUST_5 = new Date("2026-08-05T12:00:00");
const AUGUST_6 = new Date("2026-08-06T12:00:00");

function mutableBackup(state: ReadingState): MutableBackup {
  return JSON.parse(serializeBackup(state)) as MutableBackup;
}

function parseValue(
  value: MutableBackup | LegacyMutableBackup,
  now: Date = AUGUST_6,
): ReadingState {
  return parseBackupJson(JSON.stringify(value), now);
}

function legacyBackup(state: ReadingState): LegacyMutableBackup {
  const legacySession = (session: ReadingState["activeSession"]): LegacyMutableSession => ({
    readingDate: session.readingDate,
    chapters: { ...session.chapters },
    completed: Object.fromEntries(
      Object.entries(session.completedCounts).map(([listId, count]) => [listId, count > 0]),
    ) as ListRecord<boolean>,
  });
  return {
    version: 1,
    revision: state.revision,
    cursors: { ...state.cursors },
    activeSession: legacySession(state.activeSession),
    history: state.history.map(legacySession),
    settings: { ...state.settings },
  };
}

function stateWithTwoHistorySessions(): ReadingState {
  let state = createInitialState(AUGUST_3);
  state = setPlannedCompletion(state, "gospels", 0, true);
  state = rolloverIfNeeded(state, AUGUST_4);
  state = setPlannedCompletion(state, "acts", 0, true);
  return rolloverIfNeeded(state, AUGUST_5);
}

describe("backup validation", () => {
  it.each([[28, 1], [29, 2]])("restores the next chapter after reading %i chapters in Acts", (count, next) => {
    let state = setPlannedCompletion(createInitialState(AUGUST_3), "acts", 0, true);
    for (let i = 1; i < count; i++) state = completeNextAdditionalChapter(state, "acts", i);
    const rolled = rolloverIfNeeded(state, AUGUST_4);
    expect(rolled.activeSession.chapters.acts).toBe(`acts:${next}`);
    expect(parseBackupJson(serializeBackup(rolled), AUGUST_4)).toStrictEqual(rolled);
  });

  it("round-trips a normalized state and accepts a legacy missing revision", () => {
    const state = setReadingSettings(stateWithTwoHistorySessions(), {
      rolloverHour: 4,
      preferredBibleUrl: "https://www.biblegateway.com/passage/",
    });
    expect(parseBackupJson(serializeBackup(state), AUGUST_6)).toEqual(state);

    const legacy = mutableBackup(state);
    delete legacy.revision;
    expect(parseValue(legacy).revision).toBe(0);
  });

  it("migrates schema version 1 booleans to counts without changing revision", () => {
    const state = stateWithTwoHistorySessions();
    const legacy = legacyBackup(state);

    const migrated = parseValue(legacy);
    expect(migrated).toEqual(state);
    expect(migrated.version).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.revision).toBe(state.revision);
    expect(migrated.history[0]?.completedCounts.gospels).toBe(1);
    expect(migrated.history[0]?.completedCounts.acts).toBe(0);

    delete legacy.revision;
    expect(parseValue(legacy).revision).toBe(0);
  });

  it("strictly validates legacy boolean completions while migrating", () => {
    const legacy = legacyBackup(createInitialState(AUGUST_3));
    (legacy.activeSession.completed as unknown as Record<string, unknown>).gospels = 1;
    expect(() => parseValue(legacy)).toThrow(/invalid data for gospels/);

    const unsupported = mutableBackup(createInitialState(AUGUST_3));
    unsupported.version = CURRENT_SCHEMA_VERSION + 1;
    expect(() => parseValue(unsupported)).toThrow(/unsupported schema version/);
  });

  it("migrates version 2 counts and cursors with no change to progress or revision", () => {
    const read = setPlannedCompletion(createInitialState(AUGUST_3), "gospels", 0, true);
    const state = rolloverIfNeeded(completeNextAdditionalChapter(read, "gospels", 1), AUGUST_4);
    const backup = mutableBackup(state);
    backup.version = 2;
    expect(parseValue(backup)).toStrictEqual(state);
    backup.activeSession.completedCounts.gospels = -1;
    expect(() => parseValue(backup)).toThrow(/invalid completed count/);
  });

  it("rejects custom plans mislabeled as a legacy format", () => {
    const v1 = legacyBackup(createInitialState(AUGUST_3));
    v1.settings.dailyGoal = 4;
    expect(() => parseValue(v1)).toThrow(/unsupported by its schema/);
    const v2 = mutableBackup(stateWithTwoHistorySessions());
    v2.version = 2;
    v2.history[0]!.goal = 4;
    expect(() => parseValue(v2)).toThrow(/unsupported by its schema/);
  });

  it("omits explicit defaults from sessions and settings on normalization", () => {
    const state = stateWithTwoHistorySessions();
    const backup = mutableBackup(state);
    backup.settings.dailyGoal = 10;
    for (const session of [...backup.history, backup.activeSession]) {
      session.goal = 10;
      session.startList = 0;
    }
    expect(parseValue(backup)).toStrictEqual(state);
  });

  it("keeps a rotated plan and a pending goal distinct through restore and rollover", () => {
    const initial = createInitialState(AUGUST_3, {
      rolloverHour: 4, dailyGoal: 9, preferredBibleUrl: "https://example.com/read",
    });
    const rotated = rolloverIfNeeded(setPlannedCompletion(initial, "gospels", 0, true), AUGUST_4);
    const read = setPlannedCompletion(rotated, "acts", 0, true);
    const pending = setReadingSettings(read, { ...read.settings, dailyGoal: MAX_DAILY_GOAL });
    const restored = parseBackupJson(serializeBackup(pending), AUGUST_4);
    expect(serializeBackup(restored)).toBe(serializeBackup(pending));
    expect(restored.activeSession).toMatchObject({ goal: 9, startList: 9 });
    // Undoing today's only check doesn't cancel the already scheduled change.
    const undone = setPlannedCompletion(restored, "acts", 0, false);
    expect(parseBackupJson(serializeBackup(undone), AUGUST_4)).toStrictEqual(undone);
    const next = rolloverIfNeeded(restored, AUGUST_5);
    expect(next.activeSession.goal).toBe(MAX_DAILY_GOAL);
    expect(next.history.at(-1)).toEqual(restored.activeSession);
    expect(parseBackupJson(serializeBackup(next), AUGUST_5)).toStrictEqual(next);
  });

  it("caps older schema 3 plans without losing reads, previous goals, or revision", () => {
    let read = setPlannedCompletion(createInitialState(AUGUST_3), "gospels", 0, true);
    for (let i = 1; i < 12; i++) read = completeNextAdditionalChapter(read, "gospels", i);
    const backup = mutableBackup(rolloverIfNeeded(read, AUGUST_4));
    backup.history[0]!.goal = 100;
    backup.activeSession.goal = 31;
    backup.activeSession.startList = 9;
    backup.activeSession.completedCounts.acts = 5;
    backup.settings.dailyGoal = 100;
    const expected = {
      ...backup,
      activeSession: { ...backup.activeSession, goal: 30 },
      settings: { ...backup.settings, dailyGoal: 30 },
    };
    for (const restored of [normalizeReadingState(backup), parseValue(backup)]) {
      expect(restored).toStrictEqual(expected);
      expect(plannedCompletedCount(restored.history[0]!)).toBe(10);
      expect(extraCount(restored.history[0]!)).toBe(2);
      expect(plannedCompletedCount(restored.activeSession)).toBe(3);
      expect(extraCount(restored.activeSession)).toBe(2);
      expect(rolloverIfNeeded(restored, AUGUST_5).activeSession.chapters.acts).toBe("acts:6");
      expect(parseBackupJson(serializeBackup(restored), AUGUST_5)).toStrictEqual(restored);
    }
  });

  it.each([[100, 4, 30, 4], [4, 31, 4, 30]])(
    "caps an active goal of %i independently of a pending goal of %i",
    (active, pending, expectedActive, expectedPending) => {
      const backup = mutableBackup(setPlannedCompletion(createInitialState(AUGUST_3), "gospels", 0, true));
      backup.activeSession.goal = active;
      backup.settings.dailyGoal = pending;
      const restored = parseValue(backup);
      expect(restored.activeSession.goal).toBe(expectedActive);
      expect(restored.settings.dailyGoal).toBe(expectedPending);
    },
  );

  it.each([0, -1, 1.5, 30.5, LEGACY_MAX_DAILY_GOAL + 1, "3", null])("rejects invalid goal %j", (goal) => {
    const backup = mutableBackup(stateWithTwoHistorySessions());
    backup.settings.dailyGoal = goal;
    expect(() => parseValue(backup)).toThrow(/invalid daily goal/);
    delete backup.settings.dailyGoal;
    backup.activeSession.goal = goal;
    expect(() => parseValue(backup)).toThrow(/active session has an invalid daily goal/);
    delete backup.activeSession.goal;
    backup.history[0]!.goal = goal;
    expect(() => parseValue(backup)).toThrow(/History session 1 has an invalid daily goal/);
  });

  it.each([-1, 1.5, 10, "0", null])("rejects invalid starting list %j", (startList) => {
    const backup = mutableBackup(createInitialState(AUGUST_3));
    backup.activeSession.startList = startList;
    expect(() => parseValue(backup)).toThrow(/invalid starting list/);
  });

  it("rejects hidden completions outside the active or historical plan", () => {
    const active = mutableBackup(createInitialState(AUGUST_3, { rolloverHour: 4, dailyGoal: 1 }));
    active.activeSession.startList = 9;
    active.activeSession.completedCounts.gospels = 1;
    expect(() => parseValue(active)).toThrow(/unscheduled list gospels/);
    const archived = mutableBackup(stateWithTwoHistorySessions());
    archived.history[1]!.goal = 1;
    expect(() => parseValue(archived)).toThrow(/unscheduled list acts/);
  });

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1, "4", null])(
    "rejects invalid revision %j",
    (revision) => {
      const backup = mutableBackup(createInitialState(AUGUST_3));
      backup.revision = revision;
      expect(() => parseValue(backup)).toThrow(/invalid revision/);
    },
  );

  it.each([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER - 2])(
    "blocks a file revision of %i that could leave the restored profile unable to advance",
    (revision) => {
      const backup = mutableBackup(createInitialState(AUGUST_3));
      backup.revision = revision;
      expect(() => parseValue(backup, AUGUST_3)).toThrow(/revision is too high/);
      expect(() => parseValue(backup, AUGUST_4)).toThrow(/revision is too high/);
      // Existing local and cloud copies must remain readable.
      expect(normalizeReadingState(backup).revision).toBe(revision);
    },
  );

  it.each([
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "2026-00-10",
    "0000-01-01",
    "2026-8-03",
  ])("rejects impossible or malformed date %s", (readingDate) => {
    const backup = mutableBackup(createInitialState(AUGUST_3));
    backup.activeSession.readingDate = readingDate;
    expect(() => parseValue(backup)).toThrow(/invalid reading date/);
  });

  it("accepts a real leap day", () => {
    const backup = mutableBackup(createInitialState(AUGUST_3));
    backup.activeSession.readingDate = "2028-02-29";
    expect(parseValue(backup, new Date("2028-03-01T12:00:00")).activeSession.readingDate)
      .toBe("2028-02-29");
  });

  it("can restore today's progress immediately after moving the boundary later", () => {
    const morning = new Date("2026-08-03T06:30:00");
    const read = setPlannedCompletion(createInitialState(morning), "gospels", 0, true);
    const changed = setReadingSettings(read, { rolloverHour: 9 });
    const restored = parseBackupJson(serializeBackup(changed), morning);
    expect(restored).toEqual(changed);
    expect(rolloverIfNeeded(restored, new Date("2026-08-03T09:00:00"))).toBe(restored);
    expect(rolloverIfNeeded(restored, new Date("2026-08-04T09:00:00"))
      .activeSession.chapters.gospels).toBe("matthew:2");
  });

  it("rejects an active reading date in the future", () => {
    const future = createInitialState(AUGUST_4);
    expect(() => parseBackupJson(serializeBackup(future), AUGUST_3)).toThrow(
      /in the future/,
    );
  });

  it("requires exact cursor, chapter, and completion records", () => {
    const missingCursor = mutableBackup(createInitialState(AUGUST_3));
    delete (missingCursor.cursors as Partial<ListRecord<number>>).acts;
    expect(() => parseValue(missingCursor)).toThrow(/exactly the ten/);

    const extraCompletion = mutableBackup(createInitialState(AUGUST_3));
    (extraCompletion.activeSession.completedCounts as unknown as Record<string, unknown>).extra = 0;
    expect(() => parseValue(extraCompletion)).toThrow(/exact chapter or completion/);

    const invalidCursor = mutableBackup(createInitialState(AUGUST_3));
    invalidCursor.cursors.acts = 28;
    expect(() => parseValue(invalidCursor)).toThrow(/invalid cursor for acts/);

    const wrongListChapter = mutableBackup(createInitialState(AUGUST_3));
    wrongListChapter.activeSession.chapters.gospels = "genesis:24";
    expect(() => parseValue(wrongListChapter)).toThrow(/not part of list gospels/);

    const cursorMismatch = mutableBackup(createInitialState(AUGUST_3));
    cursorMismatch.activeSession.chapters.gospels = "matthew:25";
    expect(() => parseValue(cursorMismatch)).toThrow(/does not match the gospels cursor/);

    const invalidCompletion = mutableBackup(createInitialState(AUGUST_3));
    (invalidCompletion.activeSession.completedCounts as unknown as Record<string, unknown>)
      .gospels = 1.5;
    expect(() => parseValue(invalidCompletion)).toThrow(/invalid completed count for gospels/);
  });

  it.each([-1, 1.5, MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION + 1])(
    "rejects invalid completed count %j",
    (completedCount) => {
      const backup = mutableBackup(createInitialState(AUGUST_3));
      backup.activeSession.completedCounts.gospels = completedCount;
      expect(() => parseValue(backup)).toThrow(/invalid completed count for gospels/);
    },
  );

  it("requires unique, strictly increasing history before the active session", () => {
    const duplicate = mutableBackup(stateWithTwoHistorySessions());
    duplicate.history[1]!.readingDate = duplicate.history[0]!.readingDate;
    expect(() => parseValue(duplicate)).toThrow(/unique, strictly increasing/);

    const descending = mutableBackup(stateWithTwoHistorySessions());
    descending.history.reverse();
    expect(() => parseValue(descending)).toThrow(/unique, strictly increasing/);

    const equalToActive = mutableBackup(stateWithTwoHistorySessions());
    equalToActive.history.at(-1)!.readingDate = equalToActive.activeSession.readingDate;
    expect(() => parseValue(equalToActive)).toThrow(/unique, strictly increasing/);
  });

  it("rejects a missing session in a sparse history read from local storage", () => {
    const backup = mutableBackup(stateWithTwoHistorySessions());
    delete backup.history[1];
    expect(() => normalizeReadingState(backup)).toThrow(/History session 2/);
  });

  it("rejects a history completion that cannot lead to the next session", () => {
    const backup = mutableBackup(stateWithTwoHistorySessions());
    backup.history[0]!.completedCounts.gospels = 0;
    expect(() => parseValue(backup)).toThrow(/invalid gospels transition/);
  });

  it("round-trips additional reading and validates its full transition count", () => {
    let state = createInitialState(AUGUST_3);
    state = setPlannedCompletion(state, "gospels", 0, true);
    state = completeNextAdditionalChapter(state, "gospels", 1);
    state = completeNextAdditionalChapter(state, "gospels", 2);
    state = rolloverIfNeeded(state, AUGUST_4);
    expect(parseBackupJson(serializeBackup(state), AUGUST_5)).toEqual(state);

    const invalid = mutableBackup(state);
    invalid.history[0]!.completedCounts.gospels = 2;
    expect(() => parseValue(invalid)).toThrow(/invalid gospels transition/);
  });

  it("accepts a full-list same-day cycle whose next chapter is unchanged", () => {
    const initial = createInitialState(AUGUST_3);
    let state: ReadingState = {
      ...initial,
      activeSession: {
        ...initial.activeSession,
        completedCounts: {
          ...initial.activeSession.completedCounts,
          acts: 28,
        },
      },
    };
    state = rolloverIfNeeded(state, AUGUST_4);
    expect(state.activeSession.chapters.acts).toBe("acts:1");
    expect(state.history[0]?.completedCounts.acts).toBe(28);
    expect(parseBackupJson(serializeBackup(state), AUGUST_5)).toEqual(state);
  });

  it("accepts a looping history transition", () => {
    const initial = createInitialState(AUGUST_3);
    const cursors = {
      ...initial.cursors,
      acts: cursorForChapter("acts", "acts:28"),
    } as ListRecord<number>;
    let state: ReadingState = {
      ...initial,
      cursors,
      activeSession: createSession(initial.activeSession.readingDate, cursors),
    };
    state = setPlannedCompletion(state, "acts", 0, true);
    state = rolloverIfNeeded(state, AUGUST_4);
    expect(parseBackupJson(serializeBackup(state), AUGUST_5)).toEqual(state);
  });

  it.each([
    "https:example.com/read",
    "https:///example.com/read",
    "  https://example.com/read  ",
    "https://example.com/re\nad",
  ])("repairs a browser-accepted URL that would block cloud saves: %j", (url) => {
    const backup = mutableBackup(createInitialState(AUGUST_3));
    backup.settings.preferredBibleUrl = url;
    expect(parseValue(backup).settings.preferredBibleUrl).toBe("https://example.com/read");
  });

  it("preserves an already supported URL exactly, including case and Unicode", () => {
    const backup = mutableBackup(createInitialState(AUGUST_3));
    const url = "HTTPS://EXAMPLE.COM/ö";
    backup.settings.preferredBibleUrl = url;
    expect(parseValue(backup).settings.preferredBibleUrl).toBe(url);
  });

  it("keeps stored progress readable when the corrected URL exceeds the import limit", () => {
    const backup = mutableBackup(createInitialState(AUGUST_3));
    const url = `https:example.com/${"a".repeat(2_030)}`;
    backup.settings.preferredBibleUrl = url;
    expect(normalizeReadingState(backup).settings.preferredBibleUrl).toBe(url);
    expect(() => parseValue(backup)).toThrow(/preferred Bible URL/);
  });

  it.each([
    "javascript:alert(1)",
    "http://example.com/read",
    "/relative/path",
    "",
  ])("rejects unsafe preferred Bible URL %j", (preferredBibleUrl) => {
    const backup = mutableBackup(createInitialState(AUGUST_3));
    backup.settings.preferredBibleUrl = preferredBibleUrl;
    expect(() => parseValue(backup)).toThrow(/HTTPS URL/);
  });

  it("rejects a non-string or oversized preferred Bible URL", () => {
    const nonString = mutableBackup(createInitialState(AUGUST_3));
    nonString.settings.preferredBibleUrl = 42;
    expect(() => parseValue(nonString)).toThrow(/invalid preferred Bible URL/);

    const oversized = mutableBackup(createInitialState(AUGUST_3));
    oversized.settings.preferredBibleUrl = `https://example.com/${"a".repeat(2_048)}`;
    expect(() => parseValue(oversized)).toThrow(/invalid preferred Bible URL/);
  });

  it("bounds imported history before normalizing its sessions", () => {
    const backup = mutableBackup(createInitialState(AUGUST_3));
    backup.history = Array.from(
      { length: MAX_BACKUP_HISTORY_SESSIONS + 1 },
      () => backup.activeSession,
    );
    expect(() => normalizeReadingState(backup)).toThrow(/history exceeds 10,000/);
  });

  it("returns fresh normalized records instead of the untrusted input objects", () => {
    const backup = mutableBackup(createInitialState(AUGUST_3));
    const normalized = normalizeReadingState(backup);
    expect(normalized).not.toBe(backup);
    expect(normalized.cursors).not.toBe(backup.cursors);
    expect(normalized.activeSession).not.toBe(backup.activeSession);
    expect(normalized.settings).not.toBe(backup.settings);
  });
});
