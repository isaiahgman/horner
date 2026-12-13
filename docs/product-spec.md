# Product specification: Horner

## Purpose

Horner is a quiet, phone-first reading companion for Professor Grant Horner's
Ten Lists Bible Reading System. It always answers one question for each list:
"What is the next unread chapter?" It must never describe the reader as behind
or create catch-up work because time passed.

## Core model

- The source of truth is ten independent cursor positions, not a dated plan.
- An active reading session contains exactly one fixed core chapter from each
  list. Those ten chapters are the daily milestone.
- After completing a core chapter, the reader may continue through additional
  consecutive chapters from that same list during the same reading day.
- Marking a core or additional chapter complete records intent but does not
  replace the row under the reader's finger.
- At the next reading-day boundary, each list advances by exactly the number
  of consecutive chapters recorded for it. An unread list stays put.
- Each list loops independently after its final chapter.
- Opening the app after several days creates one new session, not empty sessions
  for the skipped dates.
- The reading day changes at 4:00 a.m. local time by default. The hour is
  configurable from 0 through 23. A new start hour takes effect immediately.
  If the new day has already begun, Today advances once before the next tap. Moving the boundary later never rewinds
  a session already started today. A backup of that session can be restored
  immediately, even before the new hour. Dates after the local civil date
  are rejected.
- A new guest profile, and a new Google-account profile with no guest progress
  to adopt, starts at Day 1: Matthew 1, Genesis 1, Romans 1, 1 Thessalonians 1,
  Job 1, Psalm 1, Proverbs 1, Joshua 1, Isaiah 1, and Acts 1.
- Changing the new-profile default must not reset existing local or cloud
  progress. The original reader's persisted Day 24-era state is claimed by
  that account during the one-time profile migration.

## Primary experience

The default screen shows "Today," a completed count, and ten large core rows in
list order. Each row has a checkbox and linked chapter reference. Every
chapter link opens the matching passage on ESV.org in a new tab. A separate
Apple Books shortcut on Today opens the ESV Reader’s Bible edition. Checking a
core row leaves all ten references in place for the entire session. The count
and progress bar reflect the ten core chapters. Each check fills one segment.
Additional chapters have a separate total. Completion summaries appear below the list so a checkmark never
moves the next tap target or obscures it with a notification. Both the chapter
reference and its arrow open the passage. The checkbox and continuation
control have separate touch targets. Tapping the device or cloud status opens
Settings. Switching tabs opens the new view at the top and moves keyboard
focus to its heading. Closing a restore preview returns focus to Import.

The layout follows the available window, including iPad Split View beside
Apple Books. Below 600 CSS pixels, the date and olive grove sit above the
readings and navigation stays at the bottom. Wider panes place the illustration,
date, Apple Books shortcut and progress alongside the list, with navigation
in the masthead. The navigation stays in reach while scrolling, and the
reading summary stays visible when the window is tall enough. Short landscape
windows use a smaller heading and illustration.
Changing the window size preserves checked chapters and expanded lists.
From 600 CSS pixels, Settings places account and reading preferences beside
backup, storage and reset controls. Narrower windows stack them.
The illustration and both styles of EB Garamond are bundled for offline use.

Dark is the default appearance. Settings also offers Light and System, which
follows the device. The preference is local to this browser and independent of
reading backups and cloud profiles. Open tabs share the latest preference.
Only navigation and the Apple Books
shortcut use translucent glass. They fall back to solid surfaces when the browser
reports reduced transparency, increased contrast or lacks backdrop filters.
The tab highlight moves only when the reader allows motion.

A completed core row offers a per-list continuation control. Opening it reveals
the next three consecutive references without changing progress. Opening
the panel brings the next available checkbox above the phone navigation.
Showing another batch or hiding earlier chapters moves focus to the next
available action. Revealing earlier chapters brings the first one into view.
Collapsing the panel returns keyboard focus to the button that opened it. Additional
completion is a gap-free prefix: only the next unread chapter can be added and
only the most recently added chapter can be undone. Further groups of three are
revealed explicitly, so a completed group never changes under a second tap.
Another list may be continued before the other core rows are complete. A
secondary focus mode may present the same fixed core session one chapter at a
time; adding such a mode must keep continuation separate from the core flow.

History is read-only, including the most recent day. Only Today offers
completion controls. History lists sessions the reader actually had, shows the
core completed count plus a separate additional count, and can reveal the ten
core results and exact additional references. The newest 30 dated summaries
appear first. **Show older days** reveals the next 30, and chapter links and status
marks load when a day is expanded. From 600 CSS pixels, the date list and
selected reading scroll independently. History initially shows the newest
session. Select another date by tapping or using the up and down arrow keys.
Folding back to a narrow window expands the selected day inline.
The home screen must not show
backlogs, streak pressure, missed-day warnings, charts, or productivity scores.

Signed-out reading belongs to a guest profile. Each verified Google account has
a separate local and cloud profile. Signing out switches the visible app back
to the guest profile; it neither displays nor deletes the account profile. An
explicit first sign-in may adopt guest progress only when that account has no
existing account or cloud state.

## MVP scope

1. Fixed ten-chapter core session, independent completion controls, and
   optional per-list same-day continuation.
2. Automatic, self-healing reading-day rollover.
3. Offline, installable PWA behavior.
4. Local IndexedDB persistence with schema versioning.
5. Google sign-in and UID-private Firestore synchronization so clearing local
   browser data or changing devices does not erase progress.
6. Read-only session history with chapter links and completion status.
7. JSON export, a preview before restoring a validated backup, and confirmed reset.
8. Settings checks for an existing persistent storage grant. It offers a request
   where supported and explains when the browser declines or lacks support.

Reminders, notes, social features, streaks, charts, and reading-time estimates
are explicitly deferred.

## Data and architecture

The chapter topology is static application data. The reading engine is pure
TypeScript and has no UI, storage, network, or clock dependency: callers supply
the current time and persist returned state. The UI uses Vite and React;
IndexedDB and Firestore access are isolated behind repository boundaries. No
Bible-text API is necessary because the app stores references only.

State consists of a schema version, ten cursor indexes, one active session,
completed session history, and settings. A session stores its reading-date key,
the exact ten core chapter IDs shown, and ten bounded contiguous completion
counts. A count of zero means that list's core chapter is unread, one means only
the core chapter is complete, and a larger count includes consecutive
additional chapters. IndexedDB and its write-ahead journal partition this state
into one guest scope and one scope per Firebase UID. Backup import must validate
the schema, count bounds, and timeline integrity before replacing only the
active profile.

Cloud state is encoded into one compact, atomically replaced document containing
the current state and bounded history. Each record is scoped to the
authenticated user's UID by Firestore Security Rules. Only a verified Google
identity whose UID matches `/users/{uid}` may access that document. A first
explicit sign-in adopts guest progress when no local account or cloud state
exists. Later sign-ins compare monotonic revisions: the newer copy wins, while
divergent copies at the same revision require an explicit device-or-cloud
choice. Version 1 per-session cloud records remain readable only for automatic
migration. Firestore's browser cache is memory-only; IndexedDB remains the
durable offline store.

## Acceptance criteria

- With no guest, account, legacy, or cloud state, a fresh profile shows the ten
  Day 1 references. Adopting a progressed guest profile preserves that progress
  instead of resetting it.
- Existing persisted progress is preserved through the profile migration and
  is not replaced by a new Day 1 state.
- Checking Matthew 24 does not replace it with Matthew 25 in the active core
  session.
- Completing Matthew 24 plus two additional Gospel chapters keeps all three
  visible for that session and starts the next reading day at Matthew 27. An
  unchecked Job 24 remains Job 24. These chapters illustrate cursor behavior
  and are not the new-profile default.
- The daily milestone remains 10/10 regardless of additional reading, while a
  separate total records every additional chapter.
- Revealing a continuation group, refreshing before completing it, or tapping
  an already-handled stale control never records another chapter.
- Returning Monday after a Friday session makes exactly one Monday session and
  adds no Saturday or Sunday history.
- Acts 28 advances to Acts 1; every other list loops in the same way.
- Same-day continuation can cross a list boundary and can retain a completed
  full loop because the session stores a count rather than only its end cursor.
- At the default boundary, 3:59 a.m. belongs to the previous civil date and
  4:00 a.m. belongs to the new civil date.
- Repeated rollover checks within a reading day are idempotent.
- The engine never advances a cursor solely because multiple dates elapsed.
- Core, additional and historical chapter links use ESV.org across devices.
  The Apple Books shortcut points to the edition, without a chapter position.
- A first explicit Google sign-in adopts guest progress only when the account
  has no existing local or cloud state; signing in after local data is cleared
  restores that account's cloud state instead.
- Pending guest adoption survives an offline failure or reload. Its first cloud
  write is create-if-absent, so an existing or concurrently created account
  document wins and cannot be overwritten by guest-derived progress. Multiple
  open tabs share a short-lived explicit-sign-in intent so none can seed Day 1
  ahead of the initiating tab's guest adoption.
- Switching accounts loads a distinct UID-scoped local profile. Signing out
  hides the account profile and restores the guest profile without deleting
  either one.
- Returning to a signed-in computer checks the server before allowing another
  reading mutation; newer phone progress replaces its older device copy, and a
  date rollover alone cannot make the older copy win.
- Rapid taps persist in invocation order in the active IndexedDB profile. When
  online they are submitted immediately; when offline, later reconciliation
  uploads the newer durable local revision.
- A reading mutation at or after a newly reached reading-day boundary first
  rolls the session forward and does not apply a stale control from the prior
  screen to a different chapter.
- Guest progress is not silently merged into an existing account; both local
  profiles remain intact. Equal-revision divergence within one account still
  requires an explicit device-or-cloud choice.
- Unauthenticated clients, non-Google identities, unverified identities, and
  one signed-in user attempting to access another user's UID path are denied by
  Firestore Security Rules.

## Canonical source

List membership and ordering follow Professor Grant Horner's published
[Ten Lists Bible Reading System PDF](https://www.masters.edu/wp-content/uploads/2022/06/professor_grant_horners_bible_reading_system.pdf).
