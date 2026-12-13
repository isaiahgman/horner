# Architecture and operations

This document is the implementation map for future development. Product rules
and acceptance criteria remain authoritative in
[the product specification](product-spec.md).

## System shape

The application is a static React and TypeScript PWA hosted on GitHub Pages.
It has no application server, scheduled job, Bible-text API, or paid runtime.
Rollover is evaluated when the app opens or regains focus, so the browser does
not need to remain open overnight.

Keep one deployable PWA. Modules hide different reasons to change. See
[production imports](dependencies.md), the [original audit](architecture-audit.md)
and the [design decisions](decisions.md). For a change, use the
[maintenance guide](maintenance.md) and [failure matrix](failure-matrix.md)
to select regression tests. For sizing, compare [history benchmarks](performance.md)
with [emulated Firestore usage](firestore-usage.md).

| Concern | Location | Responsibility |
| --- | --- | --- |
| Chapter topology | `src/domain/lists.ts` | Ten ordered, independently looping sequences and chapter lookup |
| State machine | `src/domain/state.ts` | Day 1 defaults, reading-date calculation, rotating daily plans, contiguous continuation counts, cursor advancement, correction, and reset |
| Backup contract | `src/domain/backup.ts` | Normalize old versions, reject invalid timelines and apply file-only recovery checks with supplied time |
| Local persistence | `src/data/database.ts`, `device-journal.ts` | Scoped IndexedDB transactions and crash recovery for guest and UID profiles |
| Interrupted edits | `src/RecoveryView.tsx` | Compare local alternatives, download JSON and manage recovered copies in Settings |
| Cloud codec | `src/data/cloud-codec.ts` | Validated compact encoding for the atomic Firestore backup and cloud-schema migration |
| Cloud sync | `src/data/cloud.ts` | Google sign-in, server I/O, transactional create and a memory-only Firestore cache |
| Reader links | `src/domain/bible-links.ts` | Validated ESV.org chapter URLs |
| Account and copy selection | `src/data/cloud-config.ts`, `reconcile.ts` | Minimal account shape, error classification, copy precedence, conflict policy and rollover after selection |
| Profile lifecycle | `src/data/profile.ts` | Pair account and scope, open an established record or wait for verified setup. See [opening outcomes](lifecycle.md) |
| Diagnostics | `src/sync-status.ts`, `Diagnostics.tsx` | Classify sync failures and show the active session’s last successful sync |
| App shell | `src/App.tsx` | Own active profile, coordinate async work, persist transitions, navigate, show Settings and manage recovery |
| Today and History | `src/TodayView.tsx`, `HistoryView.tsx`, `ReadingRows.tsx` | Today owns continuation behavior, History owns day selection and read-only details, both use the same chapter rows |
| Preferences | `src/PlanPicker.tsx`, `AppearanceSlider.tsx`, `StoragePreference.tsx`, `appearance.ts` | Plan input, browser storage grant and device-local theme |
| Startup | `src/main.tsx`, `pwa-updates.ts` | Mount React, initialize appearance and manage service worker updates |
| Access control | `firestore.rules` | Verified-Google identity and matching-UID enforcement |
| Deployment | `.github/workflows/deploy-pages.yml` | Verification, Firestore rules deployment, and GitHub Pages publication |

Domain code must remain deterministic. Callers supply the current time and
persist the returned state; the engine must not read clocks, browser storage,
network state, or UI state itself.

### Changing one feature

- For a reading action, first test the transition in `domain/state.test.ts`.
  Pass the displayed offset to `setPlannedCompletion`. Use
  `completeNextAdditionalChapter` and `undoLastAdditionalChapter` only beyond
  the assignment, with the expected count. Derive totals with
  `plannedCompletedCount` and `extraCount`. Replaying a completed tap returns the same
  state. App checks rollover before applying a tap and skips unchanged writes.
- For presentation, edit the relevant view. Views take session snapshots and
  callbacks. `useContinuation` runs in App so its open list and batch survive
  navigation. Clear it on profile/date changes, goal edits and replacements.
  History renders no mutation controls. Run the matching Playwright file
  against a fresh build.
- For persistence, trace the [lifecycle](#local-and-cloud-lifecycle) first.
  Test backup, codec, database, reconciliation and rules together when
  changing formats. Preserve old reads. The local journal shares the cloud
  codec, even for guests. Keep the lazy import in App aligned with
  `vite.qa.config.ts` and the synthetic account browser fixture.
- For async account changes, pair new work with a stale-generation test in
  `App.lifecycle.test.tsx` or a failed-open case in `App.startup.test.tsx`.
  The render state is a snapshot. Event handlers read `stateRef` for rapid
  taps. Check `isActiveProfile` after awaits before publishing results.
  Keep scoped cleanup separate from updates to the visible account.

### Mechanical checks

`npm run check` runs the [architecture check](../scripts/architecture.mjs),
strict TypeScript (including Playwright and rules tests) and Vitest on PRs
and before deployment. `npm run graph` refreshes the diagram after intended
changes. Review new edges as part of the code diff.

- Domain imports only domain. Encoding and reconciliation import domain.
  Data cannot import views. The database reads the build namespace from
  `qa-preview.ts`. Firebase and Dexie belong only in their adapters.
- App connects views to data. Load `./data/cloud.js` dynamically there so
  QA can substitute the guest implementation. JSX belongs in the UI.
- Production TypeScript imports, including type, re-export and lazy edges,
  must be acyclic. Use literal imports. The check flags direct ambient
  browser access and implicit clock reads in the domain. This syntax check
  cannot prove purity or model runtime events. Add negative fixtures in
  `scripts/architecture.test.mjs` when changing rules.

## State transition

At launch, the app holds interaction until Firebase restores the local
authentication session and selects a storage profile. A signed-out browser
loads the guest profile. A verified Google identity loads `user:{uid}`; other
identities are signed out. Both paths load their selected device state without
rolling it over first. An authenticated online profile reads its own server
document, compares the two stored copies, selects the newer copy, and only then
rolls the selected state forward. This order prevents an old computer from
appearing newer merely because it was opened on a later date.

Signing out changes the visible profile back to the guest scope. It does not
delete the UID-scoped device state, so signing in again can resume it; it also
does not leave that account's progress visible in the application. A one-time,
owner-specific migration may claim the pre-profile `primary` device record for
the original account only. That preserves the existing Day 24-era reader state
without making Day 24 the default for any new profile.

For the selected state:

1. Calculate the reading-date key using the configured local rollover hour.
2. If the key has not changed, keep the active core session exactly as shown.
3. If it changed, archive the prior session, advance each cursor by that list's
   contiguous completed count, retain each zero-count cursor, and create one new
   zero-count session for the current key.
4. Persist in the active IndexedDB profile, render, and attempt an authenticated
   cloud write when the selected state changed. If offline, later
   reconciliation uploads the durable local revision.

The number of civil dates between openings is intentionally ignored. This is
why reopening after several days creates one session rather than a chain of
empty missed sessions. No nightly batch job is needed or desired.

Each session fixes ten base chapter IDs, a goal and a zero-based starting
list. The default goal is 10 and the permitted range is 1–30. The number
of chapters scheduled per list is the quotient of division by ten, plus one
for each list within the rotating remainder. Each day with any completions
moves the start by that remainder. The stored completion count includes all
planned and optional chapters in one contiguous sequence. This lets History
and backup restore reconstruct every original assignment, including days
before a change of pace.

An early release permitted up to 100. Valid saved settings and active goals
from 31 through 100 open at 30. Counts are unchanged, with chapters beyond
the third in a list appearing as extras. History retains each archived goal.
The same normalization applies to device records, journals, cloud reads and
JSON imports. Loading never increases a revision merely to reduce a goal.
The next edit or rollover saves the capped values. Firestore requires each
new or updated active and preferred goal to be in the 1–30 range.

## Local and cloud lifecycle

IndexedDB is the primary interaction store: checkbox changes are saved locally
without waiting for a network response. The store has one `guest` record and a
separate `user:{uid}` record for each account used on that browser. A compact,
synchronous localStorage write-ahead journal narrows the page-close window
before IndexedDB commits. If synchronous storage is blocked or full, the app
still tries IndexedDB. Import, reset and ordinary mutations replace only the
active profile. Import and reset await the actual IndexedDB commit and
leave earlier journal entries alone until it succeeds. Staging a destructive
replacement in the journal would let a failed operation replay on reload.
Returning from a file picker can trigger a cloud refresh, so import waits for
that refresh before validating and previewing a backup. The active profile
stays locked for the decision. Cancelling or switching profiles aborts the
import. Confirmation triggers the safety download and revision rebase. File imports reserve the upper half of the safe integer range for
future revisions. Existing cloud and local records retain the full range.

Firestore protects account state from clearing all browser
data or replacing the device.

A failed local-profile read is not evidence that the profile is empty. The app
preserves the existing record, shows a retry/reload screen, and withholds reading
and settings controls until the profile can be opened. It does not replace an
unreadable local copy with Day 1 or potentially older cloud progress. A genuinely
missing local record still follows normal new-profile/cloud-recovery startup.

On Start, a single IndexedDB transaction checks the guest record and local
recovery journal before creating a profile. A stale welcome tab reopens the
existing profile, leaving its reading and settings intact.

### Concurrent tabs and interrupted edits

Pass the previous **immutable state instance** to the database on each
change. A WeakMap in the adapter associates it with the local record version.
This keeps tokens out of domain state, exports and Firestore. Reconstructing
a previous state or tracking one global latest token would break the link
between an edit and the snapshot the reader saw.

- A write compares the device version and any pending guest claim in one
  IndexedDB read/write transaction. The first commit changes the version.
  A stale writer must reload and retry. Rechecking an unchanged snapshot
  leaves the version alone. A cloud restore can legitimately lower the
  reading revision or replace an equal revision, so a revision alone cannot
  authorize a local write.
- Journal v6 stores the compact next state, the expected claim and allowed
  predecessor versions. Rapid taps share one random key until commit. For
  A → B → C, only A or B can authorize replay of C. A competing edit D has
  its own version and journal key. Cleanup checks the exact value staged.
- Opening a profile reads the durable record and applies any valid replay
  or migration inside one IndexedDB transaction. Failed recovery keeps the
  journal available for retry. A failed read defers replay of every format.
  localStorage cannot join the transaction. A failed scan must never treat
  a partial result as the only available copy.
- IndexedDB version 3 copies every key to `appStateV3` in one upgrade
  transaction and leaves unsupported-version markers in `appState`.
  Existing records without a write token acquire one on their next write.
  Journal v5 carries domain v3, v4 can recover domain v2 or earlier and v3
  can recover domain v1. These journals cannot replace a tokened record.
  Older builds that already write `appStateV3` cannot enforce the new
  check. Refresh open tabs together when upgrading.

### Choosing between interrupted writes

Only v6 journals matching **both** the durable parent and active claim are
eligible. One distinct normalized snapshot replays automatically. If several
differ, storage preserves each one under
`recovered:<scope>:<write token>` in the existing IndexedDB table. The token
makes retries idempotent. This archive stays outside the live profile and
cloud document. A later write from another tab can invalidate the pending
choice without erasing copies already archived.

A live tab can save or adopt a newer server copy before any tab opens the
chooser. When it advances the local version it also archives any set of
two or more distinct eligible sibling edits, excluding its own burst.
The chosen write stays active. Three simultaneously writing tabs may
therefore leave extra local recovery copies. This check excludes explicit
resets, imports and provisional setup. It adds no cloud writes.

1. After the archive transaction, `loadReadingState` signals
   `DeviceRecoveryRequired`. App keeps the active state empty. The reader
   can compare snapshots or download JSON without triggering rollover or
   upload. Even if archiving fails, the original journals allow downloads.
2. A choice starts a new write transaction. Recheck the parent, absence of
   a claim and the complete set of eligible keys and values. Re-read the
   chosen state from storage, ensure every copy is archived, and commit it
   with a fresh device token. Clear only unchanged journals after commit.
   If another tab won, reload. Failed writes leave the originals for retry.
3. Reopen through normal guest or account activation. The selected device
   copy keeps its reading revision, so the existing cloud comparison still
   applies. During provisional account setup, archive competing journals
   privately and continue the server check without picking a journal.
   Recovered copies are hidden until setup finishes.
4. Settings reads only the active profile's archive. A confirmed deletion
   removes one archived record. It cannot reset reading or change a cloud
   backup. Browser data removal clears the archive.

See `e2e/concurrent-reading.e2e.ts` for stale writes,
`e2e/interrupted-recovery.e2e.ts` for competing recovery screens, and
`src/data/database.test.ts` for commit failures, replay and legacy migrations.

### Account recovery

The pre-profile `primary` IndexedDB record and version 2 journal are not treated
as guest data. The original reader's verified account can claim an unchanged
legacy snapshot into its UID scope. The claim is transactional for IndexedDB,
rechecks an opaque snapshot token, and removes the contributing journal only
after the scoped copy is durable. Other users cannot claim this legacy record;
with no guest state to adopt, their new profile starts at Day 1.

Cloud data is scoped below the authenticated user:

```text
/users/{uid}
```

The version 4 user document contains a monotonic revision, current cursors,
active-session counts, settings, `dailyGoal`, `activeGoal`, `activeStartList`
and up to 10,000 history entries. Cloud history keeps the fixed-width base-36
counts and adds a `|goal,start` suffix for non-default plans. Domain and backup
version 3 read versions 1 and 2. Cloud versions 1–3 migrate to 4 with the
original ten-chapter goal and no rotation. Older masks map to binary counts.
Keeping the complete recovery state in one document makes every cloud update
atomic; there is no delete-then-rebuild window. Version 1 session subdocuments
remain read-only during automatic migration. Firestore rules require a verified
Google sign-in whose authenticated UID matches the path, validate the document
shape, reject deletes, and reject stale current-schema writes. Transitional
rules permit versions 2 and 3 until migration and reject downgrades. A
same-revision encoding upgrade from version 3 must preserve the entire history,
counts, settings and cursors, with the default goal. The rules bound numeric
fields and validate the compact row grammar. Client decoders also verify
calendar dates, ranges and timeline continuity. One reader cannot list, read, update, or delete another reader's
document.

Firestore is initialized with a memory-only cache. The UID-scoped application
IndexedDB store remains the durable offline copy, while Firebase document data
cannot linger in a separate persistent Firestore cache after account sign-out.

Synchronization follows these rules:

- Google sign-in requests the account chooser. New readers can select their
  plan on the welcome screen. From Settings, the default for a new account
  is a fresh ten-chapter plan. Transferring the browser's guest profile needs
  separate opt-in bound to the actual UID returned by the initiating popup.
  A UID-scoped pending record preserves that choice across an outage or
  reload. The same guard covers a restored Firebase login with no local
  profile. During first setup, the reader can retry a failed check or sign
  out to use the guest profile. Editing and exporting this account wait
  for the server check. The first write uses a create-if-absent transaction.
  A concurrently created document wins. Clear the pending record only after
  a committed create or after saving an existing remote copy locally.
  Established profiles remain available offline.
  Once an account document is known to exist, failed local adoption cleanup
  pauses edits with an explicit reload action. This keeps a retained marker
  from silently suppressing later writes. A reconnect retains the known
  claim token across metadata read failures. If another tab has removed or
  replaced it, pause for reload before treating guest data as account data.
  Staging a candidate checks that both the account and the marker are
  absent. Promotion checks the captured claim and profile together. A
  short-lived, token-checked localStorage intent is staged before the Google
  popup so a second tab can defer to the initiating tab. The token expires
  after ten minutes and carries neither reading data nor permission to copy it.
- Compare stored copies before applying a reading-day rollover. If only one
  copy has the greater revision, keep that copy. If equally revised copies
  differ, ask which one to keep and rebase the selected device copy.
  A fresh revision-zero local copy can yield to the server automatically only
  when every cursor, setting and completion is at its default and history is
  empty. This preserves the choice for unmarked legacy reading positions.
- Reconcile after authentication and whenever an authenticated app regains
  focus, becomes visible, or returns online. Reconciliation is single-flight,
  blocks reading mutations while it is selecting a copy, waits for this
  page session's queued writes, and ignores results from an obsolete
  authentication generation.
- Render taps immediately. Submit each authenticated mutation after its
  local transaction succeeds. Reconciliation waits for this page's local
  saves before checking queued cloud writes. On a device write failure,
  warn the reader and withhold upload until a successful retry. Firestore's
  queue is memory-only. Reconciliation can upload a newer durable device
  revision on reconnect or a later launch.
- Treat authentication as separate from successful protection: the interface
  reports syncing or unavailable until a server reconciliation or write
  succeeds. Invalid cloud data is never mislabeled as offline or overwritten
  automatically.
- Import and reset receive a new revision and atomically replace the remote
  recovery document. Reset and import also preserve a downloaded pre-change
  safety copy.
- JSON export remains useful even with cloud sync and should stay backward
  compatible through explicit schema versioning.

Continuation previews are derived from static list topology and UI batch state;
opening, closing, or revealing a group does not create a revision or write.
Only appending the next contiguous chapter or undoing the current tail changes
state. Counts are capped at 1,023 completed chapters per list in one reading
session. This is well beyond the intended reading use case while bounding
untrusted imports, rendering, and security-rule validation. The compact count
keeps cloud document growth independent of how many additional chapters were
read that day, although each completion remains an ordinary saved mutation.

Each account is optimized for one reader primarily using one phone. The same
deployment can serve many independent accounts, but profiles never collaborate
or merge with one another. Within one account, revision checks prevent silent
stale restoration and catch the common two-copy conflict at reconciliation.
They are not a general collaborative merge algorithm: avoid editing the same
account on multiple offline devices at the same time. If that becomes a real
requirement, introduce operation-level merging and dedicated concurrency tests.

### Diagnosing sync problems

In Settings, expand **Diagnostics** under **Backup and storage**. The build
identifier comes from the Actions commit SHA, or the QA source SHA for
isolated previews. A local build can have no identifier. A successful
reconciliation or write sets the last sync time using the device clock.
Changing profiles or reloading clears that timestamp and any failure
category. No diagnostics are uploaded or persisted.

A quota or rate limit message reflects a returned `resource-exhausted`
code. SDK retries may instead surface as a timeout or a pending save.
**Unconfirmed** means the page cannot currently confirm protection.
It does not count queued changes. A device save warning takes priority.
[Export a backup](recovery.md) before closing if the device cannot save.

## Firebase review and verification

- [Google sign-in](https://firebase.google.com/docs/auth/web/google-signin)
  and [Auth persistence](https://firebase.google.com/docs/auth/web/auth-state-persistence)
  inform the account chooser and shared-device guidance. Firebase Auth may
  keep a session across tabs and restarts. Sign out on shared devices and
  use separate browser profiles. Anyone with browser storage access can inspect
  local guest and UID records. Clearing those records can lose unsynced changes.
- [UID-based rules](https://firebase.google.com/docs/rules/rules-and-auth)
  and [transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)
  protect per-reader documents and creation. The [Firebase security checklist](https://firebase.google.com/support/guides/security-checklist)
  covers additional steps. The Firebase project administrator
  should separately review OAuth domains and providers, IAM, service accounts,
  API key restrictions, and App Check metrics before considering enforcement.
  The emulator cannot establish live console configuration or account counts.
- [Emulator tests](https://firebase.google.com/docs/firestore/security/test-rules-emulator)
  run via `npm run test:rules` against a demo project. They cover cross-UID
  access, malformed plans, stale writes and migrations. Browser tests use
  synthetic accounts for account switches and late writes. The largest
  fixture includes 10,000 days and stays below the
  [document size limit](https://firebase.google.com/docs/firestore/quotas).

## Free-tier and security boundaries

The Firebase project is `horner-next-ten-isaiah` and uses one Native-mode
Firestore database in `nam5`, Google Authentication, delete protection, and no
point-in-time recovery. The GitHub Pages origin is the production auth origin.
Google is the only supported identity provider; both the client and rules
require a verified Google identity, and the rules authorize only that user's
matching `/users/{uid}` path.

The Firebase web key in source identifies the public client and is safe to ship;
it does not grant document access. Do not add service-account material or other
secrets to the repository. Treat `firestore.rules` as the authorization
boundary and test access whenever its paths or predicates change.

Security review on 2026-08-06 confirmed that the source value matches the
active Firebase-created browser key, its allowlist contains only
Firebase-related APIs, and the Generative Language API is absent. GitHub
secret-scanning alert #1 for that value is resolved as a false positive. If the
same public client configuration is flagged again, re-check its live API
restrictions and the Firestore denial tests; do not rotate or rewrite history
solely to obscure a value that must be present in the browser bundle. This is
consistent with [Firebase's API-key guidance](https://firebase.google.com/docs/projects/api-keys).

The UID rule protects the integrity and confidentiality of one user's cloud
document from every other visitor, including another authenticated user. It
does not make the public service unbounded. Spark quotas are shared by the whole
project. As of 2026-08-06, the free Firestore allowance is 1 GiB stored, 50,000
document reads and 20,000 writes per day, 20,000 deletes per day, and 10 GiB of
outbound transfer per month. Authentication also has service limits and abuse
controls. The data model can represent many readers, but neither capacity nor
availability is infinite. Current limits are authoritative at
[Firestore quotas](https://firebase.google.com/docs/firestore/quotas) and
[Firebase pricing plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans).

A malicious signed-in reader still cannot alter anyone else's progress, but
could attempt enough valid operations against their own document to consume a
shared quota and temporarily interrupt cloud sync for everyone. Spark prevents
surprise usage billing. If public adoption or abuse makes this material, stage
Firebase App Check in monitoring mode and test it before enforcement; App Check
supplements rather than replaces Authentication and Security Rules.

Profile partitioning prevents accidental account mixing in the application. It
is not encryption from someone who controls the same operating-system/browser
profile or opens developer tools: UID-scoped IndexedDB records intentionally
remain on that browser for offline return. Use separate browser or OS profiles
on a shared or untrusted machine. This local limitation does not bypass the
server's UID isolation.

Chapter links use ESV.org HTTPS URLs with a new tab and no referrer on every
device. The separate Apple Books shortcut uses the public HTTPS URL for
Crossway’s October 2014 ESV Reader’s Bible (Apple ID 943512322). It identifies
the edition only. No reading progress or chapter is sent to Apple. The browser
and operating system handle the handoff. The QA validator allows this exact
book URL as a navigation constant. The CSP still blocks external resources.

Remain on the Spark plan. Features that can introduce billing or complicate the
otherwise static architecture require explicit approval. In particular, do not
add Cloud Functions for rollover: elapsed time does not advance this plan, and
the client can calculate the next session when it opens.

## Build compatibility

Vite 8 uses Rolldown for bundling, Oxc for JavaScript transforms/minification,
and Lightning CSS for CSS minification. Explicit production targets retain the
previous Vite 7 syntax floor: Chrome/Edge 107, Firefox 104, and Safari/iOS 16.0.
This avoids silently raising the Safari floor to Vite 8's default 16.4. Targets
control emitted syntax; they do not polyfill browser APIs or replace testing on
actual supported devices. Automated Chromium and WebKit runs do not establish
compatibility with every supported Safari version or a physical iPhone.

The Firebase Auth and Firestore vendor groups use Rolldown `codeSplitting`
rather than deprecated Rollup `manualChunks`. The production PWA continues to
precache its generated chunks for offline use. Keep Node 22 LTS (22.12 or newer)
and the existing Firebase CLI pin; this migration requires neither Node 26 nor
changes to deployment credentials, permissions, reading data, or sync behavior.

References: [Vite 8 migration](https://vite.dev/guide/migration),
[build targets](https://vite.dev/config/build-options#build-target), and
[Rolldown code splitting](https://rolldown.rs/reference/OutputOptions.codeSplitting).

Two version-specific npm overrides cover transitive advisories while keeping
Node 22 support. Firestore 4.17.2 uses gRPC JS 1.13.7 for Node and Workbox
Build 7.4.1 uses glob 15.0.3 during precache generation. Revisit both pins on
parent-package upgrades. Check the emulator, audit and offline browser reloads
after changing them.

## Verification environments

The pre-production environment is the locally served production bundle, driven
by Playwright in a real browser. Guest-mode tests exercise the actual IndexedDB
record and localStorage write-ahead journal across reloads; they do not replace
durability with an in-memory fake. The Firestore emulator separately compiles
and exercises Security Rules, and GitHub Actions repeats type checking, unit
tests, emulator tests, the production build, browser flows, accessibility, PWA,
and phone-overflow checks before Pages can deploy.

The isolated [QA build](qa-preview-build.md) supports synthetic UI review for
large UI changes and new features. It excludes Firebase runtime/configuration,
account sign-in, legacy owner migration, and personal backup import. Its
separate IndexedDB/journal namespace also protects production-like local data
when a developer reuses a localhost origin. Normal PR verification checks both
production and QA builds. Hosting publication is a separate, opt-in layer; this
build alone deploys nothing and requires no credentials. The separate
[opt-in publisher](qa-previews.md) is disabled until reviewed QA-only project,
Hosting site, OIDC identity, and owner access approval are configured. Only a
`qa-preview` label requests public seven-day publication; ordinary CI QA checks
do not create an environment.

After CI passes, use production only for a short signed-in smoke test covering
the real Google Auth and Firestore boundary. QA cannot replace that check or
ordinary production import/backup and rules-emulator tests.

## Operations

Local verification:

```sh
npm install
npm run check
npm run build
npx playwright install chromium webkit
npm run test:e2e
npm run test:e2e:webkit
npm run test:rules
npm audit
```

### Pull request verification

`.github/workflows/verify-pr.yml` runs on all pull requests, including drafts
and stacked PRs. It repeats the production verification commands with the
same Node, Java, and Firebase CLI versions, but has only `contents: read`
permission, does not retain checkout credentials, and never requests a
production environment or secret. Firestore tests use the `demo-horner`
emulator project. No Pages artifact is uploaded and no deployment job runs.

The full browser suite runs twice: `test:e2e` uses Chromium with Pixel 7
emulation, and `test:e2e:webkit` uses WebKit with iPhone 13 emulation. Both
include persistence, desktop/tablet chapter-link behavior, accessibility, and
service-worker cache-reload checks. This exercises the real WebKit engine with an
emulated phone, not Safari on a physical iPhone. Production verification
continues to use the Chromium suite.

WebKit upgrades loopback HTTP assets under the production
`upgrade-insecure-requests` CSP, so its separate preview serves the unchanged
`dist` bundle over HTTPS. The test-only launcher requires OpenSSL, creates an
ephemeral localhost certificate, and immediately removes the key/certificate
files after loading them into memory. Only the isolated WebKit test config
accepts that self-signed certificate. No certificate enters the repository or
build output, and the production CSP remains enforced.

Chromium retains `context.setOffline(true)` for its offline test. Playwright
1.63 WebKit rejects service-worker responses in that emulation mode, matching
[upstream issue #42775](https://github.com/microsoft/playwright/issues/42775).
The WebKit cache-reload test instead starts its own ephemeral HTTPS origin,
stops that server, confirms a direct network probe fails, and requires a
successful service-worker response plus preserved checked state after reload.
The dedicated origin prevents interference with other tests. This proves
cached operation during an origin outage; it does not verify WebKit
`navigator.onLine`, online/offline events, or physical-iPhone airplane mode.

PR runs have a separate, per-PR concurrency group. A newer revision cancels
obsolete checks for that PR without interrupting another PR or the serialized
production pipeline. Keep these checks aligned with production verification
when changing either workflow.

### Production deployment

Routine production still auto-deploys verified main commits. A separate manual
frontend-only rollback can reuse an unexpired, successfully deployed Pages
artifact without deploying old Firestore rules. It refuses changes across the
reading-engine/persistence/rules boundary and never restores user data. See the
[release and recovery runbook](release-safety.md) for the one-day artifact
window, compatibility review, PWA behavior, and source-revert fallback.

Pushing `main`, or manually dispatching the production workflow from `main`,
runs one serialized pipeline:

```text
verify -> deploy Firestore rules -> deploy GitHub Pages
```

Every run tests the rules in the emulator, builds the production app, and runs
the browser suite before receiving production credentials. The next job uses
the protected `firebase-production` GitHub environment to server-validate and
deploy only `firestore:rules`. That command does not request Authentication,
index, Hosting, Functions, billing, or another Firebase-service deployment.
Pages publishes only after that job succeeds. Production runs are not canceled
in progress, which prevents a newer push from interrupting the pipeline between
the rules and app deployments.

The Firestore job also checks the exact `refs/heads/main` ref before requesting
its environment secret. A manual dispatch from another branch therefore stops
after verification, and its dependent Pages job is skipped.

Bootstrap the credential once in GitHub and Google Cloud:

1. Create a dedicated service account in `horner-next-ten-isaiah` and grant it
   one project-level custom role containing exactly these permissions:

   ```text
   datastore.databases.get
   firebase.projects.get
   firebaserules.releases.create
   firebaserules.releases.list
   firebaserules.releases.update
   firebaserules.rulesets.create
   firebaserules.rulesets.get
   firebaserules.rulesets.list
   firebaserules.rulesets.test
   resourcemanager.projects.get
   serviceusage.services.get
   serviceusage.services.use
   ```

   This role cannot delete rules, enable services, create projects or
   databases, change indexes, or access documents. Firebase CLI 15.26 may
   report missing `datastore.indexes.*` permissions during its preflight, but
   that check is informational and nonblocking for `firestore:rules`; the
   filtered preparation and deployment exclude indexes. Do not add Index
   Admin, Firebase Viewer, Owner, Editor, Billing, or service-agent roles.
2. Create the `firebase-production` GitHub environment, restrict its deployment
   branch to protected `main`, and store the complete JSON key as its
   `FIREBASE_SERVICE_ACCOUNT_JSON` environment secret.
3. Trigger the workflow once and confirm both the rules and Pages deployments.
   Delete every local copy of the JSON key after the secret is stored.

The Google Cloud and GitHub setup is an external, credentialed owner action;
the production workflow cannot bootstrap its own authority. After creating the
protected `firebase-production` environment in the GitHub repository settings,
an authenticated `gcloud` and `gh` session can perform the remaining one-time
setup:

```sh
project_id='horner-next-ten-isaiah'
service_account_id='github-firestore-rules-deployer'
custom_role_id='hornerFirestoreRulesDeployer'
service_account="${service_account_id}@${project_id}.iam.gserviceaccount.com"
credential_dir="$(mktemp -d "${TMPDIR:-/tmp}/horner-firebase-rules-key.XXXXXX")"
credential_file="${credential_dir}/key.json"
chmod 700 "$credential_dir"
umask 077

gcloud iam service-accounts create "$service_account_id" \
  --display-name='Horner Firestore rules deployer' \
  --project="$project_id"

gcloud iam roles create "$custom_role_id" \
  --project="$project_id" \
  --title='Horner Firestore Rules Deployer' \
  --stage=GA \
  --permissions='datastore.databases.get,firebase.projects.get,firebaserules.releases.create,firebaserules.releases.list,firebaserules.releases.update,firebaserules.rulesets.create,firebaserules.rulesets.get,firebaserules.rulesets.list,firebaserules.rulesets.test,resourcemanager.projects.get,serviceusage.services.get,serviceusage.services.use'

gcloud projects add-iam-policy-binding "$project_id" \
  --member="serviceAccount:${service_account}" \
  --role="projects/${project_id}/roles/${custom_role_id}" \
  --condition=None

gcloud iam service-accounts keys create "$credential_file" \
  --iam-account="$service_account" \
  --project="$project_id"

gh secret set FIREBASE_SERVICE_ACCOUNT_JSON \
  --repo isaiahgman/horner \
  --env firebase-production \
  < "$credential_file"

rm -- "$credential_file"
rmdir -- "$credential_dir"
```

For rotation, create a second key for the same restricted service account,
replace `FIREBASE_SERVICE_ACCOUNT_JSON`, verify a successful manual workflow
run, and only then revoke the old key. Rotate immediately if exposure is
suspected. Never place the JSON in repository files, logs, artifacts, or a
repository-level secret. Do not create or use `FIREBASE_TOKEN`; the workflow
uses Google Application Default Credentials from the pinned authentication
action.

The workflow owns routine Firestore rules publication. During the one-time CI
bootstrap, an authenticated owner can publish the current rules with the
checked-in fallback. `firebase login --reauth` is a one-time workstation
prerequisite; repeat it only if the saved login expires or is revoked. The
script stops if its server-side dry run fails and never reads or stores a
credential itself:

```sh
firebase login --reauth
sh scripts/deploy-firestore-rules.sh
```

The live application is:

```text
https://isaiahgman.github.io/horner/
```

After a new deployment, verify the Pages workflow succeeded, open the live PWA
on a phone-sized screen, and confirm a signed-in checkbox change reports cloud
protection. The registered PWA checks for a new service worker when the app
regains focus or becomes visible; the auto-update client activates the new
worker and reloads an already-running client. For disaster recovery, sign in
with the same Google account that owns the cloud copy or import a previously
exported JSON backup.

The public repository remains readable and forkable, but that does not grant
write or deployment access to the original. The 2026-08-06 access audit found
only the repository owner with direct access, with no pending invitations,
deploy keys, or webhooks. Classic protection on `main` is enforced for
administrators, blocks force pushes and branch deletion, and deliberately does
not require pull requests or status checks so the established direct,
fast-forward commit workflow still works. Keep Actions permissions minimal and
third-party actions pinned to full commit SHAs. Repository ownership still
depends on the GitHub account: maintain two-factor authentication or a passkey
and offline recovery codes. Branch protection cannot prevent the authenticated
owner, or someone who compromises that account, from deleting the repository
itself; the secured account and independent local clone are the final recovery
boundaries.

## Known limitations

- Rollover occurs on launch/focus, not via background execution at 4 a.m.
- The initial cloud seed for each account requires one Google sign-in from the
  app.
- Clearing browser data before that first successful sign-in also clears the
  only local copy unless a JSON backup exists.
- Signed-out guest data has no cloud recovery and remains specific to that
  browser until it is adopted by a new account or exported.
- Local account profiles are hidden by sign-out but are not encrypted from
  another person controlling the same browser profile or developer tools.
- The synchronization policy for each account is designed for personal,
  primarily single-device use rather than simultaneous offline editing on
  multiple devices.
- Firestore rules tests require Java 21. The Pages workflow provisions Java and
  runs `npm run test:rules`; if the development Mac lacks Java 21, the Firebase
  server-side dry run remains the local compilation fallback.
- The project-wide Spark quotas cap total public usage. App Check is not yet
  enforced, so monitor usage before promoting the app to a large audience.
