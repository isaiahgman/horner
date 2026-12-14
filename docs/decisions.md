# Architecture decisions

These decisions record why Horner works this way. See the
[module map](architecture.md#system-shape) for implementation details and the
[maintenance guide](maintenance.md) for change checks. When a constraint changes,
link the old decision to its successor and record how existing readers migrate.

## 1. Ship one static application on GitHub Pages

All reading logic can run on the phone. GitHub Actions builds one PWA and
publishes it after testing and deploying compatible Firestore rules. This keeps
hosting simple and avoids maintaining a server. Installed clients can remain
on old code while offline, so review [release compatibility](release-safety.md)
before changing persisted data. Reconsider server compute if a feature needs
a secret or trusted processing beyond what Firestore rules can enforce.

## 2. Keep reading local and cloud recovery optional

Readers can check a chapter without waiting for a network request. IndexedDB
keeps separate guest and account profiles. A short-lived journal protects
ordinary edits during page close. Restore and reset wait for a successful
transaction so a failed replacement cannot replay on restart. Firestore keeps
its own cache in memory to avoid a second persistent copy. Clearing browser
data can still erase guest or unsynced changes. Keep [JSON export](recovery.md)
as an independent way to recover.

## 3. Calculate the reading day on demand

Only recorded completions advance a list. Opening the app after a week away
requires one transition. The caller supplies local time on launch and resume,
before edits and during minute checks while the app is open. A scheduled server job would need each device's time zone
and could miss offline completions. Keep rollover in the
[reading engine](architecture.md#state-transition).

## 4. Store a compact, atomic snapshot per reader

One Firestore document keeps current cursors and history consistent if a
connection drops. Each ordinary current-format read retrieves the entire
snapshot, so bandwidth grows with history even when the read count stays
flat. Before splitting history, measure bytes, latency and distance to
Firestore's document limit. A split needs a safe way to recover a consistent
snapshot during a partially completed update.

## 5. Use revisions for sync and version tokens for device writes

Compare stored revisions before rollover so reopening a stale device cannot
make it win just by changing the date. Apart from initial setup and migration
exceptions, a higher revision wins and equal revisions with different data
need a reader choice. Two offline devices can make independent edits with
unequal revisions. The higher revision can discard the other edit. Revisit
merge semantics if simultaneous offline editing becomes a supported workflow.
On one device, [guard each write](architecture.md#concurrent-tabs-and-interrupted-edits)
with the version the tab loaded, since two tabs can produce the same revision.

## 6. Keep a hard zero-cost boundary

Use Google sign-in, per-reader Firestore rules and the Firebase Spark plan.
An exhausted [shared quota](architecture.md#free-tier-and-security-boundaries)
may interrupt cloud sync for all readers. Established device profiles keep
working offline. Investigate measured demand and abuse before adding services.
Billing or paid features require explicit owner approval.
