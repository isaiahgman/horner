import { beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialState, setPlannedCompletion } from "../domain/state.js";
import {
  claimLegacyReadingState, loadReadingState, readLegacyReadingState, readPendingGuestAdoption,
  stagePendingGuestAdoption,
} from "./database.js";
import { accountProfile, openAccountProfile } from "./profile.js";

vi.mock("./database.js", () => ({
  userReadingStateScope: (uid: string) => `user:${uid}`,
  loadReadingState: vi.fn(),
  claimLegacyReadingState: vi.fn(),
  readLegacyReadingState: vi.fn(),
  readPendingGuestAdoption: vi.fn(),
  stagePendingGuestAdoption: vi.fn(),
}));

const account = { uid: "a", email: null, emailVerified: true, providerData: [{ providerId: "google.com" }] };
const profile = accountProfile(account);
const base = createInitialState(new Date("2026-03-01T12:00:00"));
const choice = setPlannedCompletion(base, "acts", 0, true);
const pending = { state: choice, claimToken: "a".repeat(32) };
const options = { choice: null, intent: undefined, mayClaimLegacy: false, isActive: () => true };

describe("opening a local account profile", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("never stages a guest transfer approved for a different account", async () => {
    const result = await openAccountProfile(profile, {
      ...options, choice: Promise.resolve({ uid: "b", initial: choice }),
    });
    expect(result).toEqual({ kind: "waiting-for-popup" });
    expect(stagePendingGuestAdoption).not.toHaveBeenCalled();
  });

  it("requires a server check even for the confirmed popup recipient", async () => {
    vi.mocked(stagePendingGuestAdoption).mockResolvedValue(pending);
    const result = await openAccountProfile(profile, {
      ...options, choice: Promise.resolve({ uid: account.uid, initial: choice }),
    });
    expect(stagePendingGuestAdoption).toHaveBeenCalledExactlyOnceWith(profile.scope, choice);
    expect(result).toEqual({ kind: "provisional", ...pending });
  });

  it("keeps an unfinished claim attached to the latest device record", async () => {
    vi.mocked(loadReadingState).mockResolvedValue(base);
    vi.mocked(readPendingGuestAdoption).mockResolvedValue(pending);
    const result = await openAccountProfile(profile, options);
    expect(result).toEqual({ kind: "provisional", state: base, claimToken: pending.claimToken });
    expect(stagePendingGuestAdoption).not.toHaveBeenCalled();
  });

  it("uses an established record without staging or inspecting legacy progress", async () => {
    vi.mocked(loadReadingState).mockResolvedValue(base);
    const result = await openAccountProfile(profile, { ...options, mayClaimLegacy: true });
    expect(result).toEqual({ kind: "established", state: base });
    expect(readLegacyReadingState).not.toHaveBeenCalled();
    expect(stagePendingGuestAdoption).not.toHaveBeenCalled();
  });

  it("abandons a legacy migration if the account changed while reading the token", async () => {
    let active = true;
    vi.mocked(readLegacyReadingState).mockImplementation(async () => {
      active = false;
      return pending;
    });
    const result = await openAccountProfile(profile, { ...options, isActive: () => active, mayClaimLegacy: true });
    expect(result).toEqual({ kind: "superseded" });
    expect(claimLegacyReadingState).not.toHaveBeenCalled();
    expect(stagePendingGuestAdoption).not.toHaveBeenCalled();
  });
});
