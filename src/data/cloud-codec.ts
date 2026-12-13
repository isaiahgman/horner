import {
  chapterAt,
  cursorForChapter,
  LIST_IDS,
  READING_LIST_BY_ID,
} from "../domain/lists.js";
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_DAILY_GOAL,
  LEGACY_MAX_DAILY_GOAL,
  MAX_DAILY_GOAL,
  MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION,
  MAX_READING_HISTORY_SESSIONS,
  type ListRecord,
  type ReadingSession,
  type ReadingSettings,
  type ReadingState,
} from "../domain/state.js";
import { normalizeReadingState } from "../domain/backup.js";

const LEGACY_CLOUD_SCHEMA_VERSION = 1;
const MASK_CLOUD_SCHEMA_VERSION = 2;
const COUNTS_CLOUD_SCHEMA_VERSION = 3;
export const CLOUD_SCHEMA_VERSION = 4;
export const MAX_CLOUD_HISTORY_SESSIONS = MAX_READING_HISTORY_SESSIONS;
export const MAX_ENCODED_CLOUD_BYTES = 850_000;

const COMPLETED_COUNT_RADIX = 36;
const COMPLETED_COUNT_WIDTH = 2;
const ENCODED_COMPLETED_COUNTS_LENGTH = LIST_IDS.length * COMPLETED_COUNT_WIDTH;

export interface CloudCurrentDocument {
  readonly schemaVersion: typeof CLOUD_SCHEMA_VERSION;
  readonly revision: number;
  readonly cursorIndexes: readonly number[];
  readonly activeReadingDate: string;
  readonly activeCompletedCounts: readonly number[];
  readonly activeGoal: number;
  readonly activeStartList: number;
  readonly dailyGoal: number;
  readonly rolloverHour: number;
  readonly preferredBibleUrl: string | null;
  readonly history: readonly string[];
}

export interface CloudSessionDocument {
  readonly schemaVersion: typeof LEGACY_CLOUD_SCHEMA_VERSION;
  readonly readingDate: string;
  readonly cursorIndexes: readonly number[];
  readonly completedMask: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function completedMask(session: ReadingSession): number {
  return LIST_IDS.reduce(
    (mask, listId, index) =>
      mask | (session.completedCounts[listId] > 0 ? 1 << index : 0),
    0,
  );
}

function completedCountsFromMask(mask: number): ListRecord<number> {
  return Object.fromEntries(
    LIST_IDS.map((listId, index) => [listId, mask & (1 << index) ? 1 : 0]),
  ) as ListRecord<number>;
}

function completedCountsRecord(counts: readonly number[]): ListRecord<number> {
  return Object.fromEntries(
    LIST_IDS.map((listId, index) => [listId, counts[index]!]),
  ) as ListRecord<number>;
}

function sessionCompletedCounts(session: ReadingSession): number[] {
  return LIST_IDS.map((listId) => session.completedCounts[listId]);
}

function sessionCursorIndexes(session: ReadingSession): number[] {
  return LIST_IDS.map((listId) =>
    cursorForChapter(listId, session.chapters[listId]),
  );
}

function validateCursorIndexes(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== LIST_IDS.length) {
    throw new Error("Cloud data has an invalid cursor list");
  }
  return value.map((cursor, index) => {
    const listId = LIST_IDS[index];
    if (
      listId === undefined ||
      !Number.isInteger(cursor) ||
      Number(cursor) < 0 ||
      Number(cursor) >= READING_LIST_BY_ID[listId].chapters.length
    ) {
      throw new Error(`Cloud data has an invalid cursor for list ${index + 1}`);
    }
    return Number(cursor);
  });
}

function validateGoal(value: unknown, maximum = MAX_DAILY_GOAL): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > maximum) {
    throw new Error("Cloud data has an invalid daily goal");
  }
  return value;
}

function validateStartList(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= LIST_IDS.length) {
    throw new Error("Cloud data has an invalid starting list");
  }
  return value;
}

function validateMask(value: unknown): number {
  if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > 1023) {
    throw new Error("Cloud data has an invalid completion mask");
  }
  return Number(value);
}

function validateCompletedCount(value: unknown, description: string): number {
  if (
    !Number.isSafeInteger(value) ||
    Number(value) < 0 ||
    Number(value) > MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION
  ) {
    throw new Error(`Cloud data has an invalid completed count for ${description}`);
  }
  return Number(value);
}

function validateCompletedCounts(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== LIST_IDS.length) {
    throw new Error("Cloud data has an invalid completed-count list");
  }
  return value.map((count, index) =>
    validateCompletedCount(count, `list ${index + 1}`),
  );
}

function encodeCompletedCounts(session: ReadingSession): string {
  return LIST_IDS.map((listId) => {
    const count = validateCompletedCount(
      session.completedCounts[listId],
      listId,
    );
    return count.toString(COMPLETED_COUNT_RADIX).padStart(COMPLETED_COUNT_WIDTH, "0");
  }).join("");
}

function decodeCompletedCounts(value: unknown): number[] {
  if (
    typeof value !== "string" ||
    value.length !== ENCODED_COMPLETED_COUNTS_LENGTH ||
    !/^[0-9a-z]+$/.test(value)
  ) {
    throw new Error("Cloud history contains invalid completed counts");
  }
  return Array.from({ length: LIST_IDS.length }, (_, index) => {
    const start = index * COMPLETED_COUNT_WIDTH;
    return validateCompletedCount(
      Number.parseInt(value.slice(start, start + COMPLETED_COUNT_WIDTH), COMPLETED_COUNT_RADIX),
      `list ${index + 1}`,
    );
  });
}

function validateRevision(value: unknown, legacy: boolean): number {
  if (legacy && value === undefined) return 0;
  if (!Number.isSafeInteger(value) || Number(value) < 0) {
    throw new Error("Cloud data has an invalid revision");
  }
  return Number(value);
}

function legacySessionFromParts(
  readingDate: unknown,
  cursorIndexes: unknown,
  maskValue: unknown,
): ReadingSession {
  if (!isDateKey(readingDate)) {
    throw new Error("Cloud history contains an invalid reading date");
  }
  const indexes = validateCursorIndexes(cursorIndexes);
  const mask = validateMask(maskValue);
  return {
    readingDate,
    chapters: Object.fromEntries(
      LIST_IDS.map((listId, index) => [listId, chapterAt(listId, indexes[index]!).id]),
    ) as ListRecord<ReturnType<typeof chapterAt>["id"]>,
    completedCounts: completedCountsFromMask(mask),
  };
}

function currentSessionFromParts(
  readingDate: unknown,
  cursorIndexes: unknown,
  completedCountsValue: unknown,
): ReadingSession {
  if (!isDateKey(readingDate)) {
    throw new Error("Cloud history contains an invalid reading date");
  }
  const indexes = validateCursorIndexes(cursorIndexes);
  const counts = Array.isArray(completedCountsValue)
    ? validateCompletedCounts(completedCountsValue)
    : decodeCompletedCounts(completedCountsValue);
  return {
    readingDate,
    chapters: Object.fromEntries(
      LIST_IDS.map((listId, index) => [listId, chapterAt(listId, indexes[index]!).id]),
    ) as ListRecord<ReturnType<typeof chapterAt>["id"]>,
    completedCounts: completedCountsRecord(counts),
  };
}

function legacySessionFromCloud(value: unknown): ReadingSession {
  if (
    !isRecord(value) ||
    value.schemaVersion !== LEGACY_CLOUD_SCHEMA_VERSION
  ) {
    throw new Error("Cloud history contains an unsupported session");
  }
  return legacySessionFromParts(
    value.readingDate,
    value.cursorIndexes,
    value.completedMask,
  );
}

function encodeCompactSession(session: ReadingSession): string {
  const goal = validateGoal(session.goal ?? DEFAULT_DAILY_GOAL, LEGACY_MAX_DAILY_GOAL);
  const start = validateStartList(session.startList ?? 0);
  // Preserve every v3 row verbatim when upgrading at the same revision.
  const plan = goal === DEFAULT_DAILY_GOAL && start === 0 ? "" : `|${goal},${start}`;
  return `${session.readingDate}|${sessionCursorIndexes(session).join(",")}|${encodeCompletedCounts(session)}${plan}`;
}

function decodeLegacyCompactSession(value: unknown): ReadingSession {
  if (typeof value !== "string") {
    throw new Error("Cloud history contains an invalid compact session");
  }
  const parts = value.split("|");
  if (
    parts.length !== 3 ||
    !/^\d+(,\d+){9}$/.test(parts[1] ?? "") ||
    !/^\d+$/.test(parts[2] ?? "")
  ) {
    throw new Error("Cloud history contains an invalid compact session");
  }
  return legacySessionFromParts(
    parts[0],
    parts[1]!.split(",").map(Number),
    Number(parts[2]),
  );
}

function decodeCompactSession(value: unknown, flexible: boolean): ReadingSession {
  if (typeof value !== "string") {
    throw new Error("Cloud history contains an invalid compact session");
  }
  const parts = value.split("|");
  if (
    (parts.length !== 3 && !(flexible && parts.length === 4)) ||
    !/^\d+(,\d+){9}$/.test(parts[1] ?? "")
  ) {
    throw new Error("Cloud history contains an invalid compact session");
  }
  const session = currentSessionFromParts(
    parts[0],
    parts[1]!.split(",").map(Number),
    parts[2],
  );
  if (parts.length === 3) return session;
  const plan = /^([1-9]\d{0,2}),(\d)$/.exec(parts[3]!);
  if (!plan) throw new Error("Cloud history contains an invalid reading plan");
  return {
    ...session,
    goal: validateGoal(Number(plan[1]), LEGACY_MAX_DAILY_GOAL),
    startList: validateStartList(Number(plan[2])),
  };
}

export function encodeCloudCurrent(state: ReadingState): CloudCurrentDocument {
  if (state.history.length > MAX_CLOUD_HISTORY_SESSIONS) {
    throw new Error("Reading history is too large for the cloud backup");
  }
  const document: CloudCurrentDocument = {
    schemaVersion: CLOUD_SCHEMA_VERSION,
    revision: state.revision,
    cursorIndexes: LIST_IDS.map((listId) => state.cursors[listId]),
    activeReadingDate: state.activeSession.readingDate,
    activeCompletedCounts: validateCompletedCounts(
      sessionCompletedCounts(state.activeSession),
    ),
    activeGoal: validateGoal(state.activeSession.goal ?? DEFAULT_DAILY_GOAL),
    activeStartList: validateStartList(state.activeSession.startList ?? 0),
    dailyGoal: validateGoal(state.settings.dailyGoal ?? DEFAULT_DAILY_GOAL),
    rolloverHour: state.settings.rolloverHour,
    preferredBibleUrl: state.settings.preferredBibleUrl ?? null,
    history: state.history.map(encodeCompactSession),
  };
  if (new TextEncoder().encode(JSON.stringify(document)).byteLength > MAX_ENCODED_CLOUD_BYTES) {
    throw new Error("Reading history is too large for the cloud backup");
  }
  return document;
}

export function encodeCloudSession(session: ReadingSession): CloudSessionDocument {
  return {
    schemaVersion: LEGACY_CLOUD_SCHEMA_VERSION,
    readingDate: session.readingDate,
    cursorIndexes: sessionCursorIndexes(session),
    completedMask: completedMask(session),
  };
}

export function decodeCloudState(
  currentValue: unknown,
  legacySessionValues: readonly unknown[] = [],
): ReadingState {
  if (!isRecord(currentValue)) {
    throw new Error("Cloud state uses an unsupported schema");
  }
  const legacy = currentValue.schemaVersion === LEGACY_CLOUD_SCHEMA_VERSION;
  const maskFormat = currentValue.schemaVersion === MASK_CLOUD_SCHEMA_VERSION;
  const countsFormat = currentValue.schemaVersion === COUNTS_CLOUD_SCHEMA_VERSION;
  const current = currentValue.schemaVersion === CLOUD_SCHEMA_VERSION;
  if (!legacy && !maskFormat && !countsFormat && !current) {
    throw new Error("Cloud state uses an unsupported schema");
  }
  if (!isDateKey(currentValue.activeReadingDate)) {
    throw new Error("Cloud state has an invalid active reading date");
  }
  const indexes = validateCursorIndexes(currentValue.cursorIndexes);
  const legacyCompletedCounts = current || countsFormat
    ? undefined
    : completedCountsFromMask(validateMask(currentValue.activeCompletedMask));
  const activeCompletedCounts = current || countsFormat
    ? validateCompletedCounts(currentValue.activeCompletedCounts)
    : LIST_IDS.map((listId) => legacyCompletedCounts![listId]);
  // Earlier v4 documents and recovery journals allowed larger plans. The
  // shared normalizer caps live goals while leaving archived sessions intact.
  const goal = current ? validateGoal(currentValue.activeGoal, LEGACY_MAX_DAILY_GOAL) : DEFAULT_DAILY_GOAL;
  const startList = current ? validateStartList(currentValue.activeStartList) : 0;
  const dailyGoal = current ? validateGoal(currentValue.dailyGoal, LEGACY_MAX_DAILY_GOAL) : DEFAULT_DAILY_GOAL;
  const revision = validateRevision(currentValue.revision, legacy);
  const rolloverHour = currentValue.rolloverHour;
  if (!Number.isInteger(rolloverHour) || Number(rolloverHour) < 0 || Number(rolloverHour) > 23) {
    throw new Error("Cloud state has an invalid rollover hour");
  }
  if (
    currentValue.preferredBibleUrl !== null &&
    typeof currentValue.preferredBibleUrl !== "string"
  ) {
    throw new Error("Cloud state has an invalid Bible URL");
  }

  let history: ReadingSession[];
  if (legacy) {
    if (legacySessionValues.length > MAX_CLOUD_HISTORY_SESSIONS) {
      throw new Error("Cloud history is too large");
    }
    history = legacySessionValues.map(legacySessionFromCloud);
    history.sort((a, b) => a.readingDate.localeCompare(b.readingDate));
  } else {
    if (!Array.isArray(currentValue.history)) {
      throw new Error("Cloud state has invalid history");
    }
    if (currentValue.history.length > MAX_CLOUD_HISTORY_SESSIONS) {
      throw new Error("Cloud history is too large");
    }
    history = currentValue.history.map(
      maskFormat ? decodeLegacyCompactSession : (entry) => decodeCompactSession(entry, current),
    );
  }

  const cursors = Object.fromEntries(
    LIST_IDS.map((listId, index) => [listId, indexes[index]!]),
  ) as ListRecord<number>;
  const settings: ReadingSettings =
    typeof currentValue.preferredBibleUrl === "string"
      ? { rolloverHour: Number(rolloverHour), preferredBibleUrl: currentValue.preferredBibleUrl }
      : { rolloverHour: Number(rolloverHour) };
  return normalizeReadingState({
    version: CURRENT_SCHEMA_VERSION,
    revision,
    cursors,
    activeSession: {
      readingDate: currentValue.activeReadingDate,
      chapters: Object.fromEntries(
        LIST_IDS.map((listId, index) => [listId, chapterAt(listId, indexes[index]!).id]),
      ) as ListRecord<ReturnType<typeof chapterAt>["id"]>,
      completedCounts: completedCountsRecord(activeCompletedCounts),
      goal,
      startList,
    },
    history,
    settings: { ...settings, dailyGoal },
  });
}

export function cloudStateNeedsMigration(value: unknown): boolean {
  return isRecord(value) && (
    value.schemaVersion === LEGACY_CLOUD_SCHEMA_VERSION ||
    value.schemaVersion === MASK_CLOUD_SCHEMA_VERSION ||
    value.schemaVersion === COUNTS_CLOUD_SCHEMA_VERSION
  );
}

export function cloudStateUsesLegacySessions(value: unknown): boolean {
  return isRecord(value) && value.schemaVersion === LEGACY_CLOUD_SCHEMA_VERSION;
}
