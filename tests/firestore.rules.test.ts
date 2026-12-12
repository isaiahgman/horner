import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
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

function validDocument(revision = 1, preferredBibleUrl: string | null = null) {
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

  it("allows a same-revision v2-to-v3 migration and rejects every downgrade", async () => {
    const ownerDatabase = databaseFor("reader-a");
    const ownerDocument = doc(ownerDatabase, "users", "reader-a");

    await assertSucceeds(setDoc(ownerDocument, validVersion2Document(4)));
    await assertFails(setDoc(ownerDocument, validVersion2Document(4)));
    const previous = { ...validVersion2Document(5), activeCompletedMask: 513 };
    await assertSucceeds(setDoc(ownerDocument, previous));
    const migrated = encodeCloudCurrent(decodeCloudState(previous));
    await assertSucceeds(setDoc(ownerDocument, {
      ...migrated,
      updatedAt: serverTimestamp(),
    }));
    const restored = await assertSucceeds(getDoc(ownerDocument));
    expect(restored.data()?.activeCompletedCounts).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    await assertFails(setDoc(ownerDocument, validDocument(5)));
    await assertFails(setDoc(ownerDocument, validVersion2Document(6)));
    await assertSucceeds(setDoc(ownerDocument, validDocument(6)));
  });

  it("round-trips a full history at the last valid cursor of every list", async () => {
    const ownerDocument = doc(databaseFor("reader-a"), "users", "reader-a");
    const cursorIndexes = LIST_IDS.map((id) => READING_LIST_BY_ID[id].chapters.length - 1);
    // Empty sessions keep each cursor at its widest valid value.
    const history = Array.from({ length: MAX_CLOUD_HISTORY_SESSIONS }, (_, day) => {
      const date = new Date(Date.UTC(1990, 0, 1 + day)).toISOString().slice(0, 10);
      return `${date}|${cursorIndexes.join(",")}|${"00".repeat(LIST_IDS.length)}`;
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

  it("allows only ten bounded integer completed counts in version 3", async () => {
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

  it("rejects oversized history and unknown version 3 fields", async () => {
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
