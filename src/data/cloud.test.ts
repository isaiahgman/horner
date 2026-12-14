import { beforeEach, describe, expect, it, vi } from "vitest";

// Exercise the production adapter with only the Firebase SDK boundary mocked.
// These tests must never initialize Firebase or contact a live account.
const auth = vi.hoisted(() => ({
  currentUser: { uid: "synthetic-reader", emailVerified: true, providerData: [{ providerId: "google.com" }] },
}));
const cache = vi.hoisted(() => ({
  memory: Symbol("memory-only"),
  initializeFirestore: vi.fn(),
}));
const sdk = vi.hoisted(() => ({
  signInWithPopup: vi.fn(),
  setCustomParameters: vi.fn(),
  getDocFromServer: vi.fn(),
  getDocsFromServer: vi.fn(),
  setDoc: vi.fn(),
  transactionGet: vi.fn(),
  transactionSet: vi.fn(),
}));
vi.mock("firebase/app", () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock("firebase/auth", () => ({
  GoogleAuthProvider: class { setCustomParameters = sdk.setCustomParameters; },
  getAuth: () => auth,
  onAuthStateChanged: vi.fn(),
  signInWithPopup: sdk.signInWithPopup,
  signOut: vi.fn(),
}));
vi.mock("firebase/firestore", () => ({
  ...sdk,
  doc: (_: unknown, ...path: string[]) => path.join("/"),
  collection: (_: unknown, ...path: string[]) => path.join("/"),
  initializeFirestore: cache.initializeFirestore,
  memoryLocalCache: () => cache.memory,
  serverTimestamp: () => "synthetic-server-timestamp",
  waitForPendingWrites: vi.fn(),
  runTransaction: async (_: unknown, callback: (transaction: unknown) => Promise<boolean>) =>
    callback({ get: sdk.transactionGet, set: sdk.transactionSet }),
}));

import { expectedLegacyState, legacyCurrent, legacySession } from "../../tests/legacy-cloud.js";
import { createInitialState, rolloverIfNeeded, setPlannedCompletion } from "../domain/state.js";
import { createCloudStateIfAbsent, loadCloudState, saveCloudState, signInToCloud } from "./cloud.js";
import { encodeCloudCurrent } from "./cloud-codec.js";
import { CloudDataError } from "./cloud-config.js";

const NOW = new Date("2026-10-02T12:00:00Z");
const USER_ID = "synthetic-reader";
const USER_PATH = `users/${USER_ID}`;

function snapshot(value: unknown) {
  return { exists: () => value !== undefined, data: () => value };
}

beforeEach(() => {
  auth.currentUser.uid = USER_ID;
  for (const mock of Object.values(sdk)) mock.mockReset();
});

describe("cloud document operations", () => {
  it("keeps Firestore's own cache in memory on shared devices", () => {
    expect(cache.initializeFirestore).toHaveBeenCalledExactlyOnceWith(
      expect.anything(), expect.objectContaining({ localCache: cache.memory }),
    );
  });

  it.each(["profile", "legacy history"])("rejects a late %s read after switching accounts", async (stage) => {
    sdk.getDocFromServer.mockImplementationOnce(async () => {
      if (stage === "profile") auth.currentUser.uid = "other";
      return snapshot(stage === "profile" ? undefined : legacyCurrent);
    });
    sdk.getDocsFromServer.mockImplementationOnce(async () => {
      auth.currentUser.uid = "other";
      return { docs: [snapshot(legacySession)] };
    });
    await expect(loadCloudState(USER_ID)).rejects.toThrow("reader changed");
    expect(sdk.getDocsFromServer).toHaveBeenCalledTimes(stage === "profile" ? 0 : 1);
  });

  it("asks the reader to choose an account at every explicit sign-in", async () => {
    const user = { uid: USER_ID };
    sdk.signInWithPopup.mockResolvedValue({ user });
    expect(await signInToCloud()).toEqual(user);
    expect(sdk.setCustomParameters).toHaveBeenCalledWith({ prompt: "select_account" });
  });

  it("does not send reads, creates or saves for another UID", async () => {
    const state = createInitialState(NOW);
    await expect(loadCloudState("other")).rejects.toThrow("reader changed");
    await expect(saveCloudState("other", state)).rejects.toThrow("reader changed");
    await expect(createCloudStateIfAbsent("other", state)).rejects.toThrow("reader changed");
    expect(sdk.getDocFromServer).not.toHaveBeenCalled();
    expect(sdk.setDoc).not.toHaveBeenCalled();
    expect(sdk.transactionGet).not.toHaveBeenCalled();
  });

  it("abandons a creation transaction if the reader changes during its read", async () => {
    sdk.transactionGet.mockImplementationOnce(() => {
      auth.currentUser.uid = "other";
      return snapshot(undefined);
    });
    await expect(createCloudStateIfAbsent(USER_ID, createInitialState(NOW))).rejects.toThrow("reader changed");
    expect(sdk.transactionSet).not.toHaveBeenCalled();
  });

  it.each([2, 3, 4])("loads schema %i with one read and no history query or writes", async (schemaVersion) => {
    const state = setPlannedCompletion(createInitialState(NOW), "gospels", 0, true);
    const current = encodeCloudCurrent(state);
    const { activeGoal, activeStartList, dailyGoal, activeCompletedCounts, ...shared } = current;
    const document = schemaVersion === 4
      ? { ...shared, activeCompletedCounts, activeGoal, activeStartList, dailyGoal }
      : schemaVersion === 3
        ? { ...shared, schemaVersion, activeCompletedCounts }
        : { ...shared, schemaVersion, activeCompletedMask: 1 };
    sdk.getDocFromServer.mockResolvedValue(snapshot(document));

    expect(await loadCloudState(USER_ID)).toEqual({ state, needsMigration: schemaVersion !== 4 });
    expect(sdk.getDocFromServer).toHaveBeenCalledExactlyOnceWith(USER_PATH);
    expect(sdk.getDocsFromServer).not.toHaveBeenCalled();
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it("returns an absent profile after one read without querying history or creating data", async () => {
    sdk.getDocFromServer.mockResolvedValue(snapshot(undefined));

    expect(await loadCloudState(USER_ID)).toBeUndefined();
    expect(sdk.getDocFromServer).toHaveBeenCalledExactlyOnceWith(USER_PATH);
    expect(sdk.getDocsFromServer).not.toHaveBeenCalled();
    expect(sdk.setDoc).not.toHaveBeenCalled();
    expect(sdk.transactionSet).not.toHaveBeenCalled();
  });

  it("loads legacy history once without changing the original cloud copy", async () => {
    sdk.getDocFromServer.mockResolvedValue(snapshot({ ...legacyCurrent, revision: 3 }));
    sdk.getDocsFromServer.mockResolvedValue({ docs: [snapshot(legacySession)] });

    expect(await loadCloudState(USER_ID)).toStrictEqual({ state: expectedLegacyState(), needsMigration: true });
    expect(sdk.getDocFromServer).toHaveBeenCalledExactlyOnceWith(USER_PATH);
    expect(sdk.getDocsFromServer).toHaveBeenCalledExactlyOnceWith(`${USER_PATH}/sessions`);
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it("rejects invalid current data without fallback history reads or replacement writes", async () => {
    sdk.getDocFromServer.mockResolvedValue(snapshot({ ...encodeCloudCurrent(createInitialState(NOW)), revision: -1 }));

    await expect(loadCloudState(USER_ID)).rejects.toBeInstanceOf(CloudDataError);
    expect(sdk.getDocFromServer).toHaveBeenCalledExactlyOnceWith(USER_PATH);
    expect(sdk.getDocsFromServer).not.toHaveBeenCalled();
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it("saves one complete recovery document with one write and no preparatory reads", async () => {
    const state = rolloverIfNeeded(
      setPlannedCompletion(createInitialState(NOW), "gospels", 0, true),
      new Date("2026-10-03T12:00:00Z"),
    );

    await saveCloudState(USER_ID, state);

    expect(sdk.setDoc).toHaveBeenCalledExactlyOnceWith(USER_PATH, {
      ...encodeCloudCurrent(state),
      updatedAt: "synthetic-server-timestamp",
    });
    expect(sdk.getDocFromServer).not.toHaveBeenCalled();
    expect(sdk.getDocsFromServer).not.toHaveBeenCalled();
    expect(sdk.transactionGet).not.toHaveBeenCalled();
  });

  it.each([false, true])("reads once per create transaction attempt when a profile exists: %s", async (exists) => {
    const state = createInitialState(NOW);
    sdk.transactionGet.mockResolvedValue(snapshot(exists ? encodeCloudCurrent(state) : undefined));

    expect(await createCloudStateIfAbsent(USER_ID, state)).toBe(!exists);
    expect(sdk.transactionGet).toHaveBeenCalledExactlyOnceWith(USER_PATH);
    if (exists) {
      expect(sdk.transactionSet).not.toHaveBeenCalled();
    } else {
      expect(sdk.transactionSet).toHaveBeenCalledExactlyOnceWith(USER_PATH, {
        ...encodeCloudCurrent(state),
        updatedAt: "synthetic-server-timestamp",
      });
    }
    expect(sdk.getDocFromServer).not.toHaveBeenCalled();
    expect(sdk.getDocsFromServer).not.toHaveBeenCalled();
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });

  it("propagates quota exhaustion without an adapter retry or fallback write", async () => {
    const quotaError = { code: "resource-exhausted" };
    sdk.getDocFromServer.mockRejectedValue(quotaError);

    await expect(loadCloudState(USER_ID)).rejects.toBe(quotaError);
    expect(sdk.getDocFromServer).toHaveBeenCalledExactlyOnceWith(USER_PATH);
    expect(sdk.getDocsFromServer).not.toHaveBeenCalled();
    expect(sdk.setDoc).not.toHaveBeenCalled();
  });
});
