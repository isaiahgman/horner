# Product specification: Horner

## Purpose

Horner is a quiet, phone-first reading companion for Professor Grant Horner's
Ten Lists Bible Reading System. It always answers one question for each list:
"What is the next unread chapter?" It must never describe the reader as behind
or create catch-up work because time passed.

## Core model

- The source of truth is ten independent cursor positions, not a dated plan.
- On a device with no saved profile, ask how many chapters to read each day.
  Accept whole numbers 1–30, defaulting to 10. Existing profiles keep their
  progress. Changing the goal applies immediately on an untouched day, or on
  the next reading day once a chapter has been checked. A changed goal starts
  the rotation at list 1 without resetting any cursor.
- Each full ten assigns one chapter per list. Assign the remainder to a run
  of consecutive lists, wrapping after Acts. On a day with any reading, move
  the start forward by that remainder at rollover. Empty days keep the same
  start. At 2 the groups run 1–2, 3–4, 5–6, 7–8, 9–10. At 15 the double
  assignments alternate between lists 1–5 and 6–10.
- Finish a list's planned chapters in sequence to unlock optional consecutive
  chapters from that list. Undo only the latest chapter within a list.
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

Today shows a completed count and the planned chapters in
list order. Each row has a checkbox and linked chapter reference. Every
chapter link opens the matching passage on ESV.org in a new tab. A separate
Apple Books shortcut on Today opens the ESV Reader’s Bible edition. Checking a
planned row leaves all references in place for the entire session. The count
and progress bar reflect planned chapters. Goals above 20 use a continuous bar.
Additional chapters have a separate total. Completion summaries appear below the list so a checkmark never
moves the next tap target or obscures it with a notification. Both the chapter
reference and its arrow open the passage. The checkbox and continuation
control have separate touch targets. Tapping the device or cloud status opens
Settings. Switching tabs opens the new view at the top and moves keyboard
focus to its heading. Closing a restore preview returns focus to Import.

The layout follows the available window, including iPad Split View beside
Apple Books. Below 600 CSS pixels, the date and olive grove sit above the
readings and navigation stays at the bottom. At the end of Today's list, the
reading-day note sits just above the fade behind the navigation.
Wider panes place the illustration,
date, Apple Books shortcut and progress alongside the list, with navigation
in the masthead. The navigation stays in reach while scrolling, and the
reading summary stays visible when the window is tall enough. In wide browser
tabs, collapsing the address bar keeps the spacing above and below navigation
even. Installed and fullscreen views retain the device's top safe area.
Short landscape windows use a smaller heading and illustration.
Changing the window size preserves checked chapters and expanded lists.
From 600 CSS pixels, Settings places account and reading preferences beside
backup, storage and reset controls. Narrower windows stack them.
The illustration and both styles of EB Garamond are bundled for offline use.

**Change daily chapters** in Settings opens the welcome picker with the saved
goal selected, including any scheduled change. It explains when the new goal
will apply. Only **Save changes** commits the selection. Cancel or Escape
discards the draft and returns focus to the Settings button that opened it.

Dark is the default appearance. On Welcome, readers can tap or slide between
Dark and Light without changing their chapter selection. The choice applies
immediately. Settings uses the same slider with three choices in order,
Dark, Light and System. System stays selected as the device changes between
light and dark. Welcome shows the current device palette. The preference is
local to this browser and independent of reading backups and cloud profiles.
Open tabs share the latest preference.

Navigation, the Apple Books shortcut, the chapter presets and both appearance
sliders use translucent glass. They fall back to solid surfaces
when the browser reports reduced transparency, increased contrast or lacks
backdrop filters. Selection highlights move only when the reader allows motion.

The final planned row of a completed list offers a continuation control. Opening it reveals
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
planned count against that day's goal plus a separate additional count, and can reveal the
planned results and exact additional references. The newest 30 dated summaries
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
explicit first sign-in with guest transfer checked may adopt guest progress only when that account has no
existing account or cloud state.

In Settings, **Backup and storage → Diagnostics** starts collapsed. Show the
build identifier, device save status and cloud status. For a signed-in
reader also show the last successful sync in this session and any active
failure category. Keep this information in memory. Do not expose account
identifiers, chapter details, credentials or raw errors in Diagnostics.

## MVP scope

1. Flexible daily goal, sequential controls within each list, and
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
the ten starting chapter IDs, goal and rotation, and ten contiguous completion
counts. The number of planned chapters in each list caps its contribution
to the progress bar. Further completions count as extras. IndexedDB and its write-ahead journal partition this state
into one guest scope and one scope per Firebase UID. Backup import must validate
the schema, count bounds, and timeline integrity before replacing only the
active profile.

Cloud state is encoded into one compact, atomically replaced document containing
the current state and bounded history. Each record is scoped to the
authenticated user's UID by Firestore Security Rules. Only a verified Google
identity whose UID matches `/users/{uid}` may access that document. A first
explicit sign-in with consent adopts guest progress when no local account or cloud state
exists. Later sign-ins compare monotonic revisions: the newer copy wins, while
divergent copies at the same revision require an explicit device-or-cloud
choice. Version 1 per-session cloud records remain readable only for automatic
migration. Firestore's browser cache is memory-only; IndexedDB remains the
durable offline store.

## Acceptance criteria

- With no guest, account, legacy, or cloud state, a reader chooses a goal
  and sees its Day 1 references. Adopting a progressed guest profile preserves that progress
  instead of resetting it.
- Existing persisted progress is preserved through the profile migration and
  is not replaced by a new Day 1 state.
- Checking Matthew 24 does not replace it with Matthew 25 in the active core
  session.
- Completing Matthew 24 plus two additional Gospel chapters keeps all three
  visible for that session and starts the next reading day at Matthew 27. An
  unchecked Job 24 remains Job 24. These chapters illustrate cursor behavior
  and are not the new-profile default.
- The default daily milestone remains 10/10 regardless of additional reading, while a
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
- An opted-in first Google sign-in adopts guest progress only when the account
  has no existing local or cloud state; signing in after local data is cleared
  restores that account's cloud state instead.
- Pending guest adoption survives an offline failure or reload. Its first cloud
  write is create-if-absent, so an existing or concurrently created account
  document wins and cannot be overwritten by guest-derived progress. Multiple
  tabs can coordinate setup, but only the initiating popup can authorize a
  guest transfer to the specific UID it returned. A first sign-in that
  cannot verify the cloud profile offers Retry and Sign out before accepting
  edits. Existing device profiles still work offline.
- Starting twice in separate welcome tabs preserves the first saved plan.
- A goal of 30 schedules three consecutive chapters on each list. Reading
  a fourth from one list counts as extra. Historical goals from the earlier
  100-chapter limit remain visible while active goals are capped at 30.
- Switching accounts loads a distinct UID-scoped local profile. Signing out
  hides the account profile and restores the guest profile without deleting
  either one.
- Returning to a signed-in computer checks the server before allowing another
  reading mutation; newer phone progress replaces its older device copy, and a
  date rollover alone cannot make the older copy win.
- Rapid taps render immediately and persist in invocation order. When
  online, each successful local save goes to the signed-in account. Offline
  changes upload on later reconciliation. A failed local write warns the
  reader and leaves cloud backup pending until a successful retry.
- If a second tab has already changed this profile, prompt the reader to
  reload and try again. A stale edit, import, reset or account setup must
  never replace the newer local record or upload its stale copy.
- A reading mutation at or after a newly reached reading-day boundary first
  rolls the session forward and does not apply a stale control from the prior
  screen to a different chapter.
- When two interrupted tabs leave different valid changes to the same
  device copy, compare them before continuing. Offer JSON downloads and
  keep each recovered copy under that profile in Settings. Deleting an
  archived copy requires confirmation and leaves current progress intact.
  When a third tab saves first, keep competing copies available in Settings
  without replacing the successful save. Identical changes recover automatically.
  While a choice is open, reading and cloud uploads wait for a decision.
  Account setup still requires its server check.
- Guest progress is not silently merged into an existing account; both local
  profiles remain intact. Equal-revision divergence within one account still
  requires an explicit device-or-cloud choice.
- Unauthenticated clients, non-Google identities, unverified identities, and
  one signed-in user attempting to access another user's UID path are denied by
  Firestore Security Rules.

## Canonical source

List membership and ordering follow Professor Grant Horner's published
[Ten Lists Bible Reading System PDF](https://www.masters.edu/wp-content/uploads/2022/06/professor_grant_horners_bible_reading_system.pdf).
