# Horner architecture audit

[Full audit and original diagram](https://github.com/isaiahgman/horner/blob/84c663117051f8817fdc938d45b51d585cc0a7c3/docs/architecture-audit.md)
· [Current graph](dependencies.md) · [Design decisions](decisions.md)

[PR 46](https://github.com/isaiahgman/horner/pull/46) separated reading views
from account orchestration and added import checks. The graph cannot show
the following runtime contracts.

| When changing | What can break | Evidence |
| --- | --- | --- |
| Lazy cloud import | QA substitutes the adapter at build time. Browser fixtures intercept the production chunk. | [QA isolation](qa-preview-build.md), [synthetic account](../e2e/synthetic-account.ts) |
| Storage paths or codecs | Moving files can bypass rollback checks. Guest journals also use the cloud codec. | [Rollback boundary](release-safety.md), [recovery cases](failure-matrix.md) |
| Concurrent writers | Two tabs can share a revision with different progress. Older clients can miss device version guards. | [Interrupted writes](architecture.md#concurrent-tabs-and-interrupted-edits) |
| Account switches | An old operation may outlive a new sign-in, even with the same UID. | [Lifecycle review](lifecycle.md), [browser tests](../e2e/account-isolation.e2e.ts) |

## Remaining risks

- Independent offline devices can lose divergent edits at unequal revisions.
  [Trace the example](failure-matrix.md#what-happens-if-two-devices-diverge)
  before changing copy selection. An intentional undo rules out taking the
  maximum count.
- Equal-revision comparisons rely on canonical field order. Exercise both
  device and cloud decoders when changing a format.
- Measure [large histories](performance.md) and [Firestore calls](firestore-usage.md)
  before changing the single-document model.
