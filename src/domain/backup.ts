import {
  chapterAt,
  cursorForChapter,
  LIST_IDS,
  READING_LIST_BY_ID,
  type ChapterId,
  type ListId,
} from "./lists.js";
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_DAILY_GOAL,
  LEGACY_MAX_DAILY_GOAL,
  MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION,
  MAX_DAILY_GOAL,
  MAX_READING_HISTORY_SESSIONS,
  plannedCount,
  readingDateFor,
  type ListRecord,
  type ReadingSession,
  type ReadingSettings,
  type ReadingState,
} from "./state.js";

export const MAX_BACKUP_HISTORY_SESSIONS = MAX_READING_HISTORY_SESSIONS;

const LEGACY_SCHEMA_VERSION = 1;
const COUNT_SCHEMA_VERSION = 2;
type BackupVersion = typeof LEGACY_SCHEMA_VERSION | typeof COUNT_SCHEMA_VERSION | typeof CURRENT_SCHEMA_VERSION;
// Restoring a file must leave room for rollover, rebasing and future saves.
// Reserve half the safe counter range for those mutations on the destination.
const MAX_IMPORT_REVISION = Math.floor(Number.MAX_SAFE_INTEGER / 2);
const MAX_PREFERRED_BIBLE_URL_LENGTH = 2_048;
// Match the HTTPS form accepted by validPreferredBibleUrl in firestore.rules.
const PREFERRED_BIBLE_URL_PATTERN = /^https:\/\/[^/?#]+(?:[/?#].*)?$/i;
const LIST_ID_SET = new Set<string>(LIST_IDS);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRealDateKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;

  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ][month - 1];
  return daysInMonth !== undefined && day <= daysInMonth;
}

function hasExactListKeys(value: Record<string, unknown>): boolean {
  const keys = Object.keys(value);
  return (
    keys.length === LIST_IDS.length &&
    keys.every((key) => LIST_ID_SET.has(key))
  );
}

function normalizeGoal(value: unknown, description: string, limit: number): number {
  if (value === undefined) return DEFAULT_DAILY_GOAL;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > LEGACY_MAX_DAILY_GOAL) {
    throw new Error(`${description} has an invalid daily goal`);
  }
  // Earlier schema 3 profiles could plan up to 100. Keep archived goals
  // intact, but cap today's plan and future settings without losing any reads.
  return Math.min(value, limit);
}

function normalizeSession(
  value: unknown,
  description: string,
  schemaVersion: BackupVersion,
  goalLimit: number,
): ReadingSession {
  if (!isRecord(value) || !isRealDateKey(value.readingDate)) {
    throw new Error(`${description} has an invalid reading date`);
  }
  if (schemaVersion !== CURRENT_SCHEMA_VERSION && (value.goal !== undefined || value.startList !== undefined)) {
    throw new Error(`${description} has a reading plan unsupported by its schema version`);
  }
  const goal = normalizeGoal(value.goal, description, goalLimit);
  const { startList = 0 } = value;
  if (
    typeof startList !== "number" || !Number.isSafeInteger(startList) ||
    startList < 0 || startList >= LIST_IDS.length
  ) {
    throw new Error(`${description} has an invalid starting list`);
  }
  const completionValue =
    schemaVersion === LEGACY_SCHEMA_VERSION
      ? value.completed
      : value.completedCounts;
  if (
    !isRecord(value.chapters) ||
    !isRecord(completionValue) ||
    !hasExactListKeys(value.chapters) ||
    !hasExactListKeys(completionValue)
  ) {
    throw new Error(`${description} is missing exact chapter or completion data`);
  }

  const chapters = {} as ListRecord<ChapterId>;
  const completedCounts = {} as ListRecord<number>;
  for (const listId of LIST_IDS) {
    const chapterId = value.chapters[listId];
    const completion = completionValue[listId];
    if (typeof chapterId !== "string") {
      throw new Error(`${description} has invalid data for ${listId}`);
    }
    cursorForChapter(listId, chapterId as ChapterId);
    chapters[listId] = chapterId as ChapterId;
    if (schemaVersion === LEGACY_SCHEMA_VERSION) {
      if (typeof completion !== "boolean") {
        throw new Error(`${description} has invalid data for ${listId}`);
      }
      completedCounts[listId] = completion ? 1 : 0;
    } else {
      if (
        !Number.isSafeInteger(completion) ||
        Number(completion) < 0 ||
        Number(completion) > MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION
      ) {
        throw new Error(`${description} has an invalid completed count for ${listId}`);
      }
      completedCounts[listId] = Number(completion);
    }
  }

  // An earlier day (or today's already-started plan) can differ from Settings.
  const session: ReadingSession = {
    readingDate: value.readingDate,
    chapters,
    completedCounts,
    ...(goal === DEFAULT_DAILY_GOAL ? {} : { goal }),
    ...(startList === 0 ? {} : { startList }),
  };
  for (const listId of LIST_IDS) {
    if (completedCounts[listId] > 0 && plannedCount(session, listId) === 0) {
      throw new Error(`${description} has progress on unscheduled list ${listId}`);
    }
  }
  return session;
}

function normalizeCursors(value: unknown): ListRecord<number> {
  if (!isRecord(value) || !hasExactListKeys(value)) {
    throw new Error("Backup cursors must contain exactly the ten reading lists");
  }

  const cursors = {} as ListRecord<number>;
  for (const listId of LIST_IDS) {
    const cursor = value[listId];
    if (
      !Number.isSafeInteger(cursor) ||
      Number(cursor) < 0 ||
      Number(cursor) >= READING_LIST_BY_ID[listId].chapters.length
    ) {
      throw new Error(`The backup has an invalid cursor for ${listId}`);
    }
    cursors[listId] = Number(cursor);
  }
  return cursors;
}

function normalizePreferredBibleUrl(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > MAX_PREFERRED_BIBLE_URL_LENGTH) {
    throw new Error("The backup has an invalid preferred Bible URL");
  }
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") {
      throw new Error("unsupported scheme");
    }
    // URL accepts shorthand such as "https:example.com". Only rewrite a
    // nonstandard spelling, and keep older stored values readable if the
    // expanded URL would exceed the length limit.
    if (
      !PREFERRED_BIBLE_URL_PATTERN.test(value) &&
      url.href.length <= MAX_PREFERRED_BIBLE_URL_LENGTH
    ) {
      return url.href;
    }
  } catch {
    throw new Error("The preferred Bible URL must be a valid HTTPS URL");
  }
  return value;
}

function normalizeSettings(value: unknown, schemaVersion: BackupVersion): ReadingSettings {
  if (!isRecord(value)) throw new Error("Backup settings are missing");
  if (schemaVersion !== CURRENT_SCHEMA_VERSION && value.dailyGoal !== undefined) {
    throw new Error("The backup has a daily goal unsupported by its schema version");
  }
  const rolloverHour = value.rolloverHour;
  if (
    !Number.isSafeInteger(rolloverHour) ||
    Number(rolloverHour) < 0 ||
    Number(rolloverHour) > 23
  ) {
    throw new Error("The backup has an invalid rollover hour");
  }

  const preferredBibleUrl = normalizePreferredBibleUrl(value.preferredBibleUrl);
  const dailyGoal = normalizeGoal(value.dailyGoal, "The backup", MAX_DAILY_GOAL);
  return {
    rolloverHour: Number(rolloverHour),
    ...(preferredBibleUrl === undefined ? {} : { preferredBibleUrl }),
    ...(dailyGoal === DEFAULT_DAILY_GOAL ? {} : { dailyGoal }),
  };
}

function normalizeRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value) || Number(value) < 0) {
    throw new Error("The backup has an invalid revision");
  }
  return Number(value);
}

function nextChapterId(session: ReadingSession, listId: ListId): ChapterId {
  const cursor = cursorForChapter(listId, session.chapters[listId]);
  const listLength = READING_LIST_BY_ID[listId].chapters.length;
  const completed = session.completedCounts[listId];
  return chapterAt(listId, (cursor + (completed % listLength)) % listLength).id;
}

function validateTimeline(
  history: readonly ReadingSession[],
  activeSession: ReadingSession,
): void {
  const timeline = [...history, activeSession];
  for (let index = 1; index < timeline.length; index += 1) {
    const previous = timeline[index - 1];
    const current = timeline[index];
    if (!previous || !current) continue;
    if (previous.readingDate >= current.readingDate) {
      throw new Error("Backup sessions must have unique, strictly increasing dates");
    }
    for (const listId of LIST_IDS) {
      if (current.chapters[listId] !== nextChapterId(previous, listId)) {
        throw new Error(`Backup sessions have an invalid ${listId} transition`);
      }
    }
  }
}

export function normalizeReadingState(value: unknown): ReadingState {
  if (
    !isRecord(value) ||
    (value.version !== LEGACY_SCHEMA_VERSION &&
      value.version !== COUNT_SCHEMA_VERSION &&
      value.version !== CURRENT_SCHEMA_VERSION)
  ) {
    throw new Error("This backup uses an unsupported schema version");
  }
  const schemaVersion = value.version;

  const revision = normalizeRevision(value.revision);
  const settings = normalizeSettings(value.settings, schemaVersion);
  const cursors = normalizeCursors(value.cursors);
  const activeSession = normalizeSession(
    value.activeSession,
    "The active session",
    schemaVersion,
    MAX_DAILY_GOAL,
  );
  if (!Array.isArray(value.history)) throw new Error("Backup history is invalid");
  if (value.history.length > MAX_BACKUP_HISTORY_SESSIONS) {
    throw new Error(
      `Backup history exceeds ${MAX_BACKUP_HISTORY_SESSIONS.toLocaleString("en-US")} sessions`,
    );
  }
  // IndexedDB can preserve sparse arrays. Validate even a missing entry.
  const history = Array.from(value.history, (session, index) =>
    normalizeSession(session, `History session ${index + 1}`, schemaVersion, LEGACY_MAX_DAILY_GOAL),
  );

  for (const listId of LIST_IDS) {
    if (activeSession.chapters[listId] !== chapterAt(listId, cursors[listId]).id) {
      throw new Error(`The active chapter does not match the ${listId} cursor`);
    }
  }
  validateTimeline(history, activeSession);

  return {
    version: CURRENT_SCHEMA_VERSION,
    revision,
    cursors,
    activeSession,
    history,
    settings,
  };
}

export function parseBackupJson(json: string, now: Date = new Date()): ReadingState {
  const state = normalizeReadingState(JSON.parse(json) as unknown);
  if (state.revision > MAX_IMPORT_REVISION) {
    throw new Error(
      "This backup's revision is too high to save future progress safely. Choose an earlier backup.",
    );
  }
  const { preferredBibleUrl } = state.settings;
  if (
    preferredBibleUrl !== undefined &&
    !PREFERRED_BIBLE_URL_PATTERN.test(preferredBibleUrl)
  ) {
    throw new Error("The backup's preferred Bible URL is too long in standard HTTPS form.");
  }
  // Moving the boundary later can leave a valid session on today's civil
  // date before the new hour. Like rollover, never wind that session back.
  const localToday = readingDateFor(now, 0);
  if (state.activeSession.readingDate > localToday) {
    throw new Error("The backup's active reading date is in the future");
  }
  return state;
}

export function serializeBackup(state: ReadingState): string {
  return JSON.stringify(state, null, 2);
}
