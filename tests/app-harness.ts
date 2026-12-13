import { createElement, type EffectCallback } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, vi } from "vitest";

import { App } from "../src/App.js";
import type { CloudAccount } from "../src/data/cloud-config.js";

const harness = vi.hoisted(() => ({
  effects: [] as EffectCallback[],
  stateUpdates: [] as Array<{ initial: unknown; value: unknown }>,
  refs: [] as Array<{ current: unknown }>,
  observe: vi.fn(),
  load: vi.fn(),
  replace: vi.fn(),
  readAdoption: vi.fn(),
  stageAdoption: vi.fn(),
  clearAdoption: vi.fn(),
  loadCloud: vi.fn(),
  createCloud: vi.fn(),
  saveCloud: vi.fn(),
}));

// Render with React's real state/ref hooks, then run the captured lifecycle
// effects explicitly. Setter calls are observed without client rerenders; these
// tests cover lifecycle state updates and persistence/cloud routing, not DOM
// rendering. No browser, Firebase account, or personal data is used.
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useEffect: (effect: EffectCallback) => { harness.effects.push(effect); },
    useState: (initial: unknown) => {
      const [value, setValue] = react.useState(initial);
      return [value, (next: unknown) => {
        harness.stateUpdates.push({ initial, value: next });
        setValue(next);
      }];
    },
    useRef: (initial: unknown) => {
      const ref = react.useRef(initial);
      harness.refs.push(ref);
      return ref;
    },
  };
});

vi.mock("../src/data/database.js", () => ({
  DeviceConflictError: class extends Error {},
  DeviceRecoveryRequired: class extends Error {},
  GUEST_READING_STATE_SCOPE: "guest",
  userReadingStateScope: (uid: string) => `user:${uid}`,
  loadReadingState: harness.load,
  replaceReadingState: harness.replace,
  saveReadingState: vi.fn(),
  readPendingGuestAdoption: harness.readAdoption,
  clearPendingGuestAdoption: harness.clearAdoption,
  readExplicitSignInIntent: vi.fn(),
  clearExplicitSignInIntent: vi.fn(),
  stageExplicitSignInIntent: vi.fn(),
  stagePendingGuestAdoption: harness.stageAdoption,
  readLegacyReadingState: vi.fn(),
  claimLegacyReadingState: vi.fn(),
}));

vi.mock("../src/data/cloud.js", () => ({
  observeCloudAccount: harness.observe,
  loadCloudState: harness.loadCloud,
  createCloudStateIfAbsent: harness.createCloud,
  saveCloudState: harness.saveCloud,
  waitForCloudWrites: vi.fn(async () => undefined),
  signInToCloud: vi.fn(),
  signOutOfCloud: vi.fn(),
}));

export { harness };

export const NOW = new Date("2026-10-02T12:00:00");

function account(uid: string): CloudAccount {
  return { uid, email: null, emailVerified: true, providerData: [{ providerId: "google.com" }] };
}

export const USER_A = account("synthetic-a");
export const USER_B = account("synthetic-b");
export const SCOPE_A = `user:${USER_A.uid}`;
export const SCOPE_B = `user:${USER_B.uid}`;
const cleanups: Array<() => void> = [];

export function deferred<Value = void>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>((complete) => { resolve = complete; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.resetAllMocks();
  harness.effects.length = 0;
  harness.stateUpdates.length = 0;
  harness.refs.length = 0;
  const windowTarget = new EventTarget();
  Object.assign(windowTarget, {
    setTimeout, clearTimeout, setInterval, clearInterval,
    confirm: vi.fn(() => true),
  });
  vi.stubGlobal("window", windowTarget);
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("navigator", { onLine: true, userAgent: "synthetic-test", maxTouchPoints: 0 });
  harness.replace.mockResolvedValue(undefined);
  harness.clearAdoption.mockResolvedValue(true);
  harness.saveCloud.mockResolvedValue(undefined);
});

export function unmountApp() {
  for (const cleanup of cleanups.splice(0)) cleanup();
}

afterEach(() => {
  unmountApp();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type AccountObserver = (user: CloudAccount | null) => void;

export async function mountApp(): Promise<AccountObserver> {
  let observer: AccountObserver | undefined;
  harness.observe.mockImplementation((listener: AccountObserver) => {
    observer = listener;
    return vi.fn();
  });
  renderToString(createElement(App));
  for (const effect of harness.effects) {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  }
  await vi.waitFor(() => expect(observer).toBeDefined());
  return observer!;
}
