# Changing the active reading profile

Use this map with the [persistence contract](architecture.md#local-and-cloud-lifecycle).
The failure to avoid is a slow operation started for reader A completing after
reader B signs in. A repeated auth event for A counts as a new session too.

## Where each decision belongs

| Decision | Owner |
| --- | --- |
| Which profile owns an operation? | The auth observer in [App](../src/App.tsx) installs a fresh profile object containing the account and storage scope. A guest has no account. |
| Can a signed-in reader use this local record? | [Profile opening](../src/data/profile.ts) returns one of the four outcomes below. |
| Which version wins? | [Reconciliation](../src/data/reconcile.ts) compares only the saved copies. App derives Today from the winner. |
| May this write commit? | [IndexedDB](../src/data/database.ts) checks the previous device version and claim. The [cloud adapter](../src/data/cloud.ts) checks the active user. [Rules](../firestore.rules) enforce ownership and revisions independently. |
| What should the reader see? | App applies the result only while the original profile remains active. |

## Opening an account

| Outcome | Trigger | Allowed next step |
| --- | --- | --- |
| Superseded | A newer auth event or unmount invalidated the captured profile. | Release this operation’s lock. Publish nothing. |
| Waiting for popup | There is no device record or staged choice, and this tab has no matching popup result while an explicit sign-in is underway. | Wait for sign-in to finish and retry. Never seed a blank account ahead of the popup. |
| Provisional | A candidate for the account is staged with a claim token. A local record may also exist after interrupted setup. | Block edits until cloud verification. An existing remote document wins. If absent, create in a transaction and reread if another device won. Clear only the same claim after local acceptance. |
| Established | A scoped record exists and no claim remains. | Reconcile when online. Otherwise read and edit the device copy. |

A failed device read takes the error or interrupted-edit recovery path. Only
a successful read with no record can initiate first-time setup. Returning to
the guest profile loads the guest scope independently. A first-time visitor
must choose Start before a guest record exists.

## Reviewing asynchronous work

- Capture `profileRef.current` before starting work. Its object identity is the
  auth generation. Compare it with `isActiveProfile` after each await before
  publishing, reading another remote copy, or initiating another write.
  Comparing only the UID misses a second login to the same account.
- Reuse a profile only when reopening the same scope within the same auth
  event, as when the reader chooses an interrupted copy. A new auth event
  always creates a new object.
- Cleanup for an already committed operation can finish against its original
  scope and exact claim token. It cannot clear the next profile's guard.
- Interaction locks can overlap. A file picker can trigger a focus refresh,
  and the auth observer can switch accounts during either one. Each owner
  releases its own lock in a finally block. A stale operation may therefore
  briefly delay input after an account switch.
- Keep write ordering separate from profile identity. Two rapid taps can
  share a profile, and only the latest acknowledgement can report saved.

These independent dimensions make a single flat enum for all activity
misleading. The four outcomes constrain account opening while sync status,
profile identity and outstanding locks each answer a different question.
No extra state management library is required.

## Regression checks

Run `npm test -- src/data/profile.test.ts src/App.startup.test.tsx src/App.lifecycle.test.tsx`.
The profile tests exercise decisions without rendering. The App cases pause
cloud writes, account creation, recovery and token cleanup around auth changes.
The shared harness observes state setters and adapter calls, so browser tests
remain necessary for rendered controls, real storage and account isolation.
Use a fresh build for `e2e/account-isolation.e2e.ts`,
`e2e/concurrent-reading.e2e.ts` and `e2e/interrupted-recovery.e2e.ts`.
