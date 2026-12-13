# Horner architecture audit

Baseline [ab8531a](https://github.com/isaiahgman/horner/commit/ab8531a) ·
[Current module map](architecture.md#system-shape) ·
[Current dependency diagram](dependencies.md) ·
[Original diagram](#original-dependency-diagram)

## Assessment

Keep a modular monolith. A single reader needs immediate offline writes and
an optional recovery copy. A pure TypeScript engine, explicit backup
validation, scoped Dexie store, memory-only Firestore adapter and authenticated
rules already support that model. Vite bundles React and the service worker
as one release. The largest hazard was changing a reading interaction in
the same component that coordinates account switches and recovery.

The independent reviews covered architecture, imports, domain behavior,
storage, testing and contributor workflow. The audit traced the production
entry point, tap → journal → IndexedDB → cloud, startup in reverse, file
replacement, rollover and the QA and release paths. It used synthetic
profiles only. Live account settings and console permissions were outside
this review.

## Priorities and decisions

Cost is relative to this repository. Small changes have a focused contract
and test. Medium changes span several modules or need browser verification.
Large changes require coordination across durable stores or clients.

| Priority | Evidence and impact | Cost | Action |
| --- | --- | --- | --- |
| High | A stale reconnect could upload guest progress after a second tab cleared the claim at the initial checkout (9151c8d). | Medium | Reproduced both cleared and replaced claims. PR 45 independently added the guard upstream. Preserve it and test both cases plus unchanged recovery through a transient metadata failure. |
| High | App selected first vs later planned rows with different commands. Test-only totals subtracted one chapter per list. At goal 15 the second Matthew could be mistaken for an extra. | Small | Move planned completion into the engine. Guard extra append/undo at the full assignment, remove obsolete private helpers and share goal and rotation range checks across decoders and input. |
| High | Two tabs could overwrite progress with a stale tap, confirmed reset or delayed account setup. Revision checks miss divergent edits of equal revision. | Large | Reproduced with shared browser storage. Compare profile version and setup claim in one IndexedDB transaction, guard crash recovery and submit only accepted changes. Pause a losing tab for reload. |
| Medium | `App.tsx` mixed reading layout, focus, history and persistence. History needed a render callback from App. | Medium | Extract Today, chapter rows and shared formatting. History renders its own details. Keep the continuation hook above conditional tabs. The view extraction preserves layout, CSS and the reading schema. |
| Medium | App and reconciliation both selected a winner. Equal copies could serialize 10,000 sessions twice. The QA adapter imported production types. | Small | Share the account and loaded-state contracts. Compare revisions first. Resolve once, ask only on conflict, then read the clock. Reuse the active-profile guard after awaits. |
| Medium | Two journaled writers duplicated scope checks and cleanup. Destructive replacements deliberately have different failure semantics. | Small | Share the transaction guard. Keep import/reset commit-only and journal recovery in the device adapter. Require explicit time for file validation. |
| Medium | Strict compiler checks excluded Playwright and emulator files. Duplicated lifecycle harnesses and unenforced domain rules made drift hard to see. | Medium | Expand TypeScript coverage, share typed synthetic fixtures and add tested architecture checks to the existing CI command. |
| Low | The agent guide assumed a machine-specific file. The UI map still mentioned focus mode. | Small | Make the repo self-contained and link change paths, test targets and generated imports from the existing guides. |

## Daily chapters as a change exercise

The requested hypothetical feature shipped in [PR 44](https://github.com/isaiahgman/horner/pull/44)
before this audit. No new setting or plan was added. The actual change from
`dcdc8a1` to `9151c8d` touched 35 files (+1,958/−489), including account
setup and recovery. That is the whole merge, an upper bound on feature scope.

[PR 45](https://github.com/isaiahgman/horner/pull/45) landed during this audit.
It reduced new goals to 1–30 while preserving archived goals through 100.
It also protected provisional accounts and stale welcome tabs. [PR 47](https://github.com/isaiahgman/horner/pull/47)
reused the welcome picker in Settings. [PR 48](https://github.com/isaiahgman/horner/pull/48)
added a Welcome appearance control. [PR 49](https://github.com/isaiahgman/horner/pull/49)
shared the appearance slider with Settings. The baseline includes all four
changes. The picker, settings,
active plan, old backups, journal and cloud fields have different read and
write constraints. The shared predicates accept the legacy limit only where
callers explicitly request it.

From the earlier fixed-ten version, this would have been a **high-risk,
cross-layer change**. A Settings input alone could silently reinterpret
history. The critical decisions were which plan belongs to a session and
when a preference takes effect.

| Change surface | Failure to guard | Regression evidence |
| --- | --- | --- |
| Allocation, sequence and rotation | Lists with zero assignments advance, a gap is accepted, or skipped days rotate the plan | `domain/state.test.ts` covers the goal range and starts, loops, idempotence, rollover and stale offsets. Timezone tests cover DST and date jumps. |
| Picker, Today, History, preview | A mid-day edit rewrites today's denominator, extras inflate progress, or History shows the wrong passage | `e2e/plan.e2e.ts` covers 1, 2, 15 and 30, deferred changes, undo, rollover and exact extra links. Continuation and layout suites cover focus and stable rows. |
| Backup and journal | A new default resets a profile, or an old writer replaces the new format | Domain v3 reads v1–2. Database v3 isolates the old table. Journal v6 requires a matching device version and setup claim. Exercise backup, database and browser storage-recovery tests. |
| Cloud and selection | A plan at revision zero is mistaken for an empty profile, old records get rejected or the document exceeds limits | Cloud v4 migrates v1–3. Check codec, reconciliation and emulator fixtures including authorization, downgrade rejection and 10,000 days. |

Today a new quick-pick value within 1–30 is a small picker and browser-test
change. A new allocation algorithm remains expensive. Historical assignments
are reconstructed from the saved goal, start and topology. Changing the
meaning of those fields needs a versioned interpretation, compatibility
fixtures and a rules rollout plan. The same caution applies to list order,
which defines positions in compact arrays. Preserve session snapshots and
never infer an old plan from current preferences.

## What the graph shows

| Metric | Baseline | Initial refactor (60807c8) | After lifecycle review |
| --- | ---: | ---: | ---: |
| Production TS/TSX modules | 21 | 26 | 29 |
| Unique internal importer → dependency pairs | 48 | 67 | 75 |
| Cycles including type and lazy edges | 0 | 0 | 0 |
| Direct internal dependencies of App | 17 | 18 | 21 |
| Direct consumers of state / lists | 9 / 7 | 13 / 11 | 14 / 11 |
| App lines | 2,037 | 1,524 | 1,371 |

The extra edges expose dependencies of the extracted views, recovery screen and device journal. The
gain is isolation. A History detail edit can now stay in History and shared
rows without entering account setup. App still has high fan-out. The engine
and list topology have high fan-in, so changing a ubiquitous field still
deserves compatibility review.

Both graphs use the same [TypeScript scanner](../scripts/architecture.mjs).
It deduplicates static, type, re-export and literal dynamic edges within
`src`, excluding declarations, tests, styles and external packages. The
original source triggers four current diagnostics (two Firebase type imports,
QA's production adapter import and the backup clock). The current graph has
none. Import checks cannot see every alias of a browser global, mutable ref,
storage key, DOM selector or generated asset.

### Contracts outside the graph

- `vite.qa.config.ts` matches a particular App import. Browser tests intercept
  the lazy `cloud-*.js` chunk. Moving the loader requires verifying the
  emitted production and QA bundles. QA also needs its own storage namespace.
- `scripts/release_safety.py` checks paths under `src/domain` and `src/data`
  plus rules. Moving persistence code elsewhere can silently narrow rollback
  protection. This change itself crosses that boundary. Use a reviewed forward
  fix or source revert if necessary.
- CSS, focus restoration and onboarding tests assume stable DOM structure.
  Appearance belongs to the browser. The view state and open continuation
  batches belong to the active UI, outside reading data.
- Firestore rules independently enforce shape and access. Client normalization
  also checks dates and timeline continuity. A cloud codec change affects
  guest journal replay even on a device that never signs in.

## Follow-up on concurrent profile access

Two Chromium cases failed on the audited branch before the fix. A guest
could commit an unrelated chapter or reset against another tab's old
snapshot. An unconditional upload could also promote a stale branch after
several rapid edits. A higher-revision-wins rule would still misclassify
equal revisions and could reject a valid lower-revision cloud restore.

The [device write contract](architecture.md#concurrent-tabs-and-interrupted-edits)
now covers saves, startup replay, rollover, cloud reconciliation, claim
promotion and destructive changes. An unchanged refresh checks ownership
without invalidating a second reader. Storage tests simulate a crash after
the first of two taps, a stale journal, failed replay and a subsequent retry.
Browser tests cover both guest cases, an authenticated tap, a delayed first
cloud read and retry after a failed device transaction.

A follow-up reproduced a different failure in both guest and account profiles.
Two interrupted tabs could leave equally eligible journals. Reading the
first and clearing both erased an edit. The [recovery flow](architecture.md#choosing-between-interrupted-writes)
now preserves each distinct copy and lets the reader decide. Browser tests
parse the downloads, check sign-out isolation, race two choices and verify
that deleting an archive leaves the active profile intact.

An additional regression exercises a third tab advancing the durable parent
before the next open. Previously this could silently discard two interrupted
branches. Both the winning local save and a changed cloud reconciliation
now archive competing copies in the same transaction as the winning state.
See [failure coverage](failure-matrix.md) for the boundaries, including
independent edits on separate devices.

## Residual risks and triggers for further work

1. **Competing writers.** Refresh all open tabs on upgrade. Older versions
   sharing the same IndexedDB table can still write without the guard.
   Separate offline devices have no merge protocol. Consider operation-level
   merging only if simultaneous editing becomes a product requirement.
   Recovery depends on browser storage retaining the journals. Download
   important recovered copies before clearing browser data.
2. **Profile orchestration.** [Account opening](lifecycle.md) now distinguishes
   waiting, provisional, established and superseded sessions. App retains locks,
   pending writes, replacement dialogs and Settings. The shared harness
   still observes React internals. For the next sync change, add a synthetic
   browser case first, then extract one lifecycle operation at a time.
   Keep release checks aligned. Remove or migrate the remaining first-row
   fixture helpers and test-only history correction paths only after deciding
   whether correction is supported. History remains read-only.
3. **Operational visibility and scale.** [Session diagnostics](architecture.md#diagnosing-sync-problems)
   show fixed error categories without personal data. Check [large histories](performance.md)
   and [Firestore operations](firestore-usage.md) before changing the data
   model. Reconciliation still assumes canonical field order when comparing
   equal revisions. Keep SDK upgrades separate and [revisit overrides](maintenance.md)
   as parent packages change.

## Verification record

The following results cover the initial refactor through `60807c8`.
For later changes, use the verification run associated with the actual head.

On Node 22.24.0 with locked dependencies, the initial checkout passed
strict type checking, 230 Vitest cases and the production build. The new
plan characterization passed on the original bundle. After PR 45, the
unmodified updated base passed type checking and 271 Vitest cases.
An earlier WebKit startup timeout cleared on a full run without retries.
Between changes we ran the domain, account, plan, layout, recovery and
negative boundary cases.
Independent review compared planned and additional actions with the old
UI across all goals and starts, challenged the transfer behavior, and
prompted coverage for the exact History link, implicit JSX and glob imports.
A differential review against PR 45 matched 1,000 saved goal/start
combinations and 4,650 eligible planned rows. After PR 47, we rechecked
the original graph, covered Settings deferral and verified that revealed
chapters survive navigation. Independent review of the concurrency change
caught retry and sync-status edge cases before final verification. The
diagram check then caught the new appearance dependency in the proposed
merge with PR 48 and again with PR 49. We regenerated both diagrams on the new base.

| Local gate on the revised code | Result |
| --- | --- |
| `npm run check` | 26 modules, current graph, strict compiler, 305 passing Vitest cases including five architecture fixtures |
| `npm run test:rules` | 22 passed separately in the demo emulator with Java 21 and Firebase CLI 15.26.0. These are skipped in ordinary Vitest runs. |
| Production build and browser suites | Build passed. The PR gate runs 69 cases each on Chromium and WebKit, including three interrupted recovery cases. |
| Isolated QA build | Build passed. Four browser cases passed. Publisher validation accepted all 20 static files using local test metadata. |
| Release and publisher safeguards | 37 release and 33 QA Python tests passed |
| Dependency and patch hygiene | `npm audit` reported zero vulnerabilities. No lockfile changes. `git diff --check` passed. |

The tests used emulated phone viewports, temporary WebKit libraries and
synthetic accounts. They do not verify physical Safari, live Google sign-in,
production quotas or simultaneous real clients. No deployment is needed for
these checks.

## Design basis

- [OpenAI, Harness engineering](https://openai.com/index/harness-engineering/)
  informed the short repository map, actionable diagnostics, failing
  fixtures and generated graph check. Existing read-only PR verification,
  Dependabot and release gates already provide the automation surface.
- Martin Fowler's [Presentation Domain Separation](https://martinfowler.com/bliki/PresentationDomainSeparation.html)
  and [Monolith First](https://martinfowler.com/bliki/MonolithFirst.html)
  support putting transition rules behind testable functions and retaining
  one deployment. No router, state library or dependency container is needed.
- [React state preservation](https://react.dev/learn/preserving-and-resetting-state)
  explains why moving continuation state below a conditional mount would
  lose it. [Firestore transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)
  explain retry and offline constraints on account creation.
- [TypeScript module resolution](https://www.typescriptlang.org/docs/handbook/modules/reference.html)
  explains how the scanner resolves `.js` imports to TypeScript. Strict
  compiler checks including [unused locals](https://www.typescriptlang.org/tsconfig/noUnusedLocals.html)
  plus focused architectural linting cover current needs. Revisit a broader
  linter if recurring problems justify another toolchain.

## Original dependency diagram

Frozen at `ab8531a`. Arrows point from importer to dependency.
[Compare the generated current diagram](dependencies.md).

```mermaid
graph LR
  m_App_tsx["App.tsx"]
  m_AppearanceSlider_tsx["AppearanceSlider.tsx"]
  m_Engraving_tsx["Engraving.tsx"]
  m_HistoryView_tsx["HistoryView.tsx"]
  m_PlanPicker_tsx["PlanPicker.tsx"]
  m_StoragePreference_tsx["StoragePreference.tsx"]
  m_appearance_ts["appearance.ts"]
  m_data_cloud_codec_ts["data/cloud-codec.ts"]
  m_data_cloud_config_ts["data/cloud-config.ts"]
  m_data_cloud_preview_ts["data/cloud-preview.ts"]
  m_data_cloud_refresh_events_ts["data/cloud-refresh-events.ts"]
  m_data_cloud_ts["data/cloud.ts"]
  m_data_database_ts["data/database.ts"]
  m_data_reconcile_ts["data/reconcile.ts"]
  m_domain_backup_ts["domain/backup.ts"]
  m_domain_bible_links_ts["domain/bible-links.ts"]
  m_domain_lists_ts["domain/lists.ts"]
  m_domain_state_ts["domain/state.ts"]
  m_main_tsx["main.tsx"]
  m_pwa_updates_ts["pwa-updates.ts"]
  m_qa_preview_ts["qa-preview.ts"]
  m_App_tsx --> m_AppearanceSlider_tsx
  m_App_tsx --> m_Engraving_tsx
  m_App_tsx --> m_HistoryView_tsx
  m_App_tsx --> m_PlanPicker_tsx
  m_App_tsx --> m_StoragePreference_tsx
  m_App_tsx --> m_appearance_ts
  m_App_tsx --> m_data_cloud_config_ts
  m_App_tsx --> m_data_cloud_preview_ts
  m_App_tsx --> m_data_cloud_refresh_events_ts
  m_App_tsx --> m_data_cloud_ts
  m_App_tsx --> m_data_database_ts
  m_App_tsx --> m_data_reconcile_ts
  m_App_tsx --> m_domain_backup_ts
  m_App_tsx --> m_domain_bible_links_ts
  m_App_tsx --> m_domain_lists_ts
  m_App_tsx --> m_domain_state_ts
  m_App_tsx --> m_qa_preview_ts
  m_AppearanceSlider_tsx --> m_appearance_ts
  m_HistoryView_tsx --> m_domain_state_ts
  m_PlanPicker_tsx --> m_AppearanceSlider_tsx
  m_PlanPicker_tsx --> m_Engraving_tsx
  m_PlanPicker_tsx --> m_appearance_ts
  m_PlanPicker_tsx --> m_domain_lists_ts
  m_PlanPicker_tsx --> m_domain_state_ts
  m_PlanPicker_tsx --> m_qa_preview_ts
  m_appearance_ts --> m_qa_preview_ts
  m_data_cloud_codec_ts --> m_domain_backup_ts
  m_data_cloud_codec_ts --> m_domain_lists_ts
  m_data_cloud_codec_ts --> m_domain_state_ts
  m_data_cloud_preview_ts --> m_data_cloud_config_ts
  m_data_cloud_preview_ts --> m_data_cloud_ts
  m_data_cloud_preview_ts --> m_domain_state_ts
  m_data_cloud_ts --> m_data_cloud_codec_ts
  m_data_cloud_ts --> m_data_cloud_config_ts
  m_data_cloud_ts --> m_domain_state_ts
  m_data_database_ts --> m_data_cloud_codec_ts
  m_data_database_ts --> m_domain_backup_ts
  m_data_database_ts --> m_domain_state_ts
  m_data_database_ts --> m_qa_preview_ts
  m_data_reconcile_ts --> m_domain_lists_ts
  m_data_reconcile_ts --> m_domain_state_ts
  m_domain_backup_ts --> m_domain_lists_ts
  m_domain_backup_ts --> m_domain_state_ts
  m_domain_bible_links_ts --> m_domain_lists_ts
  m_domain_state_ts --> m_domain_lists_ts
  m_main_tsx --> m_App_tsx
  m_main_tsx --> m_appearance_ts
  m_main_tsx --> m_pwa_updates_ts
```
