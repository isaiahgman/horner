# Horner agent guidance

This repository is a personal, phone-first Bible reading tracker. Preserve its
quiet, self-healing behavior; it is not a calendar, backlog manager, or streak
application.

## Read first

1. Read `README.md` for setup and deployment constraints and
   `docs/product-spec.md` for user behavior and acceptance criteria.
2. Start with [the module map](docs/architecture.md#system-shape). Read the
   relevant lifecycle or release section before changing storage, sync,
   rules, rollover or deployment. [The audit](docs/architecture-audit.md)
   records tradeoffs, risks and regression targets.
3. On the owner's workstation only, consult
   `/Users/isaiahgathala/projects/context/README.md` if available for shared
   machine conventions. Repository instructions are self-contained.

Keep project decisions here. Only reusable machine facts belong in the
shared context. Never record secrets or personal reading data in either place.

## Applying pstack

Use [Horner’s pstack workflow](docs/pstack.md) for nontrivial work. Start with
the reader-visible contract and the smallest way to disprove it. For each
independently reviewable change, run [verify-horner](.agents/skills/verify-horner/SKILL.md).
Report what you observed, including any verification gap.

## Non-negotiable product invariants

- There are ten independent, looping chapter cursors.
- Only completed reading advances a cursor; elapsed dates never do.
- Each session fixes the ten cursor positions, the goal (1–30, default 10)
  and a rotating starting list. A list may have zero or more planned chapters.
  Preserve contiguous completion within each list and count optional extras
  after that list's planned chapters.
- Checking a core or additional chapter must not replace it under the reader's
  finger during the current reading session.
- The daily milestone uses the session's own goal. Additional chapters are
  reported separately and never inflate that denominator.
- On rollover, each list advances by exactly the contiguous number of chapters
  recorded for it; an unread list stays put.
- Skipped days produce no sessions, backlog, catch-up count, or missed-day
  warning.
- Reading dates use the configurable local-time boundary, defaulting to 4 a.m.
- A fresh guest or account profile begins at Day 1 of every list, as documented
  in `docs/product-spec.md`. Never reset or overwrite an existing persisted
  profile merely because this default changes.

Changes to chapter sequences, rollover behavior, or state transitions require
focused state-machine tests. Keep the reading engine pure: no React, IndexedDB,
Firebase, browser APIs, or implicit clock access in domain code.

## Persistence and security

- IndexedDB is the immediate local store and must continue working offline.
  Keep guest progress and each Firebase UID in separate local profiles.
  Pass the original previous state object into guarded writes. Submit changes
  to cloud only after local acceptance. Test cross-tab behavior with
  `e2e/concurrent-reading.e2e.ts` and `e2e/interrupted-recovery.e2e.ts`.
  Cover journal replay, stale choices and scoped archives in `database.test.ts`.
- Firestore is the durable recovery/synchronization copy after Google sign-in.
  Signing out must switch to the guest profile and hide the signed-in profile
  from the application UI without deleting it.
- Firebase web configuration is public client configuration, not a secret.
  Authorization belongs in Authentication and `firestore.rules`.
- Do not weaken the Firestore requirement that a verified Google user may read
  and write only `/users/{their own uid}`. Keep Firestore's browser cache in
  memory so an account document is not retained in a shared persistent cache.
- Preserve validated JSON export/import as an independent recovery path.
- Keep the project on Firebase Spark. Do not attach billing or enable Cloud
  Functions, Storage, point-in-time recovery, phone authentication, or another
  paid Google Cloud service without the user's explicit approval.
- Spark supports multiple independent readers but has finite project-wide
  quotas; never describe it as infinite or design a feature that assumes
  unbounded reads, writes, accounts, or storage.
- GitHub Pages hosts the production PWA. Optional Firebase Hosting QA previews
  use only a separately approved, unbilled QA project, guest-only synthetic data,
  and the reviewed opt-in publisher. See `docs/qa-previews.md`; never reuse
  production deployment access or enable QA publication without owner approval.
- Do not add a nightly rollover job. Rollover is local and demand-driven because
  elapsed time alone never advances reading progress.

## Working agreement

- Prefer small, direct changes over new infrastructure or abstractions.
- Keep the default home screen centered on the planned chapters; new metrics,
  reminders, accounts, or social features are out of scope unless requested.
- Keep rendering in views and persistence at the App boundary. Use
  `setPlannedCompletion` for planned rows and the additional commands for extras.
  Preserve the lazy cloud import and separate commit-only import/reset path.
- Run `npm run graph` after changing production imports. Review and commit
  `docs/dependencies.md` with the code. Fix boundary and cycle violations
  before committing. Rules and fixtures live in `scripts/architecture*.mjs`.
- Run `npm run check` for code changes and `npm run build` for changes that can
  affect production output. Run `npm audit` when dependencies change.
- Run `git diff --check` before committing documentation-only changes.
- When the owner asks for a fix or implementation, follow it through
  production by default. Unless the owner specifies a different stopping point,
  review your own PR, resolve findings, verify checks on its final commit and
  merge it into `main` without waiting for a separate merge request. Respect
  branch protections and required human approvals. Keep review-only tasks
  and unrelated PRs out of this workflow.
- Direct commits to `main` are supported for this personal repository.
  When asked to stop before deployment, keep the work on a branch.
  Merging or pushing `main` deploys Firestore rules and GitHub Pages. Follow
  [release safety](docs/release-safety.md), monitor the workflow and verify
  the live build and changed behavior using synthetic guest data. Report the
  live URL and build, or the specific blocker if deployment is incomplete.
- Update durable architecture or operational decisions in `docs/architecture.md`
  and product behavior in `docs/product-spec.md`.
