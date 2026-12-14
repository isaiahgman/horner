import { beforeEach, describe, expect, it, vi } from "vitest";

import { encodeCloudCurrent } from "./cloud-codec.js";
import { LIST_IDS } from "../domain/lists.js";
import {
  completeNextAdditionalChapter,
  createInitialState,
  rebaseReadingState,
  resetReadingState,
  setPlannedCompletion,
  setDailyGoal,
} from "../domain/state.js";
import type { ReadingSession, ReadingState } from "../domain/state.js";

const dexieMock = vi.hoisted(() => ({
  records: new Map<string, { id: string; state: unknown }>(),
  failNextPut: false,
  failNextRead: false,
  abortNextCommit: false,
  versions: [] as number[],
}));

vi.mock("dexie", () => {
  const table = {
    async get(id: string) {
      if (dexieMock.failNextRead) {
        dexieMock.failNextRead = false;
        throw new Error("simulated read failure");
      }
      const record = dexieMock.records.get(id);
      return record === undefined ? undefined : structuredClone(record);
    },
    async put(record: { id: string; state: unknown }) {
      if (dexieMock.failNextPut) {
        dexieMock.failNextPut = false;
        throw new Error("simulated IndexedDB failure");
      }
      dexieMock.records.set(record.id, structuredClone(record));
      return record.id;
    },
    async delete(id: string) {
      dexieMock.records.delete(id);
    },
    where(field: string) {
      expect(field).toBe("id");
      return {
        startsWith(prefix: string) {
          return {
            async toArray() {
              return structuredClone([...dexieMock.records.values()].filter(({ id }) => id.startsWith(prefix)));
            },
          };
        },
      };
    },
  };

  // IndexedDB serializes overlapping write transactions on the same store.
  let previousTransaction = Promise.resolve();

  class MockDexie {
    appStateV3: typeof table | undefined;
    on = vi.fn();

    version(version: number) {
      dexieMock.versions.push(version);
      return {
        stores: (_schema: Record<string, string>) => {
          if (_schema.appStateV3) this.appStateV3 = table;
          return { upgrade: vi.fn() };
        },
      };
    }

    async transaction<Value>(
      _mode: string,
      _table: typeof table,
      operation: () => Promise<Value>,
    ): Promise<Value> {
      const result = previousTransaction.then(async () => {
        const before = structuredClone([...dexieMock.records.entries()]);
        try {
          const value = await operation();
          if (dexieMock.abortNextCommit) {
            dexieMock.abortNextCommit = false;
            throw new Error("simulated abort at commit");
          }
          return value;
        } catch (error) {
          dexieMock.records.clear();
          for (const [key, value] of before) dexieMock.records.set(key, value);
          throw error;
        }
      });
      previousTransaction = result.then(() => undefined, () => undefined);
      return result;
    }
  }

  return { default: MockDexie };
});

import {
  claimLegacyReadingState,
  clearExplicitSignInIntent,
  clearPendingGuestAdoption,
  commitReadingReplacement,
  createGuestIfAbsent,
  deleteRecoveredCopy,
  DeviceRecoveryRequired,
  EXPLICIT_SIGN_IN_INTENT_TTL_MS,
  GUEST_READING_STATE_SCOPE,
  loadReadingState,
  readExplicitSignInIntent,
  readPendingGuestAdoption,
  readLegacyReadingState,
  readRecoveredCopies,
  replaceReadingState,
  saveReadingState,
  stageExplicitSignInIntent,
  stagePendingGuestAdoption,
  userReadingStateScope,
  type ReadingStateScope,
} from "./database.js";

const EXPLICIT_SIGN_IN_INTENT_KEY = "horner-next-ten-explicit-sign-in-v1";
const LEGACY_PENDING_STATE_KEY = "horner-next-ten-pending-v2";
const PREVIOUS_GUEST_PENDING_STATE_KEY = "horner-next-ten-pending-v3:guest";
const COUNT_GUEST_PENDING_STATE_KEY = "horner-next-ten-pending-v4:guest";
const GUEST_PENDING_STATE_KEY = "horner-next-ten-pending-v5:guest";
const GUEST_JOURNAL_PREFIX = "horner-next-ten-pending-v6:guest:";
const USER_JOURNAL_PREFIX = "horner-next-ten-pending-v6:uid:firebase-user_1:";

class MemoryStorage implements Storage {
  readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const localStorage = new MemoryStorage();
let tokenSeed = 0;

function journalEntries(prefix: string) {
  return [...localStorage.values].filter(([key]) => key.startsWith(prefix));
}

function stateAt(revision: number): ReadingState {
  let state = createInitialState(new Date("2026-08-03T12:00:00"));
  for (let index = 0; index < revision; index += 1) {
    state = setPlannedCompletion(state, index % 2 === 0 ? "gospels" : "acts", 0, index % 4 < 2);
  }
  if (state.revision !== revision) {
    throw new Error(`Test fixture produced revision ${state.revision}, not ${revision}`);
  }
  return state;
}

function completedMask(session: ReadingSession): number {
  return LIST_IDS.reduce(
    (mask, listId, index) =>
      mask | (session.completedCounts[listId] > 0 ? 1 << index : 0),
    0,
  );
}

function previousJournalValue(state: ReadingState): string {
  return JSON.stringify({
    schemaVersion: 2,
    revision: state.revision,
    cursorIndexes: LIST_IDS.map((listId) => state.cursors[listId]),
    activeReadingDate: state.activeSession.readingDate,
    activeCompletedMask: completedMask(state.activeSession),
    rolloverHour: state.settings.rolloverHour,
    preferredBibleUrl: state.settings.preferredBibleUrl ?? null,
    history: [],
  });
}

function countJournalValue(state: ReadingState): string {
  return JSON.stringify({
    schemaVersion: 3,
    revision: state.revision,
    cursorIndexes: LIST_IDS.map((listId) => state.cursors[listId]),
    activeReadingDate: state.activeSession.readingDate,
    activeCompletedCounts: LIST_IDS.map((listId) => state.activeSession.completedCounts[listId]),
    rolloverHour: state.settings.rolloverHour,
    preferredBibleUrl: state.settings.preferredBibleUrl ?? null,
    history: [],
  });
}

function domainVersion1State(state: ReadingState): unknown {
  const legacySession = (session: ReadingSession) => ({
    readingDate: session.readingDate,
    chapters: session.chapters,
    completed: Object.fromEntries(
      LIST_IDS.map((listId) => [listId, session.completedCounts[listId] > 0]),
    ),
  });
  return {
    ...state,
    version: 1,
    activeSession: legacySession(state.activeSession),
    history: state.history.map(legacySession),
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  dexieMock.records.clear();
  dexieMock.failNextPut = false;
  dexieMock.failNextRead = false;
  dexieMock.abortNextCommit = false;
  localStorage.clear();
  tokenSeed = 0;
  vi.stubGlobal("window", {
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    crypto: {
      getRandomValues(values: Uint8Array) {
        tokenSeed += 1;
        values.fill(tokenSeed);
        return values;
      },
    },
    localStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
  });
});

describe("first guest reading", () => {
  it("opens only the first plan and leaves a later session untouched", async () => {
    const initial = setDailyGoal(stateAt(0), 2);
    expect(await createGuestIfAbsent(initial)).toBe(true);
    const saved = setPlannedCompletion(initial, "gospels", 0, true);
    await saveReadingState(GUEST_READING_STATE_SCOPE, saved, initial);
    expect(await createGuestIfAbsent(stateAt(0))).toBe(false);
    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(saved);
  });

  it("defers to a recoverable journal and never treats a failed read as an empty guest", async () => {
    dexieMock.failNextRead = true;
    await expect(createGuestIfAbsent(stateAt(0))).rejects.toThrow("simulated read failure");
    expect(dexieMock.records.size).toBe(0);
    localStorage.setItem(GUEST_PENDING_STATE_KEY, JSON.stringify(encodeCloudCurrent(stateAt(2))));
    expect(await createGuestIfAbsent(stateAt(0))).toBe(false);
    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(stateAt(2));
  });
});

describe("cross-tab explicit sign-in intent", () => {
  it("persists one short-lived intent across synchronous calls", () => {
    const now = 1_800_000_000_000;
    const staged = stageExplicitSignInIntent(now);

    expect(staged).toEqual({
      token: "01".repeat(16),
      createdAt: now,
    });
    expect(readExplicitSignInIntent(now + 1_000)).toEqual(staged);
    expect(JSON.parse(localStorage.getItem(EXPLICIT_SIGN_IN_INTENT_KEY)!)).toEqual(
      staged,
    );
  });

  it("does not clear a newer intent when given a stale token", () => {
    const now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    const original = stageExplicitSignInIntent(now)!;
    const replacement = stageExplicitSignInIntent(now + 1)!;
    vi.mocked(Date.now).mockReturnValue(now + 2);

    expect(clearExplicitSignInIntent(original.token)).toBe(false);
    expect(readExplicitSignInIntent(now + 2)).toEqual(replacement);
    expect(clearExplicitSignInIntent(replacement.token)).toBe(true);
    expect(readExplicitSignInIntent(now + 2)).toBeUndefined();
  });

  it("removes expired and invalid intent metadata", () => {
    const now = 1_800_000_000_000;
    const staged = stageExplicitSignInIntent(now);
    expect(
      readExplicitSignInIntent(now + EXPLICIT_SIGN_IN_INTENT_TTL_MS - 1),
    ).toEqual(staged);
    expect(
      readExplicitSignInIntent(now + EXPLICIT_SIGN_IN_INTENT_TTL_MS),
    ).toBeUndefined();
    expect(localStorage.getItem(EXPLICIT_SIGN_IN_INTENT_KEY)).toBeNull();

    localStorage.setItem(EXPLICIT_SIGN_IN_INTENT_KEY, "{not-json");
    expect(readExplicitSignInIntent(now)).toBeUndefined();
    expect(localStorage.getItem(EXPLICIT_SIGN_IN_INTENT_KEY)).toBeNull();

    localStorage.setItem(
      EXPLICIT_SIGN_IN_INTENT_KEY,
      JSON.stringify({ token: "01".repeat(16), createdAt: now, readingState: {} }),
    );
    expect(readExplicitSignInIntent(now)).toBeUndefined();
    expect(localStorage.getItem(EXPLICIT_SIGN_IN_INTENT_KEY)).toBeNull();
  });

  it("degrades safely when localStorage is unavailable", () => {
    const now = 1_800_000_000_000;
    const currentCrypto = window.crypto;
    vi.stubGlobal("window", {
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      crypto: currentCrypto,
      get localStorage(): Storage {
        throw new Error("storage blocked");
      },
      setTimeout: globalThis.setTimeout.bind(globalThis),
    });

    expect(stageExplicitSignInIntent(now)).toBeUndefined();
    expect(readExplicitSignInIntent(now)).toBeUndefined();
    expect(clearExplicitSignInIntent("01".repeat(16))).toBe(false);
  });
});

describe("reading-state scopes", () => {
  it("declares a third IndexedDB version for isolated plan storage", () => {
    expect(dexieMock.versions).toEqual([1, 2, 3]);
  });

  it("constructs user scopes and rejects empty, control, and path-like UIDs", async () => {
    expect(userReadingStateScope("firebase-user_1")).toBe("user:firebase-user_1");
    expect(() => userReadingStateScope("")).toThrow(TypeError);
    expect(() => userReadingStateScope("../owner")).toThrow(TypeError);
    expect(() => userReadingStateScope("owner/account")).toThrow(TypeError);
    expect(() => userReadingStateScope("owner\\account")).toThrow(TypeError);
    expect(() => userReadingStateScope("owner\naccount")).toThrow(TypeError);
    expect(() => userReadingStateScope("x".repeat(129))).toThrow(TypeError);
    await expect(loadReadingState("user:../owner" as never)).rejects.toThrow(TypeError);
    await expect(loadReadingState("primary" as never)).rejects.toThrow(TypeError);
  });

  it("keeps guest and user records isolated when one scope is replaced", async () => {
    const userScope = userReadingStateScope("firebase-user_1");
    const guest = stateAt(0);
    const user = stateAt(1);
    const replacement = stateAt(2);

    await saveReadingState(GUEST_READING_STATE_SCOPE, guest, undefined);
    await saveReadingState(userScope, user, undefined);
    await replaceReadingState(GUEST_READING_STATE_SCOPE, replacement, guest);

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(replacement);
    expect(await loadReadingState(userScope)).toEqual(user);
    expect([...dexieMock.records.keys()].sort()).toEqual(["guest", userScope]);
  });

  it.each(["reset", "import"])("does not replay a rejected %s on next launch", async (action) => {
    const scope = GUEST_READING_STATE_SCOPE;
    const original = stateAt(1);
    await saveReadingState(scope, original, undefined);
    const replacement = action === "reset"
      ? resetReadingState(original, new Date("2026-08-03T12:00:00"))
      : rebaseReadingState(stateAt(2), original.revision);

    dexieMock.failNextPut = true;
    await expect(commitReadingReplacement(scope, replacement, original)).rejects.toThrow(/IndexedDB failure/);

    expect(await loadReadingState(scope)).toEqual(original);
    expect(dexieMock.records.get(scope)?.state).toEqual(original);
  });

  it("keeps the last journaled reading if a replacement fails, then clears it on success", async () => {
    const scope = userReadingStateScope("firebase-user_1");
    const original = stateAt(1);
    const latest = stateAt(2);
    const replacement = resetReadingState(latest, new Date("2026-08-03T12:00:00"));
    await saveReadingState(scope, original, undefined);
    dexieMock.failNextPut = true;
    await expect(saveReadingState(scope, latest, original)).rejects.toThrow(/IndexedDB failure/);
    const pending = journalEntries(USER_JOURNAL_PREFIX);
    expect(pending).toHaveLength(1);

    dexieMock.failNextPut = true;
    await expect(commitReadingReplacement(scope, replacement, latest)).rejects.toThrow(/IndexedDB failure/);
    expect(journalEntries(USER_JOURNAL_PREFIX)).toEqual(pending);
    expect(dexieMock.records.get(scope)?.state).toEqual(original);

    await commitReadingReplacement(scope, replacement, latest);
    expect(journalEntries(USER_JOURNAL_PREFIX)).toHaveLength(0);
    expect(await loadReadingState(scope)).toEqual(replacement);
  });

  it("uses separate write-ahead journals and recovers only the failed scope", async () => {
    const userScope = userReadingStateScope("firebase-user_1");
    const guest = stateAt(1);
    const user = stateAt(2);

    dexieMock.failNextPut = true;
    await expect(saveReadingState(GUEST_READING_STATE_SCOPE, guest, undefined)).rejects.toThrow(
      /simulated IndexedDB failure/,
    );
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toHaveLength(1);
    expect(journalEntries(USER_JOURNAL_PREFIX)).toHaveLength(0);

    await saveReadingState(userScope, user, undefined);
    expect(journalEntries(USER_JOURNAL_PREFIX)).toHaveLength(0);
    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(guest);
    expect(await loadReadingState(userScope)).toEqual(user);
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toHaveLength(0);
  });

  it("recovers per-account plans without adopting another UID's journal or guest progress", async () => {
    const firstScope = userReadingStateScope("firebase-user_1");
    const secondScope = userReadingStateScope("firebase-user_2");
    const first = setDailyGoal(stateAt(0), 2);
    const second = setDailyGoal(stateAt(0), 15);
    const guest = stateAt(1);
    await saveReadingState(GUEST_READING_STATE_SCOPE, guest, undefined);
    dexieMock.failNextPut = true;
    await expect(saveReadingState(firstScope, first, undefined)).rejects.toThrow(/IndexedDB failure/);
    const pending = journalEntries(USER_JOURNAL_PREFIX);
    expect(pending).toHaveLength(1);

    expect(await loadReadingState(secondScope)).toBeUndefined();
    await saveReadingState(secondScope, second, undefined);
    expect(journalEntries(USER_JOURNAL_PREFIX)).toEqual(pending);
    expect(await loadReadingState(firstScope)).toEqual(first);
    expect(journalEntries(USER_JOURNAL_PREFIX)).toHaveLength(0);
    expect(await loadReadingState(secondScope)).toEqual(second);
    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(guest);
  });

  it("recovers a v4 journal over domain v2 but ignores higher-revision masks", async () => {
    const original = stateAt(1);
    const pending = completeNextAdditionalChapter(original, "gospels", 1);
    dexieMock.records.set("guest", { id: "guest", state: { ...original, version: 2 } });
    localStorage.setItem(COUNT_GUEST_PENDING_STATE_KEY, countJournalValue(pending));
    localStorage.setItem(PREVIOUS_GUEST_PENDING_STATE_KEY, previousJournalValue(stateAt(3)));

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(pending);
    expect(dexieMock.records.get("guest")?.state).toEqual(pending);
    expect(localStorage.length).toBe(0);
  });

  it("does not let an old tab's v4 journal replace a durable custom plan", async () => {
    const original = setDailyGoal(stateAt(0), 15);
    await saveReadingState(GUEST_READING_STATE_SCOPE, original, undefined);
    localStorage.setItem(COUNT_GUEST_PENDING_STATE_KEY, countJournalValue(stateAt(3)));
    dexieMock.failNextRead = true;
    await expect(loadReadingState(GUEST_READING_STATE_SCOPE)).rejects.toThrow(/read failure/);
    expect(localStorage.getItem(COUNT_GUEST_PENDING_STATE_KEY)).not.toBeNull();

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(original);
    expect(dexieMock.records.get("guest")?.state).toEqual(original);
    expect(localStorage.getItem(COUNT_GUEST_PENDING_STATE_KEY)).toBeNull();
  });

  it("leaves a newer, unsupported profile and its recovery journal untouched", async () => {
    const future = { ...stateAt(1), version: 4 };
    dexieMock.records.set("guest", { id: "guest", state: future });
    const journal = JSON.stringify(encodeCloudCurrent(stateAt(2)));
    localStorage.setItem(GUEST_PENDING_STATE_KEY, journal);
    await expect(loadReadingState(GUEST_READING_STATE_SCOPE)).rejects.toThrow(/version/);
    expect(dexieMock.records.get("guest")?.state).toEqual(future);
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).toEqual(journal);
  });

  it("recovers the previous v3 journal namespace and writes through to IndexedDB", async () => {
    const pending = stateAt(2);
    localStorage.setItem(
      PREVIOUS_GUEST_PENDING_STATE_KEY,
      previousJournalValue(pending),
    );

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(pending);
    expect(dexieMock.records.get("guest")?.state).toEqual(pending);
    expect(localStorage.getItem(PREVIOUS_GUEST_PENDING_STATE_KEY)).toBeNull();
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).toBeNull();
  });

  it("accepts a newer v3 journal while IndexedDB still uses domain v1", async () => {
    const legacyStored = stateAt(1);
    const pending = stateAt(2);
    dexieMock.records.set("guest", {
      id: "guest",
      state: domainVersion1State(legacyStored),
    });
    localStorage.setItem(
      PREVIOUS_GUEST_PENDING_STATE_KEY,
      previousJournalValue(pending),
    );

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(pending);
    expect(dexieMock.records.get("guest")?.state).toEqual(pending);
    expect(localStorage.getItem(PREVIOUS_GUEST_PENDING_STATE_KEY)).toBeNull();
  });

  it("does not let a higher-revision v3 mask journal erase durable additional counts", async () => {
    let durable = setPlannedCompletion(
      createInitialState(new Date("2026-08-03T12:00:00")),
      "gospels",
      0,
      true,
    );
    durable = completeNextAdditionalChapter(durable, "gospels", 1);
    dexieMock.records.set("guest", { id: "guest", state: durable });
    localStorage.setItem(
      PREVIOUS_GUEST_PENDING_STATE_KEY,
      previousJournalValue({ ...durable, revision: 99 }),
    );

    const loaded = await loadReadingState(GUEST_READING_STATE_SCOPE);
    expect(loaded).toEqual(durable);
    expect(loaded?.activeSession.completedCounts.gospels).toBe(2);
    expect(dexieMock.records.get("guest")?.state).toEqual(durable);
    expect(localStorage.getItem(PREVIOUS_GUEST_PENDING_STATE_KEY)).toBeNull();
  });

  it("keeps v5 journal authority over current IndexedDB at an equal revision", async () => {
    const initial = createInitialState(new Date("2026-08-03T12:00:00"));
    const stored = setPlannedCompletion(initial, "gospels", 0, true);
    const pending = setPlannedCompletion(initial, "acts", 0, true);
    dexieMock.records.set("guest", { id: "guest", state: stored });
    localStorage.setItem(
      PREVIOUS_GUEST_PENDING_STATE_KEY,
      previousJournalValue({ ...stored, revision: 99 }),
    );
    localStorage.setItem(
      GUEST_PENDING_STATE_KEY,
      JSON.stringify(encodeCloudCurrent(pending)),
    );

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(pending);
    expect(dexieMock.records.get("guest")?.state).toEqual(pending);
    expect(localStorage.getItem(PREVIOUS_GUEST_PENDING_STATE_KEY)).toBeNull();
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).toBeNull();
  });

  it("recovers the highest revision across previous and current journals", async () => {
    const previous = stateAt(2);
    const current = stateAt(1);
    localStorage.setItem(
      PREVIOUS_GUEST_PENDING_STATE_KEY,
      previousJournalValue(previous),
    );
    localStorage.setItem(
      GUEST_PENDING_STATE_KEY,
      JSON.stringify(encodeCloudCurrent(current)),
    );

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(previous);
    expect(dexieMock.records.get("guest")?.state).toEqual(previous);
    expect(localStorage.getItem(PREVIOUS_GUEST_PENDING_STATE_KEY)).toBeNull();
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).toBeNull();
  });

  it("prefers the current journal format for an equal-revision divergence", async () => {
    const initial = createInitialState(new Date("2026-08-03T12:00:00"));
    const previous = setPlannedCompletion(initial, "gospels", 0, true);
    const current = setPlannedCompletion(initial, "acts", 0, true);
    localStorage.setItem(
      PREVIOUS_GUEST_PENDING_STATE_KEY,
      previousJournalValue(previous),
    );
    localStorage.setItem(
      GUEST_PENDING_STATE_KEY,
      JSON.stringify(encodeCloudCurrent(current)),
    );

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(current);
    expect(dexieMock.records.get("guest")?.state).toEqual(current);
    expect(localStorage.getItem(PREVIOUS_GUEST_PENDING_STATE_KEY)).toBeNull();
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).toBeNull();
  });

  it("best-effort writes a normalized domain v1 record through to IndexedDB", async () => {
    const current = stateAt(1);
    dexieMock.records.set("guest", {
      id: "guest",
      state: domainVersion1State(current),
    });

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(current);
    expect(dexieMock.records.get("guest")?.state).toEqual(current);
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).toBeNull();
  });

  it("retains a v5 journal when domain migration write-through fails", async () => {
    const current = stateAt(1);
    dexieMock.records.set("guest", {
      id: "guest",
      state: domainVersion1State(current),
    });
    dexieMock.failNextPut = true;

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(current);
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).not.toBeNull();
    expect(dexieMock.records.get("guest")?.state).toEqual(domainVersion1State(current));

    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toEqual(current);
    expect(dexieMock.records.get("guest")?.state).toEqual(current);
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).toBeNull();
  });
});

describe("cross-tab profile writes", () => {
  it("retries a failed journal recovery before treating an unchanged snapshot as durable", async () => {
    const scope = GUEST_READING_STATE_SCOPE;
    const initial = stateAt(0);
    await createGuestIfAbsent(initial);
    const latest = setPlannedCompletion(initial, "acts", 0, true);
    dexieMock.failNextPut = true;
    await expect(saveReadingState(scope, latest, initial)).rejects.toThrow(/IndexedDB failure/);
    dexieMock.failNextPut = true;
    const recovered = (await loadReadingState(scope))!;
    expect(recovered).toEqual(latest);
    expect(dexieMock.records.get(scope)?.state).toEqual(initial);
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toHaveLength(1);
    await replaceReadingState(scope, recovered, recovered);
    expect(dexieMock.records.get(scope)?.state).toEqual(latest);
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toHaveLength(0);
  });

  it("defers v5 replay after a failed read and ignores it over a guarded commit", async () => {
    const scope = GUEST_READING_STATE_SCOPE;
    const saved = stateAt(1);
    await saveReadingState(scope, saved, undefined);
    const stale = JSON.stringify(encodeCloudCurrent(stateAt(2)));
    localStorage.setItem(GUEST_PENDING_STATE_KEY, stale);
    dexieMock.failNextRead = true;
    await expect(loadReadingState(scope)).rejects.toThrow(/read failure/);
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).toEqual(stale);
    expect(await loadReadingState(scope)).toEqual(saved);
    expect(localStorage.getItem(GUEST_PENDING_STATE_KEY)).toBeNull();
  });

  it("does not invalidate a second tab on an unchanged cloud refresh", async () => {
    const scope = userReadingStateScope("firebase-user_1");
    const saved = stateAt(1);
    await saveReadingState(scope, saved, undefined);
    const concurrent = (await loadReadingState(scope))!;
    await replaceReadingState(scope, saved, saved);
    const latest = setPlannedCompletion(concurrent, "acts", 0, true);
    await saveReadingState(scope, latest, concurrent);
    expect(await loadReadingState(scope)).toEqual(latest);
  });

  it("rejects a stale edit and its crash journal after a divergent equal-revision replacement", async () => {
    const scope = GUEST_READING_STATE_SCOPE;
    const original = stateAt(1);
    await saveReadingState(scope, original, undefined);
    const otherTab = (await loadReadingState(scope))!;
    const replacement = setPlannedCompletion(stateAt(0), "acts", 0, true);
    expect(replacement.revision).toBe(otherTab.revision);
    await replaceReadingState(scope, replacement, original);

    const stale = setPlannedCompletion(otherTab, "wisdom", 0, true);
    const save = saveReadingState(scope, stale, otherTab);
    const staged = journalEntries(GUEST_JOURNAL_PREFIX);
    expect(staged).toHaveLength(1);
    await expect(save).rejects.toThrow("Device progress changed");
    expect(dexieMock.records.get(scope)?.state).toEqual(replacement);

    // Simulate closing the stale tab before it could detect the conflict.
    for (const [key, value] of staged) localStorage.setItem(key, value);
    expect(await loadReadingState(scope)).toEqual(replacement);
    expect(dexieMock.records.get(scope)?.state).toEqual(replacement);
  });

  it("recovers rapid taps when only the first IndexedDB write committed", async () => {
    const scope = GUEST_READING_STATE_SCOPE;
    const initial = stateAt(0);
    await createGuestIfAbsent(initial);
    const first = setPlannedCompletion(initial, "gospels", 0, true);
    const second = setPlannedCompletion(first, "acts", 0, true);
    const writes = vi.spyOn(dexieMock.records, "set");
    const firstSave = saveReadingState(scope, first, initial);
    const secondSave = saveReadingState(scope, second, first);
    const staged = journalEntries(GUEST_JOURNAL_PREFIX);
    await Promise.all([firstSave, secondSave]);
    expect(dexieMock.records.get(scope)?.state).toEqual(second);

    // Recreate the interruption with the original opaque version intact.
    const firstCommit = writes.mock.calls[0]![1];
    expect(firstCommit.state).toEqual(first);
    dexieMock.records.set(scope, firstCommit);
    for (const [key, value] of staged) localStorage.setItem(key, value);
    expect(await loadReadingState(scope)).toEqual(second);
    expect(dexieMock.records.get(scope)?.state).toEqual(second);
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toHaveLength(0);
  });

  it("rejects a stale confirmed reset after another tab saved", async () => {
    const scope = userReadingStateScope("firebase-user_1");
    const original = stateAt(1);
    await saveReadingState(scope, original, undefined);
    const otherTab = (await loadReadingState(scope))!;
    const reset = resetReadingState(otherTab, new Date("2026-08-03T12:00:00"));
    const latest = stateAt(2);
    await saveReadingState(scope, latest, original);
    await expect(commitReadingReplacement(scope, reset, otherTab)).rejects.toThrow("Device progress changed");
    expect(await loadReadingState(scope)).toEqual(latest);
    expect(journalEntries(USER_JOURNAL_PREFIX)).toHaveLength(0);
  });
});

describe("competing interrupted edits", () => {
  const guest = GUEST_READING_STATE_SCOPE;
  const first = stateAt(1);
  const second = setPlannedCompletion(stateAt(0), "acts", 0, true);

  async function interrupt(scope: ReadingStateScope, parent: ReadingState, next: ReadingState) {
    dexieMock.failNextPut = true;
    await expect(saveReadingState(scope, next, parent)).rejects.toThrow(/IndexedDB failure/);
  }

  // Both tabs opened the same durable profile before either edit was staged.
  async function seed(scope: ReadingStateScope, alternative = second) {
    const initial = stateAt(0);
    await saveReadingState(scope, initial, undefined);
    const otherTab = (await loadReadingState(scope))!;
    await interrupt(scope, initial, first);
    await interrupt(scope, otherTab, alternative);
    return initial;
  }

  async function openChoice(scope: ReadingStateScope) {
    try {
      await loadReadingState(scope);
    } catch (error) {
      if (error instanceof DeviceRecoveryRequired) return error;
      throw error;
    }
    throw new Error("Expected a recovery decision");
  }

  it.each([
    { alternative: second, chooseFirst: false },
    { alternative: setPlannedCompletion(second, "wisdom", 0, true), chooseFirst: true },
  ])("preserves both branches and honors the explicit choice (first: $chooseFirst)", async ({
    alternative, chooseFirst,
  }) => {
    const initial = await seed(guest, alternative);
    const journals = journalEntries(GUEST_JOURNAL_PREFIX);
    expect(journals).toHaveLength(2);
    const choice = await openChoice(guest);
    expect(choice.copies).toHaveLength(2);
    expect(choice.copies).toEqual(expect.arrayContaining([first, alternative]));
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toEqual(journals);
    expect(dexieMock.records.get(guest)?.state).toEqual(initial);

    const selected = choice.copies.findIndex((copy) =>
      Boolean(copy.activeSession.completedCounts.gospels) === chooseFirst,
    );
    await choice.choose(selected);
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toHaveLength(0);
    expect(await loadReadingState(guest)).toEqual(chooseFirst ? first : alternative);
    const archived = await readRecoveredCopies(guest);
    expect(archived).toHaveLength(2);
    expect(archived.map(copy => copy.state)).toEqual(expect.arrayContaining([first, alternative]));
  });

  it("replays identical copies without requiring a decision", async () => {
    await seed(guest, stateAt(1));
    expect(await loadReadingState(guest)).toEqual(first);
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toHaveLength(0);
  });

  it("keeps both journals intact after a late abort and allows retry", async () => {
    const initial = await seed(guest);
    const choice = await openChoice(guest);
    const journals = journalEntries(GUEST_JOURNAL_PREFIX);
    dexieMock.abortNextCommit = true;
    await expect(choice.choose(0)).rejects.toThrow(/abort at commit/);
    expect(dexieMock.records.get(guest)?.state).toEqual(initial);
    expect(await readRecoveredCopies(guest)).toHaveLength(2);
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toEqual(journals);
    const retry = await openChoice(guest);
    await retry.choose(0);
    expect(await loadReadingState(guest)).toEqual(retry.copies[0]);
    expect(await readRecoveredCopies(guest)).toHaveLength(2);
  });

  it.each(["added", "removed", "rewritten"])("rejects a choice if a journal was %s", async change => {
    const initial = await seed(guest);
    const choice = await openChoice(guest);
    if (change === "added") await interrupt(guest, initial, setPlannedCompletion(initial, "psalms", 0, true));
    if (change === "removed") localStorage.removeItem(journalEntries(GUEST_JOURNAL_PREFIX)[0]![0]);
    if (change === "rewritten") await interrupt(guest, first, setPlannedCompletion(first, "psalms", 0, true));
    const journals = journalEntries(GUEST_JOURNAL_PREFIX);
    await expect(choice.choose(0)).rejects.toThrow();
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toEqual(journals);
    expect(dexieMock.records.get(guest)?.state).toEqual(initial);
    expect(await readRecoveredCopies(guest)).toHaveLength(2);
  });

  it("rejects a stale decision after another tab changed the durable parent", async () => {
    const initial = await seed(guest);
    const choice = await openChoice(guest);
    const latest = setPlannedCompletion(initial, "psalms", 0, true);
    await saveReadingState(guest, latest, initial);
    await expect(choice.choose(0)).rejects.toThrow();
    expect(await loadReadingState(guest)).toEqual(latest);
    expect((await readRecoveredCopies(guest)).map(copy => copy.state))
      .toEqual(expect.arrayContaining([first, second]));
  });

  it.each([guest, userReadingStateScope("firebase-user_1")])(
    "archives two interrupted edits before a third tab advances %s without opening the chooser",
    async (scope) => {
      const initial = await seed(scope);
      const winner = setPlannedCompletion(initial, "psalms", 0, true);
      await saveReadingState(scope, winner, initial);
      const advanced = setPlannedCompletion(winner, "wisdom", 0, true);
      await saveReadingState(scope, advanced, winner);
      expect(await loadReadingState(scope)).toEqual(advanced);
      const copies = await readRecoveredCopies(scope);
      expect(copies).toHaveLength(2);
      expect(copies.map(copy => copy.state)).toEqual(expect.arrayContaining([first, second]));
      expect(await readRecoveredCopies(userReadingStateScope("firebase-user"))).toEqual([]);
      await deleteRecoveredCopy(scope, copies[0]!.token);
      await loadReadingState(scope);
      expect(await readRecoveredCopies(scope)).toEqual([copies[1]]);
    },
  );

  it("keeps the original journals when the competing save aborts at commit", async () => {
    const initial = await seed(guest);
    const winner = setPlannedCompletion(initial, "psalms", 0, true);
    dexieMock.abortNextCommit = true;
    await expect(saveReadingState(guest, winner, initial)).rejects.toThrow(/abort at commit/);
    expect(await readRecoveredCopies(guest)).toEqual([]);
    expect((await openChoice(guest)).copies).toEqual(expect.arrayContaining([first, second, winner]));
  });

  it("archives competing account edits only when reconciliation advances the local version", async () => {
    const scope = userReadingStateScope("firebase-user_1");
    const initial = await seed(scope);
    await replaceReadingState(scope, initial, initial);
    expect(await readRecoveredCopies(scope)).toEqual([]);
    const remote = setDailyGoal(stateAt(2), 4);
    await replaceReadingState(scope, remote, initial);
    expect(await loadReadingState(scope)).toEqual(remote);
    expect((await readRecoveredCopies(scope)).map(copy => copy.state))
      .toEqual(expect.arrayContaining([first, second]));
  });

  it("excludes the writer's own burst and duplicate sibling edits", async () => {
    const initial = await seed(guest, stateAt(1));
    const winner = setPlannedCompletion(initial, "psalms", 0, true);
    await saveReadingState(guest, winner, initial);
    expect(await loadReadingState(guest)).toEqual(winner);
    expect(await readRecoveredCopies(guest)).toEqual([]);
  });

  it("does not revive interrupted branches discarded by a confirmed reset", async () => {
    const initial = await seed(guest);
    const reset = resetReadingState(initial, new Date("2026-08-03T12:00:00"));
    await commitReadingReplacement(guest, reset, initial);
    const latest = setPlannedCompletion(reset, "psalms", 0, true);
    await saveReadingState(guest, latest, reset);
    expect(await loadReadingState(guest)).toEqual(latest);
    expect(await readRecoveredCopies(guest)).toEqual([]);
  });

  it("offers both downloads if archiving fails, then retries atomically on choice", async () => {
    const initial = await seed(guest);
    dexieMock.failNextPut = true;
    const choice = await openChoice(guest);
    expect(choice.copies).toEqual(expect.arrayContaining([first, second]));
    expect(await readRecoveredCopies(guest)).toEqual([]);
    dexieMock.abortNextCommit = true;
    await expect(choice.choose(0)).rejects.toThrow(/abort at commit/);
    expect(dexieMock.records.get(guest)?.state).toEqual(initial);
    expect(await readRecoveredCopies(guest)).toEqual([]);
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toHaveLength(2);
    await choice.choose(0);
    expect(await readRecoveredCopies(guest)).toHaveLength(2);
  });

  it("lets only one tab choose and keeps both archived through repeated opens", async () => {
    await seed(guest);
    const a = await openChoice(guest);
    const b = await openChoice(guest);
    await expect(a.choose(-1)).rejects.toThrow(RangeError);
    await expect(a.choose(a.copies.length)).rejects.toThrow(RangeError);
    await a.choose(1);
    await expect(b.choose(0)).rejects.toThrow("Device progress changed");
    expect(await loadReadingState(guest)).toEqual(a.copies[1]);
    expect(await readRecoveredCopies(guest)).toHaveLength(2);
  });

  it("keeps provisional alternatives private and defers to account setup", async () => {
    const scope = userReadingStateScope("firebase-user_1");
    const { claimToken } = await stagePendingGuestAdoption(scope, stateAt(0));
    for (const state of [first, second]) {
      dexieMock.failNextPut = true;
      await expect(replaceReadingState(scope, state, undefined, claimToken)).rejects.toThrow(/IndexedDB/);
    }
    const blocked = vi.spyOn(localStorage, "removeItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(await loadReadingState(scope)).toBeUndefined();
    expect(await loadReadingState(scope)).toBeUndefined();
    expect(await readRecoveredCopies(scope)).toEqual([]);
    expect((await readPendingGuestAdoption(scope))?.claimToken).toBe(claimToken);
    blocked.mockRestore();
    const server = stateAt(0);
    await replaceReadingState(scope, server, undefined, claimToken);
    await clearPendingGuestAdoption(scope, claimToken);
    expect(await loadReadingState(scope)).toEqual(server);
    expect(await readRecoveredCopies(scope)).toHaveLength(2);
  });

  it("never replays a partial journal scan", async () => {
    const initial = await seed(guest);
    const journals = journalEntries(GUEST_JOURNAL_PREFIX);
    let reads = 0;
    const scan = vi.spyOn(localStorage, "getItem").mockImplementation(key => {
      if (key.startsWith(GUEST_JOURNAL_PREFIX) && ++reads === 2) throw new Error("storage interrupted");
      return localStorage.values.get(key) ?? null;
    });
    await expect(loadReadingState(guest)).rejects.toThrow();
    scan.mockRestore();
    expect(dexieMock.records.get(guest)?.state).toEqual(initial);
    expect(journalEntries(GUEST_JOURNAL_PREFIX)).toEqual(journals);
    expect((await openChoice(guest)).copies).toHaveLength(2);
  });

  it("isolates saved copies by full profile scope and deletes only the requested copy", async () => {
    const scope = userReadingStateScope("reader2");
    const other = userReadingStateScope("reader");
    await seed(scope);
    const choice = await openChoice(scope);
    await choice.choose(0);
    const copies = await readRecoveredCopies(scope);
    expect(copies).toHaveLength(2);
    expect(await readRecoveredCopies(other)).toEqual([]);
    expect(await readRecoveredCopies(guest)).toEqual([]);
    await deleteRecoveredCopy(scope, copies[0]!.token);
    expect(await readRecoveredCopies(scope)).toEqual([copies[1]]);
    expect(await loadReadingState(scope)).toEqual(choice.copies[0]);
  });
});

describe("pending guest adoption", () => {
  it("prevents a stale startup from staging over an existing claim or account", async () => {
    const scope = userReadingStateScope("firebase-user_1");
    const candidate = await stagePendingGuestAdoption(scope, stateAt(2));
    await expect(stagePendingGuestAdoption(scope, stateAt(0))).rejects.toThrow("Device progress changed");
    expect(await readPendingGuestAdoption(scope)).toEqual(candidate);

    const remote = stateAt(1);
    await replaceReadingState(scope, remote, undefined, candidate.claimToken);
    expect(await clearPendingGuestAdoption(scope, candidate.claimToken)).toBe(true);
    await expect(stagePendingGuestAdoption(scope, stateAt(0))).rejects.toThrow("Device progress changed");
    expect(await readPendingGuestAdoption(scope)).toBeUndefined();
    expect(await loadReadingState(scope)).toEqual(remote);
  });

  it("requires the original claim when promoting a candidate into an empty profile", async () => {
    const scope = userReadingStateScope("firebase-user_1");
    const original = await stagePendingGuestAdoption(scope, stateAt(2));
    expect(await clearPendingGuestAdoption(scope, original.claimToken)).toBe(true);
    const newer = await stagePendingGuestAdoption(scope, stateAt(1));
    await expect(replaceReadingState(scope, original.state, undefined, original.claimToken))
      .rejects.toThrow("Device progress changed");
    expect(await loadReadingState(scope)).toBeUndefined();
    expect(await readPendingGuestAdoption(scope)).toEqual(newer);
  });

  it("persists candidates independently by validated user scope", async () => {
    const firstScope = userReadingStateScope("firebase-user_1");
    const secondScope = userReadingStateScope("firebase-user_2");
    const firstState = stateAt(1);
    const secondState = stateAt(2);

    const first = await stagePendingGuestAdoption(firstScope, firstState);
    const second = await stagePendingGuestAdoption(secondScope, secondState);

    expect(await readPendingGuestAdoption(firstScope)).toEqual(first);
    expect(await readPendingGuestAdoption(secondScope)).toEqual(second);
    expect(first.claimToken).not.toBe(second.claimToken);
    expect(await loadReadingState(firstScope)).toBeUndefined();
    expect(await loadReadingState(secondScope)).toBeUndefined();
    expect(await loadReadingState(GUEST_READING_STATE_SCOPE)).toBeUndefined();
    expect(
      await clearPendingGuestAdoption(secondScope, first.claimToken),
    ).toBe(false);

    await replaceReadingState(firstScope, stateAt(0), undefined, first.claimToken);
    await saveReadingState(GUEST_READING_STATE_SCOPE, stateAt(0), undefined);
    expect(await readPendingGuestAdoption(firstScope)).toEqual(first);
    expect(await readPendingGuestAdoption(secondScope)).toEqual(second);
    await expect(
      stagePendingGuestAdoption("user:../owner" as never, firstState),
    ).rejects.toThrow(TypeError);
  });

  it("keeps a newly staged candidate when an older token attempts to clear it", async () => {
    const scope = userReadingStateScope("firebase-user_1");
    const original = await stagePendingGuestAdoption(scope, stateAt(1));
    expect(await clearPendingGuestAdoption(scope, original.claimToken)).toBe(true);
    const replacement = await stagePendingGuestAdoption(scope, stateAt(2));

    expect(
      await clearPendingGuestAdoption(scope, original.claimToken),
    ).toBe(false);
    expect(await readPendingGuestAdoption(scope)).toEqual(replacement);
  });

  it("clears only the candidate matching the expected opaque token", async () => {
    const scope = userReadingStateScope("firebase-user_1");
    const candidate = await stagePendingGuestAdoption(scope, stateAt(1));

    expect(
      await clearPendingGuestAdoption(scope, candidate.claimToken),
    ).toBe(true);
    expect(await readPendingGuestAdoption(scope)).toBeUndefined();
    expect(
      await clearPendingGuestAdoption(scope, candidate.claimToken),
    ).toBe(false);
  });
});

describe("legacy owner migration", () => {
  it("reads without mutation, then atomically claims the newer legacy journal", async () => {
    const stored = stateAt(1);
    const pending = stateAt(2);
    dexieMock.records.set("primary", { id: "primary", state: stored });
    localStorage.setItem(
      LEGACY_PENDING_STATE_KEY,
      JSON.stringify(encodeCloudCurrent(pending)),
    );

    const legacy = await readLegacyReadingState();
    expect(legacy?.state).toEqual(pending);
    expect(dexieMock.records.has("primary")).toBe(true);
    expect(localStorage.getItem(LEGACY_PENDING_STATE_KEY)).not.toBeNull();

    const userScope = userReadingStateScope("firebase-user_1");
    const claimed = await claimLegacyReadingState(userScope, legacy!.claimToken);
    expect(claimed).toEqual(pending);
    expect(dexieMock.records.has("primary")).toBe(false);
    expect(localStorage.getItem(LEGACY_PENDING_STATE_KEY)).toBeNull();
    expect(await loadReadingState(userScope)).toEqual(pending);
  });

  it("rejects a stale claim without touching legacy or scoped data", async () => {
    const original = stateAt(1);
    const changed = stateAt(2);
    const existingUser = stateAt(0);
    dexieMock.records.set("primary", { id: "primary", state: original });
    const legacy = await readLegacyReadingState();
    const userScope = userReadingStateScope("firebase-user_1");
    dexieMock.records.set(userScope, { id: userScope, state: existingUser });
    localStorage.setItem(
      LEGACY_PENDING_STATE_KEY,
      JSON.stringify(encodeCloudCurrent(changed)),
    );

    expect(await claimLegacyReadingState(userScope, legacy!.claimToken)).toBeUndefined();
    expect(dexieMock.records.get("primary")?.state).toEqual(original);
    expect(dexieMock.records.get(userScope)?.state).toEqual(existingUser);
    expect(localStorage.getItem(LEGACY_PENDING_STATE_KEY)).not.toBeNull();
  });

  it("can recover a valid legacy journal without deleting an invalid primary record", async () => {
    const pending = stateAt(1);
    dexieMock.records.set("primary", { id: "primary", state: { broken: true } });
    localStorage.setItem(
      LEGACY_PENDING_STATE_KEY,
      JSON.stringify(encodeCloudCurrent(pending)),
    );

    const legacy = await readLegacyReadingState();
    expect(legacy?.state).toEqual(pending);
    expect(dexieMock.records.get("primary")?.state).toEqual({ broken: true });
    expect(localStorage.getItem(LEGACY_PENDING_STATE_KEY)).not.toBeNull();
  });

  it("cannot claim legacy owner progress into the guest profile", async () => {
    dexieMock.records.set("primary", { id: "primary", state: stateAt(0) });
    const legacy = await readLegacyReadingState();
    await expect(
      claimLegacyReadingState(GUEST_READING_STATE_SCOPE as never, legacy!.claimToken),
    ).rejects.toThrow(/only be claimed by a user scope/);
    expect(dexieMock.records.has("primary")).toBe(true);
  });
});
