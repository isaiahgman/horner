# Working on Horner

Keep this phone-first reader quiet. Only completed chapters advance the ten
independent lists. Keep rows stable during a session, History read-only and skipped dates
empty. Preserve existing progress. Leave new metrics and reminders out of scope.

See [design decisions](docs/decisions.md) for why. Start with the reader-visible outcome and the smallest test that could disprove
it. Use [pstack](docs/pstack.md) for nontrivial work. Open the relevant row
below and follow [verify-horner](.agents/skills/verify-horner/SKILL.md) for
each change. Prefer removing an obsolete path to adding another rule.

| Task | Start here | Check |
| --- | --- | --- |
| Setup or UI | [README](README.md#development), [product contract](docs/product-spec.md) | Test the changed interaction in both browsers. |
| Reading engine | [State transition](docs/architecture.md#state-transition) | Keep time explicit and rollover local. Test the transition in `src/domain`. |
| Modules | [Change guide](docs/architecture.md#changing-one-feature) | Keep rendering in views and persistence at App. Regenerate and review the graph after import changes. |
| Storage or sync | [Lifecycle](docs/lifecycle.md), [failure cases](docs/failure-matrix.md) | Pass the original previous state to guarded saves. Upload only accepted writes. Preserve offline reading, independent JSON recovery and old formats. |
| Dependencies | [Maintenance](docs/maintenance.md) | Audit the updated tree. |

## Boundaries

- Use synthetic profiles. Never record secrets or personal reading data.
  Isolate guest and UID storage. Require verified Google ownership at
  `/users/{uid}` and keep Firestore’s browser cache in memory.
- Stay on [Spark](docs/architecture.md#free-tier-and-security-boundaries).
  No billing, paid services or hosted [QA previews](docs/qa-previews.md)
  without owner approval. Never reuse production credentials for QA.

## Delivery

For implementation requests, review your PR, resolve findings, check its
final head and merge through production unless the owner specifies an earlier
stop. Respect required checks and human approvals. Exclude review-only tasks
and unrelated PRs. Merging to `main` deploys rules and Pages. Follow
[release safety](docs/release-safety.md), verify the live build and changed
flow as a guest, then report URL, build and any gaps. Update the product
contract or [architecture](docs/architecture.md) when a decision changes.
