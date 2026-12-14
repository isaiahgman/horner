---
name: verify-horner
description: Verify a Horner change before review, merge or release. Select regression tests and check the actual reader experience with synthetic data.
---

# Verify Horner

Work from the repository root. Identify the base and head, read their diff
and name one observation that would disprove the change. Use synthetic data
in an isolated profile. Keep personal backups and raw user records out of logs.

1. Pick the affected rows of [the failure matrix](../../../docs/failure-matrix.md).
   Reproduce a bug on the base, then run the same probe on the fix. For a
   refactor require the same behavior on both. Use a clean worktree for
   comparisons when another task is active.
2. Run the smallest matching test first. Examples follow. A skipped emulator
   suite in Vitest needs its own run. Rebuild before browser tests.

   | Change | Probe |
   | --- | --- |
   | Plan, continuation or date | `npm test -- src/domain` then `npm run build && npm run test:e2e -- plan.e2e.ts` |
   | Backup or sync | `npm test -- src/domain/backup.test.ts src/data src/App.lifecycle.test.tsx` and `npm run test:rules` |
   | Journal or cross-tab writes | `npm run build && npm run test:e2e -- concurrent-reading interrupted-recovery` |
   | Phone layout or PWA | Build, then run the affected file in both `npm run test:e2e` and `npm run test:e2e:webkit`. Inspect the changed flow in [guest QA](../../../docs/qa-preview-build.md). |
   | Import rules | `npm test -- scripts/architecture.test.mjs` with both allowed and rejected fixtures |
   | Release or QA scripts | `python3 -I -m unittest discover -s scripts -p '*_test.py'` |

3. Review generated edges after `npm run graph` for changed imports. Run
   `git diff --check`, `npm run check` for code and `npm run build` for
   production changes. Follow [the full release gates](../../../docs/release-safety.md)
   before merging. Check the PR head again after any new push.
4. Record the revision, commands, actual outcomes and limits. If shipping,
   compare the deployed build in Diagnostics with the merge commit and
   exercise the changed flow. Distinguish emulator, browser and physical
   device results. Leave unrelated branches and reader data alone.
