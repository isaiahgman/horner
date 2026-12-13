import { createInitialState, type ReadingState } from "../domain/state.js";
import type { CloudAccount } from "./cloud-config.js";
import {
  claimLegacyReadingState,
  GUEST_READING_STATE_SCOPE,
  loadReadingState,
  readExplicitSignInIntent,
  readLegacyReadingState,
  readPendingGuestAdoption,
  stagePendingGuestAdoption,
  userReadingStateScope,
  type UserReadingStateScope,
} from "./database.js";

// A fresh object is an auth generation, even for two events with the same UID.
// Capture the pair before awaiting. Never look up the scope again on completion.
export interface AccountProfile {
  readonly account: CloudAccount;
  readonly scope: UserReadingStateScope;
}

export type ActiveProfile = AccountProfile | {
  readonly account: null;
  readonly scope: typeof GUEST_READING_STATE_SCOPE;
};

export function guestProfile(): ActiveProfile {
  return { account: null, scope: GUEST_READING_STATE_SCOPE };
}

export function accountProfile(account: CloudAccount): AccountProfile {
  return { account, scope: userReadingStateScope(account.uid) };
}

export interface SignInChoice {
  readonly uid: string;
  readonly initial: ReadingState;
}

type OpenResult =
  | { readonly kind: "superseded" }
  | { readonly kind: "waiting-for-popup" }
  | { readonly kind: "provisional"; readonly state: ReadingState; readonly claimToken: string }
  | { readonly kind: "established"; readonly state: ReadingState };

// A missing local record never proves the account is new. Only reconciliation
// can promote a provisional record after checking the authoritative cloud copy.
// Storage errors deliberately propagate, never becoming a Day 1 default.
export async function openAccountProfile(
  profile: AccountProfile,
  options: {
    readonly choice: Promise<SignInChoice | null> | null;
    readonly intent: string | undefined;
    readonly mayClaimLegacy: boolean;
    readonly isActive: () => boolean;
  },
): Promise<OpenResult> {
  const { scope, account } = profile;
  const { choice, intent, isActive } = options;
  const selected = await choice;
  if (!choice && intent) {
    // Give the tab holding the popup time to stage its selected plan.
    for (let i = 0; i < 20 && isActive() && readExplicitSignInIntent()?.token === intent; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  if (!isActive()) return { kind: "superseded" };
  let current = await loadReadingState(scope);
  if (!isActive()) return { kind: "superseded" };
  if (!current && options.mayClaimLegacy) {
    const legacy = await readLegacyReadingState();
    if (!isActive()) return { kind: "superseded" };
    if (legacy) current = await claimLegacyReadingState(scope, legacy.claimToken);
    if (!isActive()) return { kind: "superseded" };
  }
  let candidate = await readPendingGuestAdoption(scope);
  if (!isActive()) return { kind: "superseded" };
  if (!candidate) {
    if (current) return { kind: "established", state: current };
    if ((choice || intent) && selected?.uid !== account.uid) {
      return { kind: "waiting-for-popup" };
    }
    candidate = await stagePendingGuestAdoption(
      scope, selected?.initial ?? createInitialState(new Date()),
    );
    if (!isActive()) return { kind: "superseded" };
  }
  return {
    kind: "provisional",
    state: current ?? candidate.state,
    claimToken: candidate.claimToken,
  };
}
