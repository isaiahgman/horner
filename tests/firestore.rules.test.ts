import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  collectionGroup,
  documentId,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  decodeCloudState,
  encodeCloudCurrent,
  MAX_CLOUD_HISTORY_SESSIONS,
} from "../src/data/cloud-codec.js";
import { LIST_IDS, READING_LIST_BY_ID } from "../src/domain/lists.js";

const PROJECT_ID = "demo-horner";
const emulatorAddress = process.env.FIRESTORE_EMULATOR_HOST;

let testEnvironment: RulesTestEnvironment;

function googleUserClaims(emailVerified = true) {
  return {
    email: "reader@example.com",
    email_verified: emailVerified,
    firebase: { sign_in_provider: "google.com" },
  };
}

function validVersion3Document(revision = 1, preferredBibleUrl: string | null = null) {
  return {
    schemaVersion: 3,
    revision,
    cursorIndexes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    activeReadingDate: "2026-08-06",
    activeCompletedCounts: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    rolloverHour: 4,
    preferredBibleUrl,
    history: [],
    updatedAt: serverTimestamp(),
  };
}

function validDocument(revision = 1, preferredBibleUrl: string | null = null) {
  return {
    ...validVersion3Document(revision, preferredBibleUrl),
    schemaVersion: 4,
    dailyGoal: 10,
    activeGoal: 10,
    activeStartList: 0,
  };
}

function validVersion2Document(
  revision = 1,
  preferredBibleUrl: string | null = null,
) {
  return {
    schemaVersion: 2,
    revision,
    cursorIndexes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    activeReadingDate: "2026-08-06",
    activeCompletedMask: 0,
    rolloverHour: 4,
    preferredBibleUrl,
    history: [],
    updatedAt: serverTimestamp(),
  };
}

function databaseFor(
  userId: string,
  claims: Record<string, unknown> = googleUserClaims(),
) {
  return testEnvironment.authenticatedContext(userId, claims).firestore();
}

describe.skipIf(!emulatorAddress)("Firestore security rules", () => {
  beforeAll(async () => {
    const [host, portText] = emulatorAddress!.split(":");
    const port = Number(portText);
    if (!host || !Number.isInteger(port)) {
      throw new Error("FIRESTORE_EMULATOR_HOST must contain host:port");
    }

    testEnvironment = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host,
        port,
        rules: await readFile(
          fileURLToPath(new URL("../firestore.rules", import.meta.url)),
          "utf8",
        ),
      },
    });
  });

  beforeEach(async () => {
    await testEnvironment.clearFirestore();
  });

  afterAll(async () => {
    await testEnvironment.cleanup();
  });

  it("allows a verified Google user to create and read only their document", async () => {
    const ownerDatabase = databaseFor("reader-a");
    const ownerDocument = doc(ownerDatabase, "users", "reader-a");

    await assertSucceeds(
      setDoc(ownerDocument, validDocument(1, "HTTPS://example.com/read")),
    );
    await assertSucceeds(getDoc(ownerDocument));

    const otherDatabase = databaseFor("reader-b");
    await assertFails(getDoc(doc(otherDatabase, "users", "reader-a")));
    await assertFails(getDocs(collection(otherDatabase, "users")));
    await assertFails(
      setDoc(doc(otherDatabase, "users", "reader-c"), validDocument()),
    );
    await assertSucceeds(
      setDoc(doc(otherDatabase, "users", "reader-b"), validDocument()),
    );
  });

  it("denies even owner-filtered user enumeration and cross-account batch writes", async () => {
    const a = databaseFor("reader-a");
    const b = databaseFor("reader-b");
    const own = doc(a, "users", "reader-a");
    const other = doc(b, "users", "reader-b");
    await assertSucceeds(setDoc(own, validDocument()));
    await assertSucceeds(setDoc(other, { ...validDocument(), dailyGoal: 7 }));
    await assertFails(getDocs(query(collection(a, "users"), where(documentId(), "==", "reader-a"))));
    await assertFails(getDocs(collectionGroup(a, "sessions")));
    const batch = writeBatch(a);
    batch.set(own, validDocument(2));
    batch.set(doc(a, "users", "reader-b"), validDocument(2));
    await assertFails(batch.commit());
    expect((await getDoc(own)).data()?.revision).toBe(1);
    expect((await getDoc(other)).data()?.dailyGoal).toBe(7);
    await assertFails(updateDoc(doc(b, "users", "reader-a"), {
      revision: 2, dailyGoal: 30, updatedAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(a, "users", "reader-a", "other", "item"), { value: 1 }));
  });

  it("denies unauthenticated, unverified, and non-Google access", async () => {
    const targetPath = ["users", "reader-a"] as const;
    const anonymousDatabase = testEnvironment.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anonymousDatabase, ...targetPath)));

    const unverifiedDatabase = databaseFor("reader-a", googleUserClaims(false));
    await assertFails(
      setDoc(doc(unverifiedDatabase, ...targetPath), validDocument()),
    );

    const passwordDatabase = databaseFor("reader-a", {
      email: "reader@example.com",
      email_verified: true,
      firebase: { sign_in_provider: "password" },
    });
    await assertFails(
      setDoc(doc(passwordDatabase, ...targetPath), validDocument()),
    );
  });

  it.each([
    { name: "an anonymous client", userId: null, claims: {} },
    {
      name: "an unverified Google owner",
      userId: "reader-a",
      claims: googleUserClaims(false),
    },
    {
      name: "a verified password owner",
      userId: "reader-a",
      claims: {
        email: "reader@example.com",
        email_verified: true,
        firebase: { sign_in_provider: "password" },
      },
    },
    {
      name: "a different verified Google user",
      userId: "reader-b",
      claims: googleUserClaims(),
    },
  ])("denies $name access to existing recovery data", async ({ userId, claims }) => {
    // Exercise populated recovery paths without depending on a denied
    // client being able to create its own backup or legacy history fixture.
    await testEnvironment.withSecurityRulesDisabled(async (context) => {
      const database = context.firestore();
      await setDoc(doc(database, "users", "reader-a"), validDocument());
      await setDoc(doc(database, "users", "reader-a", "sessions", "2026-08-05"), {
        schemaVersion: 1,
      });
    });

    const database = userId === null
      ? testEnvironment.unauthenticatedContext().firestore()
      : databaseFor(userId, claims);

    const profile = doc(database, "users", "reader-a");
    await assertFails(getDoc(profile));
    // Use a valid newer revision so the ownership check is the only reason
    // for rejection. Repeating revision 1 would fail even for the owner.
    await assertFails(setDoc(profile, validDocument(2)));
    await assertFails(deleteDoc(profile));
    await assertFails(
      getDoc(doc(database, "users", "reader-a", "sessions", "2026-08-05")),
    );
    await assertFails(getDocs(collection(database, "users", "reader-a", "sessions")));
  });

  it("accepts only strictly newer safe revisions and never permits deletes", async () => {
    const ownerDatabase = databaseFor("reader-a");
    const ownerDocument = doc(ownerDatabase, "users", "reader-a");
    await assertSucceeds(setDoc(ownerDocument, validDocument(4)));

    await assertFails(setDoc(ownerDocument, validDocument(4)));
    await assertFails(setDoc(ownerDocument, validDocument(3)));
    await assertSucceeds(setDoc(ownerDocument, validDocument(5)));
    await assertFails(
      setDoc(ownerDocument, validDocument(9_007_199_254_740_992)),
    );
    await assertFails(deleteDoc(ownerDocument));
  });

  it("allows a same-revision v2-to-v4 migration and rejects every downgrade", async () => {
    const ownerDatabase = databaseFor("reader-a");
    const ownerDocument = doc(ownerDatabase, "users", "reader-a");

    await assertSucceeds(setDoc(ownerDocument, validVersion2Document(4)));
    await assertFails(setDoc(ownerDocument, validVersion2Document(4)));
    const previous = {
      ...validVersion2Document(5), activeCompletedMask: 513,
      history: ["2026-08-05|0,0,0,0,0,0,0,0,0,0|0"],
    };
    await assertSucceeds(setDoc(ownerDocument, previous));
    const migrated = encodeCloudCurrent(decodeCloudState(previous));
    await assertFails(setDoc(ownerDocument, { ...validDocument(5), history: migrated.history }));
    await assertFails(setDoc(ownerDocument, { ...migrated, history: [], updatedAt: serverTimestamp() }));
    await assertSucceeds(setDoc(ownerDocument, {
      ...migrated,
      updatedAt: serverTimestamp(),
    }));
    const restored = await assertSucceeds(getDoc(ownerDocument));
    expect(restored.data()?.activeCompletedCounts).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    await assertFails(setDoc(ownerDocument, validDocument(5)));
    await assertFails(setDoc(ownerDocument, validVersion2Document(6)));
    await assertFails(setDoc(ownerDocument, validVersion3Document(6)));
    await assertSucceeds(setDoc(ownerDocument, validDocument(6)));
  });

  it("supports v1 recovery with a missing revision and immutable legacy history", async () => {
    const legacy = { ...validVersion2Document(0), schemaVersion: 1 };
    const { revision: _revision, history: _history, ...document } = legacy;
    await testEnvironment.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), "users", "reader-a"), document);
    });
    const owner = doc(databaseFor("reader-a"), "users", "reader-a");
    await assertSucceeds(setDoc(owner, validDocument(0)));
    await assertFails(setDoc(owner, document));
  });

  it("only permits unchanged same-revision v3 upgrades and then requires newer v4 writes", async () => {
    const owner = doc(databaseFor("reader-a"), "users", "reader-a");
    const previous = {
      ...validVersion3Document(5), activeCompletedCounts: [3, ...Array(9).fill(0)],
      history: ["2026-08-05|0,0,0,0,0,0,0,0,0,0|00000000000000000000"],
    };
    await assertSucceeds(setDoc(owner, validVersion2Document(4)));
    await assertSucceeds(setDoc(owner, validVersion3Document(4)));
    await assertFails(setDoc(owner, validVersion2Document(5)));
    await assertSucceeds(setDoc(owner, previous));
    const migrated = { ...encodeCloudCurrent(decodeCloudState(previous)), updatedAt: serverTimestamp() };
    for (const change of [
      { revision: 4 }, { activeGoal: 30 }, { dailyGoal: 3 }, { activeStartList: 2 },
      { cursorIndexes: [1, ...Array(9).fill(0)] }, { history: [] }, { rolloverHour: 8 },
      { activeCompletedCounts: Array(10).fill(0) }, { activeReadingDate: "2026-08-08" },
    ]) {
      await assertFails(setDoc(owner, { ...migrated, ...change }));
    }
    await assertSucceeds(setDoc(owner, migrated));
    await assertFails(setDoc(owner, migrated));
    await assertFails(setDoc(owner, validVersion3Document(6)));
    await assertSucceeds(setDoc(owner, { ...migrated, revision: 6, dailyGoal: 3 }));
  });

  it.each(["activeGoal", "dailyGoal"])("limits %s to 1–30 on creation and update", async (field) => {
    const owner = doc(databaseFor("reader-a"), "users", "reader-a");
    for (const goal of [0, 31, 100]) {
      await assertFails(setDoc(owner, { ...validDocument(), [field]: goal }));
    }
    await assertSucceeds(setDoc(owner, { ...validDocument(), [field]: 1 }));
    for (const goal of [0, 31, 100]) {
      await assertFails(updateDoc(owner, { revision: 2, [field]: goal, updatedAt: serverTimestamp() }));
    }
    await assertSucceeds(updateDoc(owner, { revision: 2, [field]: 30, updatedAt: serverTimestamp() }));
  });

  it("allows only the owner to cap an older plan at a newer revision while preserving history", async () => {
    const history = ["2026-08-05|0,0,0,0,0,0,0,0,0,0|00000000000000000000|100,0"];
    const activeCompletedCounts = [8, ...Array(9).fill(0)];
    await testEnvironment.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), "users", "reader-a"), {
        ...validDocument(7), activeGoal: 100, dailyGoal: 31, activeCompletedCounts, history,
      });
    });
    const owner = doc(databaseFor("reader-a"), "users", "reader-a");
    const other = doc(databaseFor("reader-b"), "users", "reader-a");
    const capped = { activeGoal: 30, dailyGoal: 30, revision: 8, updatedAt: serverTimestamp() };
    await assertFails(getDoc(other));
    await assertFails(updateDoc(other, capped));
    await assertFails(updateDoc(owner, { ...capped, revision: 7 }));
    await assertFails(updateDoc(owner, { activeGoal: 30, revision: 8, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(owner, capped));
    expect((await getDoc(owner)).data()).toMatchObject({
      revision: 8, activeGoal: 30, dailyGoal: 30, activeCompletedCounts, history,
    });
  });

  it("accepts wrapped plans and independently validates the active and pending goal", async () => {
    const owner = doc(databaseFor("reader-a"), "users", "reader-a");
    const short = {
      ...validDocument(), dailyGoal: 30, activeGoal: 2, activeStartList: 9,
      activeCompletedCounts: [2, ...Array(8).fill(0), 1],
    };
    await assertSucceeds(setDoc(owner, short));
    for (const change of [
      { activeGoal: 0 }, { activeGoal: 101 }, { activeGoal: 3.5 },
      { dailyGoal: -1 }, { dailyGoal: 101 }, { dailyGoal: "10" }, { dailyGoal: null },
      { activeStartList: -1 }, { activeStartList: 10 }, { activeStartList: 1.5 },
      { activeCompletedCounts: [1, 1, ...Array(8).fill(0)] },
      { activeReadingDate: "2026-13-01" }, { schemaVersion: 5 }, { owner: "reader-b" },
    ]) {
      await assertFails(setDoc(owner, { ...short, revision: 2, ...change }));
    }
    const { dailyGoal: _dailyGoal, ...missing } = short;
    await assertFails(setDoc(owner, { ...missing, revision: 2 }));
    await assertSucceeds(setDoc(owner, { ...short, revision: 2, activeGoal: 30, dailyGoal: 1 }));
  });

  it("checks compact history shape even for interior rows", async () => {
    const owner = doc(databaseFor("reader-a"), "users", "reader-a");
    const row = "2026-08-02|0,0,0,0,0,0,0,0,0,0|00000000000000000000";
    const history = [row, row.replace("08-02", "08-03") + "|3,9", row.replace("08-02", "08-04")];
    await assertSucceeds(setDoc(owner, { ...validDocument(), history }));
    for (const bad of [null, {}, 1, "invalid", row + "|101,0", row + "|3,10", row + ";" + row,
      row.replace("00000000000000000000", "sg000000000000000000")]) {
      await assertFails(setDoc(owner, { ...validDocument(2), history: [history[0], bad, history[2]] }));
    }
  });

  it("round-trips a full history at the last valid cursor of every list", async () => {
    const ownerDocument = doc(databaseFor("reader-a"), "users", "reader-a");
    const cursorIndexes = LIST_IDS.map((id) => READING_LIST_BY_ID[id].chapters.length - 1);
    // Empty sessions keep each cursor at its widest valid value.
    const history = Array.from({ length: MAX_CLOUD_HISTORY_SESSIONS }, (_, day) => {
      const date = new Date(Date.UTC(1990, 0, 1 + day)).toISOString().slice(0, 10);
      return `${date}|${cursorIndexes.join(",")}|${"00".repeat(LIST_IDS.length)}|100,9`;
    });
    const state = decodeCloudState({
      ...validDocument(),
      cursorIndexes,
      history,
      rolloverHour: 23,
    });
    await assertSucceeds(setDoc(ownerDocument, {
      ...encodeCloudCurrent(state),
      updatedAt: serverTimestamp(),
    }));
    const restored = decodeCloudState((await assertSucceeds(getDoc(ownerDocument))).data());
    expect(restored.history).toHaveLength(MAX_CLOUD_HISTORY_SESSIONS);
    expect(restored.history.at(-1)?.goal).toBe(100);
    expect(restored.cursors).toEqual(state.cursors);
    expect(restored.history.at(-1)).toEqual(state.history.at(-1));
  });

  it("rejects the first invalid cursor of each list and stale timestamps", async () => {
    const ownerDocument = doc(databaseFor("reader-a"), "users", "reader-a");
    await assertSucceeds(setDoc(ownerDocument, validDocument()));
    for (const [index, id] of LIST_IDS.entries()) {
      const document = validDocument(2);
      document.cursorIndexes[index] = READING_LIST_BY_ID[id].chapters.length;
      await assertFails(setDoc(ownerDocument, document));
    }
    await assertFails(updateDoc(ownerDocument, { revision: 2 }));
    await assertSucceeds(updateDoc(ownerDocument, { revision: 2, updatedAt: serverTimestamp() }));
  });

  it("allows only ten bounded integer completed counts in version 4", async () => {
    const ownerDatabase = databaseFor("reader-a");
    const ownerDocument = doc(ownerDatabase, "users", "reader-a");

    await assertSucceeds(setDoc(ownerDocument, {
      ...validDocument(1),
      activeCompletedCounts: Array(10).fill(1_023),
    }));

    const invalidCounts: unknown[][] = [
      [-1, ...Array(9).fill(0)],
      [1_024, ...Array(9).fill(0)],
      [1.5, ...Array(9).fill(0)],
      ["1", ...Array(9).fill(0)],
      Array(9).fill(0),
      Array(11).fill(0),
    ];
    for (const [index, activeCompletedCounts] of invalidCounts.entries()) {
      await testEnvironment.clearFirestore();
      await assertFails(setDoc(ownerDocument, {
        ...validDocument(index + 2),
        activeCompletedCounts,
      }));
    }
  });

  it("rejects oversized history and unknown version 4 fields", async () => {
    const ownerDatabase = databaseFor("reader-a");
    const ownerDocument = doc(ownerDatabase, "users", "reader-a");

    await assertFails(setDoc(ownerDocument, {
      ...validDocument(1),
      history: Array(10_001).fill("entry"),
    }));
    await assertFails(setDoc(ownerDocument, {
      ...validDocument(1),
      history: "not-a-list",
    }));
    await assertFails(setDoc(ownerDocument, {
      ...validDocument(1),
      activeCompletedMask: 0,
    }));
  });

  it("allows only bounded HTTPS preferred Bible URLs", async () => {
    const ownerDatabase = databaseFor("reader-a");
    const ownerDocument = doc(ownerDatabase, "users", "reader-a");

    await assertFails(
      setDoc(ownerDocument, validDocument(1, "http://example.com/read")),
    );
    await assertFails(
      setDoc(
        ownerDocument,
        validDocument(1, `https://example.com/${"a".repeat(2_048)}`),
      ),
    );
    await assertSucceeds(
      setDoc(ownerDocument, validDocument(1, "https://example.com/read")),
    );
  });

  it("keeps legacy sessions owner-readable but immutable", async () => {
    await testEnvironment.withSecurityRulesDisabled(async (context) => {
      const database = context.firestore();
      await setDoc(doc(database, "users", "reader-a"), {
        schemaVersion: 1,
      });
      await setDoc(doc(database, "users", "reader-a", "sessions", "2026-08-05"), {
        schemaVersion: 1,
      });
    });

    const ownerDatabase = databaseFor("reader-a");
    const currentDocument = doc(ownerDatabase, "users", "reader-a");
    const sessionDocument = doc(
      ownerDatabase,
      "users",
      "reader-a",
      "sessions",
      "2026-08-05",
    );
    await assertSucceeds(getDoc(sessionDocument));
    const history = await assertSucceeds(
      getDocs(collection(ownerDatabase, "users", "reader-a", "sessions")),
    );
    expect(history.docs.map((session) => session.id)).toEqual(["2026-08-05"]);
    await assertFails(setDoc(
      doc(ownerDatabase, "users", "reader-a", "sessions", "2026-08-06"),
      { schemaVersion: 1 },
    ));
    await assertFails(updateDoc(sessionDocument, { schemaVersion: 2 }));
    await assertFails(deleteDoc(sessionDocument));
    await assertFails(
      getDoc(
        doc(
          databaseFor("reader-b"),
          "users",
          "reader-a",
          "sessions",
          "2026-08-05",
        ),
      ),
    );
    await assertSucceeds(setDoc(currentDocument, validDocument(1)));
  });
});
