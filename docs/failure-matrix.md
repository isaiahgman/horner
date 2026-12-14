# Reading progress failure matrix

When changing a save or recovery path, start with the corresponding test.
Validate the surviving copy after reopening. A checkmark on the current
screen can be optimistic. See [reading recovery](recovery.md) for reader
instructions and [release safety](release-safety.md) for production recovery.

## Coverage

The browser tests run the production bundle locally. The account tests
replace the cloud module with a [synthetic account](../e2e/synthetic-account.ts)
and block external requests. They exercise real device storage. Firestore
authorization is tested separately in the emulator.

| Failure | Expected behavior | Evidence and limits |
| --- | --- | --- |
| Connection lost or cloud write quota reached | Established profiles can read, save locally, reopen, and retry. Never promise cloud protection for a pending edit. | [Cloud recovery](../e2e/cloud-recovery.e2e.ts) injects a rejected write and failed read, checks local edits across reload, then compares the uploaded snapshot after retry. [PWA](../e2e/pwa.e2e.ts) tests cached shell startup without origin access. SDK backoff and production quota resets remain untested. |
| First sign-in cannot check the server | Withhold edits and exports until the account is checked. An existing account wins over a guest transfer. | [Account setup](../e2e/account-setup.e2e.ts), [startup](../src/App.startup.test.tsx) and [claim changes](../src/App.lifecycle.test.tsx) |
| Sign out or switch accounts during a read or write | A late response cannot switch visible progress, lock the next reader or upload to another account. | [Account isolation](../e2e/account-isolation.e2e.ts), [startup](../src/App.startup.test.tsx) and [rules](../tests/firestore.rules.test.ts) |
| Page closes immediately after a tap | Preserve the latest eligible local change, including rapid taps. | [Immediate reload](../e2e/app.e2e.ts) and [journal replay](../src/data/database.test.ts). Both stores can be lost to browser eviction. |
| IndexedDB read fails or storage fills up | Preserve the prior record. Offer retry on a failed open. Warn on failed saves and withhold their cloud upload. | [Storage recovery](../e2e/storage-recovery.e2e.ts), [local quota rejection](../e2e/account-isolation.e2e.ts) and [rejected replacements](../e2e/replacement.e2e.ts) |
| Two tabs update the same record | A stale tab must reopen before retrying. It cannot publish its losing write. | [Concurrent reading](../e2e/concurrent-reading.e2e.ts) covers guest and signed-in changes, reset and competing setup. |
| Interrupted tabs leave multiple changes | Compare distinct eligible copies, allow a single decision and preserve alternatives under their original profile even when a third guest tab saves first. | [Interrupted recovery](../e2e/interrupted-recovery.e2e.ts) and [failed archive, partial scan and replay](../src/data/database.test.ts) |
| A computer opens on later days without editing | Keep the phone's checkmark even after repeated failed reads. | [Reading-day recovery](../e2e/offline-rollover.e2e.ts) also checks stale taps and the first offline edit. |
| Two offline devices make independent edits | Prompt on equal divergent revisions. With unequal revisions the higher one wins, potentially losing independent changes. | [Reconnect](../e2e/cloud-recovery.e2e.ts) and [reconciliation](../src/data/reconcile.test.ts). See below. |
| Damaged backup, failed import or reset | Reject malformed data. Keep current progress on a failed replacement. Download a safety copy before a confirmed replacement. | [Parser](../src/domain/backup.test.ts), [truncated import with unsynced edits](../e2e/cloud-recovery.e2e.ts), [replacement](../e2e/replacement.e2e.ts) and [fresh-browser restore](../e2e/app.e2e.ts) |
| Older app still open during an update | Preserve existing profiles through migration. Refresh all open tabs online before editing. | [Upgrade](../e2e/storage-recovery.e2e.ts) checks separation of old and new tables. [PWA](../e2e/pwa.e2e.ts) checks focus updates. An older build that shares the current table may still bypass version checks. |
| Deployment stops between rules and Pages | Previous clients must still work against deployed rules. Inspect all jobs before retrying. | [Workflow ordering](../.github/workflows/deploy-pages.yml), [migration rules](../tests/firestore.rules.test.ts) and [rollback guards](../scripts/release_safety_test.py). There is no atomic release across providers. Review old-client compatibility manually. |

## What happens if two devices diverge?

Start both devices at the same revision. Device A checks Matthew offline.
Device B checks Acts and uploads. On reconnect, both have one change.
The reader can keep A, which publishes a new revision, or keep B, which
replaces A locally. The reconnect tests verify both choices by reopening
with server reads disabled. They simulate B by inserting its independent
snapshot on the synthetic server.

If B also checks Genesis before A reconnects, B has a higher revision. The
current policy automatically picks B. A loses the Matthew checkmark.
Revisions cannot establish that one history contains the other. Older
clients can also have saved revisions just for passing days. A device
write token does not cover other devices.

Prefer one editing device at a time. Wait for **Cloud saved** before
switching. If two offline copies may differ, keep them offline long enough
to export both privately before reconnecting. Compare the dates and
chapter references. For today's reading, reapply missing checkmarks
to the chosen copy. History is read-only. Keep both exports if past
sessions differ and consult the [recovery guide](recovery.md).

If concurrent editing becomes common, first prototype retaining a fingerprint
of the last shared snapshot per account on each device. If both copies have
changed since that snapshot, preserve both and ask for a choice before
replacement, including unequal revisions. Test server changes between read
and write, first sign-in, resets, imports, rollover and intentional undo.
Adding counts or choosing their maximum would mishandle repeated reads or
undo. The current release does not implement this protocol.

## Repeat the checks

Run the [development setup](../README.md#development) first.

```sh
npm run check
npm run test:rules
npm run test:e2e -- cloud-recovery offline-rollover account-isolation account-setup concurrent-reading interrupted-recovery
npm run test:e2e:webkit -- cloud-recovery offline-rollover account-isolation account-setup concurrent-reading interrupted-recovery
python3 -I -m unittest discover -s scripts -p 'release*_test.py'
```

The focused commands help diagnose a change. Run the full browser suites
before publication. Physical Safari airplane mode, Google sign-in, and
already installed older clients still need separate smoke testing. Keep
synthetic tests isolated from personal progress and live service quotas.
