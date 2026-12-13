import Dexie, { type EntityTable, type Transaction } from "dexie";

import { localStorageNamespace } from "../qa-preview.js";

import { normalizeReadingState } from "../domain/backup.js";
import {
  discardEntry, distinctWrites, eligibleWrites, pendingWrites, stageWrite,
  type DeviceWrite, type JournalEntry, type PendingWrite,
} from "./device-journal.js";
import { decodeCloudState, encodeCloudCurrent } from "./cloud-codec.js";
import {
  CURRENT_SCHEMA_VERSION,
  type ReadingState,
} from "../domain/state.js";

export const GUEST_READING_STATE_SCOPE = "guest" as const;
export type UserReadingStateScope = `user:${string}`;
export type ReadingStateScope =
  | typeof GUEST_READING_STATE_SCOPE
  | UserReadingStateScope;

const USER_SCOPE_PREFIX = "user:";
const FIREBASE_UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const WRITE_PREFIX = `${localStorageNamespace}horner-next-ten-pending-v6:`;
const PENDING_STATE_PREFIX = `${localStorageNamespace}horner-next-ten-pending-v5:`;
const COUNT_PENDING_STATE_PREFIX = `${localStorageNamespace}horner-next-ten-pending-v4:`;
const MASK_PENDING_STATE_PREFIX = `${localStorageNamespace}horner-next-ten-pending-v3:`;
const LEGACY_PENDING_STATE_KEY = `${localStorageNamespace}horner-next-ten-pending-v2`;
const LEGACY_STATE_ID = "primary";
const PENDING_GUEST_ADOPTION_PREFIX = "pending-guest-adoption:";
const PENDING_GUEST_ADOPTION_KIND = "pending-guest-adoption";
const EXPLICIT_SIGN_IN_INTENT_KEY = `${localStorageNamespace}horner-next-ten-explicit-sign-in-v1`;
export const EXPLICIT_SIGN_IN_INTENT_TTL_MS = 10 * 60 * 1_000;
const CLAIM_TOKEN_PATTERN = /^[0-9a-f]{32}$/;
const DATABASE_TIMEOUT_MS = 5_000;

type PendingGuestAdoptionId =
  `${typeof PENDING_GUEST_ADOPTION_PREFIX}${UserReadingStateScope}`;
type StoredStateId =
  | ReadingStateScope
  | typeof LEGACY_STATE_ID
  | PendingGuestAdoptionId
  | `recovered:${ReadingStateScope}:${string}`;

interface StoredState {
  readonly id: StoredStateId;
  readonly state: ReadingState;
  readonly writeToken?: string;
  readonly kind?: typeof PENDING_GUEST_ADOPTION_KIND;
  readonly claimToken?: string;
}

export interface LegacyReadingState {
  readonly state: ReadingState;
  /** Opaque proof that both legacy stores are unchanged when claimed. */
  readonly claimToken: string;
}

export interface PendingGuestAdoption {
  readonly state: ReadingState;
  /** Opaque concurrency token required to clear this exact candidate. */
  readonly claimToken: string;
}

export interface ExplicitSignInIntent {
  readonly token: string;
  readonly createdAt: number;
}

interface LegacySnapshot extends LegacyReadingState {
  readonly pendingStorage: Storage | undefined;
  readonly pendingValue: string | null | undefined;
}

// Dexie can reopen a newer database after VersionError and even recreate a
// missing table. A version bump alone therefore cannot isolate old writers.
// Move every key (including claims and adoptions) verbatim, then replace the
// old records with unsupported-version markers so an old app won't start a
// blank profile. All operations share one atomic IndexedDB upgrade transaction.
async function migrateProfiles(transaction: Transaction): Promise<void> {
  const previous = transaction.table<StoredState>("appState");
  const records = await previous.toArray();
  if (records.length) await transaction.table("appStateV3").bulkAdd(records);
  const ids = new Set(records.map(({ id }) => id));
  ids.add(GUEST_READING_STATE_SCOPE);
  await transaction.table("appState").bulkPut(
    Array.from(ids, (id) => ({ id, state: { version: CURRENT_SCHEMA_VERSION } })),
  );
}

class HornerDatabase extends Dexie {
  appStateV3!: EntityTable<StoredState, "id">;

  constructor() {
    super(`${localStorageNamespace}horner-next-ten`);
    this.version(1).stores({ appState: "id" });
    this.version(2).stores({ appState: "id" });
    this.version(3).stores({ appStateV3: "id" }).upgrade(migrateProfiles);
    this.on("populate", migrateProfiles);
  }
}

const database = new HornerDatabase();

function withTimeout<Value>(operation: Promise<Value>, description: string): Promise<Value> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(
      () => reject(new Error(`${description} timed out`)),
      DATABASE_TIMEOUT_MS,
    );
    void operation.then(
      (value) => {
        window.clearTimeout(timeout);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timeout);
        reject(error instanceof Error ? error : new Error(description));
      },
    );
  });
}

function assertFirebaseUid(uid: unknown): asserts uid is string {
  if (typeof uid !== "string" || !FIREBASE_UID_PATTERN.test(uid)) {
    throw new TypeError(
      "Firebase UID must contain 1 to 128 letters, numbers, underscores, or hyphens",
    );
  }
}

function userIdFromScope(scope: UserReadingStateScope): string {
  const uid = scope.slice(USER_SCOPE_PREFIX.length);
  assertFirebaseUid(uid);
  return uid;
}

function assertReadingStateScope(scope: unknown): asserts scope is ReadingStateScope {
  if (scope === GUEST_READING_STATE_SCOPE) return;
  if (typeof scope !== "string" || !scope.startsWith(USER_SCOPE_PREFIX)) {
    throw new TypeError("Reading-state scope must be guest or user:<Firebase uid>");
  }
  userIdFromScope(scope as UserReadingStateScope);
}

function assertUserReadingStateScope(
  scope: unknown,
): asserts scope is UserReadingStateScope {
  assertReadingStateScope(scope);
  if (scope === GUEST_READING_STATE_SCOPE) {
    throw new TypeError("Legacy owner progress can only be claimed by a user scope");
  }
}

export function userReadingStateScope(uid: string): UserReadingStateScope {
  assertFirebaseUid(uid);
  return `${USER_SCOPE_PREFIX}${uid}`;
}

function pendingGuestAdoptionId(
  scope: UserReadingStateScope,
): PendingGuestAdoptionId {
  assertUserReadingStateScope(scope);
  return `${PENDING_GUEST_ADOPTION_PREFIX}${scope}`;
}

function createClaimToken(): string {
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function assertClaimToken(claimToken: unknown): asserts claimToken is string {
  if (typeof claimToken !== "string" || !CLAIM_TOKEN_PATTERN.test(claimToken)) {
    throw new TypeError("A valid opaque token is required");
  }
}

function pendingStateKey(
  scope: ReadingStateScope,
  prefix = PENDING_STATE_PREFIX,
): string {
  assertReadingStateScope(scope);
  if (scope === GUEST_READING_STATE_SCOPE) {
    return `${prefix}guest`;
  }
  // A separate namespace segment prevents a user UID from ever colliding with
  // the guest journal, even if UID validation changes in the future.
  return `${prefix}uid:${encodeURIComponent(userIdFromScope(scope))}`;
}

function pendingStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function assertIntentTime(now: unknown): asserts now is number {
  if (!Number.isSafeInteger(now) || Number(now) < 0) {
    throw new TypeError("Explicit sign-in intent time must be a nonnegative integer");
  }
}

function decodeExplicitSignInIntent(value: string): ExplicitSignInIntent | undefined {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return undefined;
    }
    const record = parsed as Record<string, unknown>;
    if (
      Object.keys(record).length !== 2 ||
      typeof record.token !== "string" ||
      !CLAIM_TOKEN_PATTERN.test(record.token) ||
      !Number.isSafeInteger(record.createdAt) ||
      Number(record.createdAt) < 0
    ) {
      return undefined;
    }
    return { token: record.token, createdAt: Number(record.createdAt) };
  } catch {
    return undefined;
  }
}

interface ExplicitSignInIntentSnapshot {
  readonly intent: ExplicitSignInIntent;
  readonly storage: Storage;
  readonly storedValue: string;
}

function readExplicitSignInIntentSnapshot(
  now: number,
): ExplicitSignInIntentSnapshot | undefined {
  assertIntentTime(now);
  const storage = pendingStorage();
  if (!storage) return undefined;

  let storedValue: string | null;
  try {
    storedValue = storage.getItem(EXPLICIT_SIGN_IN_INTENT_KEY);
  } catch {
    return undefined;
  }
  if (storedValue === null) return undefined;

  const intent = decodeExplicitSignInIntent(storedValue);
  if (
    !intent ||
    intent.createdAt > now ||
    now - intent.createdAt >= EXPLICIT_SIGN_IN_INTENT_TTL_MS
  ) {
    discardEntry({ storage, key: EXPLICIT_SIGN_IN_INTENT_KEY, storedValue });
    return undefined;
  }
  return { intent, storage, storedValue };
}

/**
 * Stages short-lived metadata indicating that Google sign-in was explicitly
 * requested. localStorage makes this synchronously visible to another tab.
 */
export function stageExplicitSignInIntent(
  now: number = Date.now(),
): ExplicitSignInIntent | undefined {
  assertIntentTime(now);
  const storage = pendingStorage();
  if (!storage) return undefined;
  const intent: ExplicitSignInIntent = {
    token: createClaimToken(),
    createdAt: now,
  };
  try {
    storage.setItem(EXPLICIT_SIGN_IN_INTENT_KEY, JSON.stringify(intent));
    return intent;
  } catch {
    return undefined;
  }
}

/** Returns the current unexpired explicit-sign-in intent without consuming it. */
export function readExplicitSignInIntent(
  now: number = Date.now(),
): ExplicitSignInIntent | undefined {
  return readExplicitSignInIntentSnapshot(now)?.intent;
}

/** Clears only the currently stored intent whose opaque token still matches. */
export function clearExplicitSignInIntent(expectedToken: string): boolean {
  assertClaimToken(expectedToken);
  const snapshot = readExplicitSignInIntentSnapshot(Date.now());
  if (!snapshot || snapshot.intent.token !== expectedToken) return false;
  return discardEntry({ ...snapshot, key: EXPLICIT_SIGN_IN_INTENT_KEY });
}

function decodePendingValue(value: string | null | undefined): ReadingState | undefined {
  if (value === null || value === undefined) return undefined;
  try {
    return decodeCloudState(JSON.parse(value) as unknown);
  } catch {
    return undefined;
  }
}

interface PendingStateSnapshot {
  readonly key: string;
  readonly domainVersion: number;
  readonly state: ReadingState;
  readonly storage: Storage;
  readonly storedValue: string;
}

function readPendingStateSnapshot(
  scope: ReadingStateScope,
  storage: Storage,
  prefix: string,
  domainVersion: number,
): PendingStateSnapshot | undefined {
  const key = pendingStateKey(scope, prefix);
  let storedValue: string | null;
  try {
    storedValue = storage.getItem(key);
  } catch {
    return undefined;
  }
  if (storedValue === null) return undefined;

  const state = decodePendingValue(storedValue);
  if (!state) {
    discardEntry({ storage, key, storedValue });
    return undefined;
  }
  return { key, domainVersion, state, storage, storedValue };
}

function readPendingStateSnapshots(scope: ReadingStateScope): PendingStateSnapshot[] {
  const storage = pendingStorage();
  if (!storage) return [];
  return [
    readPendingStateSnapshot(scope, storage, MASK_PENDING_STATE_PREFIX, 1),
    readPendingStateSnapshot(scope, storage, COUNT_PENDING_STATE_PREFIX, 2),
    readPendingStateSnapshot(scope, storage, PENDING_STATE_PREFIX, CURRENT_SCHEMA_VERSION),
  ].filter((snapshot): snapshot is PendingStateSnapshot => snapshot !== undefined);
}

function latestPendingState(
  snapshots: readonly PendingStateSnapshot[],
): PendingStateSnapshot | undefined {
  // Revision remains authoritative across journal formats. On an equal
  // revision, prefer the format that preserves the most plan information.
  return snapshots.reduce<PendingStateSnapshot | undefined>((latest, snapshot) => {
    if (!latest || snapshot.state.revision > latest.state.revision) return snapshot;
    if (
      snapshot.state.revision === latest.state.revision &&
      snapshot.domainVersion > latest.domainVersion
    ) return snapshot;
    return latest;
  }, undefined);
}

function stagePendingState(
  scope: ReadingStateScope,
  state: ReadingState,
): PendingStateSnapshot | undefined {
  const storage = pendingStorage();
  if (!storage) return undefined;
  const key = pendingStateKey(scope);
  try {
    const storedValue = JSON.stringify(encodeCloudCurrent(state));
    storage.setItem(key, storedValue);
    return { key, domainVersion: CURRENT_SCHEMA_VERSION, state, storage, storedValue };
  } catch {
    // The compact journal stays under 850 kB by design, but a browser may
    // still disable synchronous storage. The IndexedDB write continues.
    return undefined;
  }
}

export class DeviceConflictError extends Error {
  constructor() {
    super("Device progress changed");
  }
}

interface LocalVersion {
  readonly scope: ReadingStateScope;
  readonly token: string | null;
  readonly pending?: {
    readonly write: DeviceWrite;
    readonly entry: JournalEntry | undefined;
  };
}

// Associate a version with the exact immutable snapshot App opened. Keeping
// this out of ReadingState prevents it leaking into backups or cloud writes.
// A per-scope global "latest" would silently authorize older async callbacks.
const versions = new WeakMap<ReadingState, LocalVersion>();

function recordToken(record: StoredState | undefined): string | null {
  if (!record) return null;
  return record.writeToken ?? `legacy:${record.state.revision ?? 0}`;
}

function journalPrefix(scope: ReadingStateScope): string {
  return pendingStateKey(scope, WRITE_PREFIX) + ":";
}

async function activeClaim(scope: ReadingStateScope): Promise<string | null> {
  if (scope === GUEST_READING_STATE_SCOPE) return null;
  const record = await database.appStateV3.get(pendingGuestAdoptionId(scope));
  if (!record) return null;
  if (record.kind !== PENDING_GUEST_ADOPTION_KIND) throw new Error("Invalid adoption marker");
  assertClaimToken(record.claimToken);
  return record.claimToken;
}

export interface RecoveredCopy {
  readonly token: string;
  readonly state: ReadingState;
}

/** No transaction stays open while the reader compares or downloads copies. */
export class DeviceRecoveryRequired extends Error {
  constructor(
    readonly copies: readonly ReadingState[],
    readonly choose: (index: number) => Promise<void>,
  ) {
    super("Several interrupted edits need review");
  }
}

function recoveredPrefix(scope: ReadingStateScope): `recovered:${ReadingStateScope}:` {
  assertReadingStateScope(scope);
  return `recovered:${scope}:`;
}

async function archiveCopies(scope: ReadingStateScope, copies: readonly PendingWrite[]) {
  // Stable IDs make another open, a retry, or interrupted cleanup idempotent.
  for (const { state, write } of copies) {
    const id = `${recoveredPrefix(scope)}${write.token}` as const;
    if (!await database.appStateV3.get(id)) await database.appStateV3.put({ id, state });
  }
}

export async function readRecoveredCopies(scope: ReadingStateScope): Promise<RecoveredCopy[]> {
  const prefix = recoveredPrefix(scope);
  return database.transaction("r", database.appStateV3, async () => {
    if (await activeClaim(scope)) return [];
    const records = await database.appStateV3.where("id").startsWith(prefix).toArray();
    return records.map(({ id, state }) => ({
      token: id.slice(prefix.length),
      state: normalizeReadingState(state),
    }));
  });
}

export async function deleteRecoveredCopy(scope: ReadingStateScope, token: string): Promise<void> {
  assertClaimToken(token);
  await database.appStateV3.delete(`${recoveredPrefix(scope)}${token}`);
}

function recoveryChoice(
  scope: ReadingStateScope,
  parent: string | null,
  presented: readonly PendingWrite[],
  copies: readonly PendingWrite[],
): DeviceRecoveryRequired {
  return new DeviceRecoveryRequired(copies.map(({ state }) => state), async (index) => {
    if (!Number.isInteger(index) || !copies[index]) throw new RangeError("Invalid reading copy");
    await database.transaction("rw", database.appStateV3, async () => {
      const stored = await database.appStateV3.get(scope);
      if (recordToken(stored) !== parent || await activeClaim(scope)) throw new DeviceConflictError();
      // A burst can replace a value under the same key. Recheck the entire
      // eligible set, including duplicate copies, before accepting an index.
      const storage = pendingStorage();
      if (!storage) throw new Error("Device journal is unavailable");
      const current = eligibleWrites(pendingWrites(storage, journalPrefix(scope)), parent, null);
      if (current.length !== presented.length || current.some((entry, i) =>
        entry.key !== presented[i]?.key || entry.storedValue !== presented[i]?.storedValue
      )) throw new DeviceConflictError();

      const verified = distinctWrites(current);
      const chosen = verified[index];
      if (!chosen) throw new DeviceConflictError();
      // Both the selected and unselected versions survive any later rollover
      // or cloud reconciliation. Failed commits leave every journal intact.
      await archiveCopies(scope, verified);
      await database.appStateV3.put({ id: scope, state: chosen.state, writeToken: createClaimToken() });
    });
    presented.forEach(discardEntry);
  });
}

export async function loadReadingState(
  scope: ReadingStateScope,
): Promise<ReadingState | undefined> {
  assertReadingStateScope(scope);
  let recovery: ReadingState | undefined;
  let choice: DeviceRecoveryRequired | undefined;
  const cleanup: JournalEntry[] = [];
  try {
    const result = await withTimeout(
      database.transaction("rw", database.appStateV3, async () => {
        const stored = await database.appStateV3.get(scope);
        const version = stored ? stored.state?.version : 0;
        if (stored && (!Number.isInteger(version) || version < 1 || version > CURRENT_SCHEMA_VERSION)) {
          throw new Error("Unsupported device progress version");
        }
        const legacy = readPendingStateSnapshots(scope);
        const entries = pendingWrites(pendingStorage(), journalPrefix(scope));
        cleanup.push(...legacy, ...entries);
        const claim = entries.length ? await activeClaim(scope) : null;
        const parent = recordToken(stored);
        const eligible = eligibleWrites(entries, parent, claim);
        const copies = distinctWrites(eligible);
        if (copies.length > 1) {
          if (!claim) choice = recoveryChoice(scope, parent, eligible, copies);
          // Preserve the copies before showing a choice. A live tab may change
          // the durable parent while the reader is deciding. Provisional
          // accounts must finish their server check before exposing any data.
          await archiveCopies(scope, copies);
          if (choice) return;
          return stored && { state: normalizeReadingState(stored.state), token: parent };
        }
        const pending = copies[0];
        // Old journals carry no proof of their parent. They can migrate
        // unversioned records but cannot supersede a guarded commit.
        const old = !stored?.writeToken && latestPendingState(
          legacy.filter((snapshot) => snapshot.domainVersion >= version),
        );
        let state: ReadingState | undefined;
        try {
          if (stored) state = normalizeReadingState(stored.state);
        } catch (error) {
          if (!old && !pending) throw error;
        }
        if (!pending && !old && !state) return;
        const restore = pending ?? (old && (!state || old.state.revision >= state.revision)
          ? old : undefined);
        if (!restore && version === CURRENT_SCHEMA_VERSION) {
          return state && { state, token: parent };
        }
        const next = restore?.state ?? state;
        if (!next) return;
        if (!restore) {
          const migration = stagePendingState(scope, next);
          if (migration) cleanup.push(migration);
        }
        const write = pending?.write ?? { token: createClaimToken(), parents: [parent], claim };
        // Even a successful put can abort at commit. Keep the original
        // ancestry and key available for the next edit or retry until then.
        recovery = next;
        versions.set(next, { scope, token: write.token, pending: { write, entry: pending } });
        await database.appStateV3.put({ id: scope, state: next, writeToken: write.token });
        return { state: next, token: write.token };
      }),
      "Opening device storage",
    );
    // Throw outside the transaction so the archives commit, but leave the
    // original journals available until the reader has chosen.
    if (choice) throw choice;
    cleanup.forEach(discardEntry);
    if (result) versions.set(result.state, { scope, token: result.token });
    return result?.state;
  } catch (error) {
    // Only expose a journal after checking its parent. If the record could
    // not be read, leave all formats alone until Retry.
    if (recovery) return recovery;
    // Even if storage is full the originals are still downloadable. Choosing
    // a copy will retry archiving atomically with the profile write.
    throw choice ?? error;
  }
}

/** A second tab can still be on Welcome after another tab has begun reading. */
export async function createGuestIfAbsent(initial: ReadingState): Promise<boolean> {
  const id = GUEST_READING_STATE_SCOPE;
  const token = createClaimToken();
  const created = await withTimeout(
    database.transaction("rw", database.appStateV3, async () => {
      if (await database.appStateV3.get(id) || readPendingStateSnapshots(id).length ||
          pendingWrites(pendingStorage(), journalPrefix(id)).length) return false;
      await database.appStateV3.put({ id, state: initial, writeToken: token });
      return true;
    }),
    "Starting guest reading",
  );
  if (created) versions.set(initial, { scope: id, token });
  return created;
}

export function saveReadingState(
  scope: ReadingStateScope,
  state: ReadingState,
  previous: ReadingState | undefined,
): Promise<void> {
  return writeProfile(scope, state, previous, "save");
}

export function replaceReadingState(
  scope: ReadingStateScope,
  state: ReadingState,
  previous: ReadingState | undefined,
  claim?: string,
): Promise<void> {
  return writeProfile(scope, state, previous, "reconcile", claim);
}

/** Import/reset never enter the journal and wait for the actual commit. */
export function commitReadingReplacement(
  scope: ReadingStateScope,
  state: ReadingState,
  previous: ReadingState,
): Promise<void> {
  return writeProfile(scope, state, previous, "commit");
}

async function writeProfile(
  scope: ReadingStateScope,
  state: ReadingState,
  previous: ReadingState | undefined,
  mode: "save" | "reconcile" | "commit",
  claim: string | null = null,
): Promise<void> {
  assertReadingStateScope(scope);
  const base = previous && versions.get(previous);
  if (base && base.scope !== scope) throw new DeviceConflictError();
  // A pending adoption lives in the marker until the first server check.
  if (previous && !base && !claim) throw new DeviceConflictError();
  const prior = base?.pending;
  const unchanged = state === previous && base && !prior && !claim && mode === "reconcile";
  const token = unchanged ? base.token : createClaimToken();
  if (!token) throw new DeviceConflictError();

  // Rapid taps can precede the first commit. Any prefix of this exact
  // sequence can be durable on reload, never a different tab's sibling edit.
  const parents = [...(prior?.write.parents ?? []), base?.token ?? null];
  const write = { token, parents, claim };
  const key = prior?.entry?.key ?? journalPrefix(scope) + token;
  const entry = mode === "commit" || unchanged ? undefined :
    stageWrite(pendingStorage(), key, write, state);
  if (mode !== "commit" && !unchanged) {
    versions.set(state, { scope, token, pending: { write, entry } });
  }
  let archived: PendingWrite[] = [];
  const operation = database.transaction("rw", database.appStateV3, async () => {
    const stored = await database.appStateV3.get(scope);
    if (await activeClaim(scope) !== claim) throw new DeviceConflictError();
    if (stored?.writeToken === token) return; // Already recovered by another tab.
    const parent = recordToken(stored);
    if (!parents.includes(parent)) throw new DeviceConflictError();
    if (mode !== "commit" && !unchanged && !claim && stored) {
      // A third tab can advance the parent before either interrupted edit
      // opens a chooser. Archive both with the winning save or cloud refresh.
      // Never promote an old branch or resurrect one after reset/import.
      const others = pendingWrites(pendingStorage(), journalPrefix(scope), key);
      const siblings = eligibleWrites(others, parent, null);
      const copies = distinctWrites(siblings);
      if (copies.length > 1) {
        await archiveCopies(scope, copies);
        archived = siblings;
      }
    }
    if (!unchanged) await database.appStateV3.put({ id: scope, state, writeToken: token });
  });
  try {
    if (mode === "commit") await operation;
    else await withTimeout(operation, mode === "save" ? "Saving device progress" : "Replacing device progress");
  } catch (error) {
    if (error instanceof DeviceConflictError) discardEntry(entry);
    throw error;
  }
  versions.set(state, { scope, token });
  archived.forEach(discardEntry);
  discardEntry(entry);
  discardEntry(prior?.entry);
}

/**
 * Durably records guest progress that an explicitly signed-in account may
 * adopt after cloud reconciliation confirms the account has no prior state.
 * This record is separate from both profiles and is never returned by
 * loadReadingState.
 */
export async function stagePendingGuestAdoption(
  scope: UserReadingStateScope,
  state: ReadingState,
): Promise<PendingGuestAdoption> {
  const id = pendingGuestAdoptionId(scope);
  const candidate: PendingGuestAdoption = {
    state: normalizeReadingState(state),
    claimToken: createClaimToken(),
  };
  await withTimeout(
    database.transaction("rw", database.appStateV3, async () => {
      if (await database.appStateV3.get(scope) || await database.appStateV3.get(id)) {
        throw new DeviceConflictError();
      }
      await database.appStateV3.put({
        id,
        state: candidate.state,
        kind: PENDING_GUEST_ADOPTION_KIND,
        claimToken: candidate.claimToken,
      });
    }),
    "Saving pending guest adoption",
  );
  return candidate;
}

/** Reads a previously staged guest-adoption candidate without consuming it. */
export async function readPendingGuestAdoption(
  scope: UserReadingStateScope,
): Promise<PendingGuestAdoption | undefined> {
  const stored = await withTimeout(
    database.appStateV3.get(pendingGuestAdoptionId(scope)),
    "Opening pending guest adoption",
  );
  if (!stored) return undefined;
  if (
    stored.kind !== PENDING_GUEST_ADOPTION_KIND ||
    stored.claimToken === undefined
  ) {
    throw new Error("Pending guest adoption is invalid");
  }
  assertClaimToken(stored.claimToken);
  return {
    state: normalizeReadingState(stored.state),
    claimToken: stored.claimToken,
  };
}

/**
 * Clears only the candidate identified by the expected token. Returns false
 * when there is no candidate or a newer staging operation replaced it.
 */
export async function clearPendingGuestAdoption(
  scope: UserReadingStateScope,
  expectedClaimToken: string,
): Promise<boolean> {
  const id = pendingGuestAdoptionId(scope);
  assertClaimToken(expectedClaimToken);
  let cleared = false;
  await withTimeout(
    database.transaction("rw", database.appStateV3, async () => {
      const stored = await database.appStateV3.get(id);
      if (!stored || stored.claimToken !== expectedClaimToken) return;
      if (stored.kind !== PENDING_GUEST_ADOPTION_KIND) {
        throw new Error("Pending guest adoption is invalid");
      }
      await database.appStateV3.delete(id);
      cleared = true;
    }),
    "Clearing pending guest adoption",
  );
  return cleared;
}

function readLegacyPendingValue(): {
  readonly storage: Storage | undefined;
  readonly value: string | null | undefined;
} {
  const storage = pendingStorage();
  if (!storage) return { storage: undefined, value: undefined };
  try {
    return { storage, value: storage.getItem(LEGACY_PENDING_STATE_KEY) };
  } catch {
    return { storage: undefined, value: undefined };
  }
}

function legacyClaimToken(
  stored: StoredState | undefined,
  pendingValue: string | null | undefined,
): string {
  return JSON.stringify([
    pendingValue === undefined ? { unavailable: true } : pendingValue,
    stored === undefined ? null : stored.state,
  ]);
}

async function readLegacySnapshot(): Promise<LegacySnapshot | undefined> {
  const pending = readLegacyPendingValue();
  const stored = await withTimeout(
    database.appStateV3.get(LEGACY_STATE_ID),
    "Opening legacy device storage",
  );
  const pendingState = decodePendingValue(pending.value);
  let storedState: ReadingState | undefined;
  try {
    storedState = stored ? normalizeReadingState(stored.state) : undefined;
  } catch (error) {
    // Preserve the old IndexedDB record, but still allow its valid write-ahead
    // journal to be inspected and claimed as the recoverable copy.
    if (!pendingState) throw error;
  }
  const state =
    pendingState && (!storedState || pendingState.revision >= storedState.revision)
      ? pendingState
      : storedState;
  if (!state) return undefined;

  return {
    state,
    claimToken: legacyClaimToken(stored, pending.value),
    pendingStorage: pending.storage,
    pendingValue: pending.value,
  };
}

/**
 * Reads the pre-profile device state without modifying either legacy store.
 * The caller must decide that the signed-in account is the legacy owner before
 * passing the returned token to claimLegacyReadingState.
 */
export async function readLegacyReadingState(): Promise<LegacyReadingState | undefined> {
  const snapshot = await readLegacySnapshot();
  return snapshot
    ? { state: snapshot.state, claimToken: snapshot.claimToken }
    : undefined;
}

/**
 * Moves an unchanged legacy snapshot into a user profile. A stale claim token
 * is rejected without changing or removing any legacy data.
 */
export async function claimLegacyReadingState(
  scope: UserReadingStateScope,
  claimToken: string,
): Promise<ReadingState | undefined> {
  assertUserReadingStateScope(scope);
  if (typeof claimToken !== "string" || claimToken.length === 0) {
    throw new TypeError("A legacy claim token is required");
  }

  const snapshot = await readLegacySnapshot();
  if (!snapshot || snapshot.claimToken !== claimToken) return undefined;

  let claimed = false;
  const writeToken = createClaimToken();
  await withTimeout(
    database.transaction("rw", database.appStateV3, async () => {
      const stored = await database.appStateV3.get(LEGACY_STATE_ID);
      const pending = readLegacyPendingValue();
      if (legacyClaimToken(stored, pending.value) !== claimToken) return;

      if (await database.appStateV3.get(scope) || await activeClaim(scope)) return;
      await database.appStateV3.put({ id: scope, state: snapshot.state, writeToken });
      await database.appStateV3.delete(LEGACY_STATE_ID);
      claimed = true;
    }),
    "Claiming legacy device progress",
  );

  if (!claimed) return undefined;
  versions.set(snapshot.state, { scope, token: writeToken });

  // localStorage cannot join the IndexedDB transaction. Remove only the exact
  // legacy journal that contributed to this claim, and only after the scoped
  // IndexedDB copy is durable.
  if (snapshot.pendingStorage && snapshot.pendingValue !== undefined) {
    try {
      if (
        snapshot.pendingStorage.getItem(LEGACY_PENDING_STATE_KEY) ===
        snapshot.pendingValue
      ) {
        snapshot.pendingStorage.removeItem(LEGACY_PENDING_STATE_KEY);
      }
    } catch {
      // The migrated scoped copy is durable. A retained legacy journal can be
      // safely reconsidered on a future launch instead of being deleted blind.
    }
  }
  return snapshot.state;
}
