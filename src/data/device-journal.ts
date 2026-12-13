import type { ReadingState } from "../domain/state.js";
import { decodeCloudState, encodeCloudCurrent } from "./cloud-codec.js";

// This version belongs only to the local record. The reading revision can
// legitimately stay the same or decrease when restoring a cloud profile.
export interface DeviceWrite {
  readonly token: string;
  readonly parents: readonly (string | null)[];
  readonly claim: string | null;
}

export interface JournalEntry {
  readonly storage: Storage;
  readonly key: string;
  readonly storedValue: string;
}

export interface PendingWrite extends JournalEntry {
  readonly write: DeviceWrite;
  readonly state: ReadingState;
}

export function discardEntry(entry: JournalEntry | undefined): boolean {
  if (!entry) return false;
  try {
    if (entry.storage.getItem(entry.key) !== entry.storedValue) return false;
    entry.storage.removeItem(entry.key);
    return true;
  } catch {
    return false;
  }
}

export function stageWrite(
  storage: Storage | undefined,
  key: string,
  write: DeviceWrite,
  state: ReadingState,
): JournalEntry | undefined {
  if (!storage) return;
  try {
    const storedValue = JSON.stringify({ ...write, state: encodeCloudCurrent(state) });
    storage.setItem(key, storedValue);
    return { storage, key, storedValue };
  } catch {
    // Browser storage may be disabled or full. Still attempt IndexedDB.
    return;
  }
}

const token = /^[0-9a-f]{32}$/;
function isParent(value: unknown): boolean {
  return value === null || (typeof value === "string" &&
    (token.test(value) || /^legacy:\d+$/.test(value)));
}

function decodeEntry(entry: JournalEntry): PendingWrite | undefined {
  try {
    const data = JSON.parse(entry.storedValue) as Record<string, unknown>;
    if (typeof data.token !== "string" || !token.test(data.token) ||
        !Array.isArray(data.parents) || !data.parents.every(isParent) ||
        !(data.claim === null || (typeof data.claim === "string" && token.test(data.claim)))) {
      return;
    }
    const write = { token: data.token, parents: data.parents, claim: data.claim };
    return { ...entry, write, state: decodeCloudState(data.state) };
  } catch {
    return;
  }
}

// A different key per burst means two tabs cannot replace or clean up each
// other's uncommitted edits. A writer only needs *competing* sibling copies.
// Avoid reading or decoding its own profile on every chapter tap.
export function pendingWrites(
  storage: Storage | undefined,
  prefix: string,
  savingKey?: string,
): PendingWrite[] {
  if (!storage) return [];
  const keys: string[] = [];
  // Don't mutate the key list while scanning it. A partial read could turn
  // competing copies into one apparently unambiguous replay. Let Retry handle it.
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (key?.startsWith(prefix) && key !== savingKey) keys.push(key);
  }
  if (savingKey !== undefined && keys.length < 2) return [];
  const entries: PendingWrite[] = [];
  const invalid: JournalEntry[] = [];
  for (const key of keys) {
    const storedValue = storage.getItem(key);
    if (storedValue === null) continue;
    const entry = { storage, key, storedValue };
    const pending = decodeEntry(entry);
    if (pending) entries.push(pending);
    else invalid.push(entry);
  }
  invalid.forEach(discardEntry);
  return entries;
}

/** Only writes from the current local snapshot and setup attempt can compete. */
export function eligibleWrites(
  entries: readonly PendingWrite[],
  parent: string | null,
  claim: string | null,
): PendingWrite[] {
  return entries.filter(({ write }) => write.claim === claim && write.parents.includes(parent))
    .sort((left, right) => left.write.token.localeCompare(right.write.token));
}

export function distinctWrites(entries: readonly PendingWrite[]): readonly PendingWrite[] {
  if (entries.length < 2) return entries;
  const seen = new Set<string>();
  return entries.filter(({ state }) => {
    // Decoding normalizes property order and legacy representations.
    const value = JSON.stringify(state);
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}
