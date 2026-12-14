# AI development with pstack

Horner adapts [Lauren Tan’s pstack 0.15.51](https://github.com/cursor/plugins/tree/0a7e681e52d45436846fd182ca728e7d5b5f7435/pstack)
([@poteto](https://github.com/poteto), MIT). The goal is to make the next
change easier to prove. If Friday’s completion of Acts 28 is replayed after an offline retry,
Monday should still start at Acts 1. Test that before changing rollover.

## Get the full reference

Run `sh scripts/pstack.sh` with Git and network access. It prints a fresh
temporary directory containing the pinned plugin, including its license,
guide, 60 skills, two agent definitions, scripts and automation examples.
Start at `docs/guide/README.md` there. Use `skills/poteto-mode/SKILL.md`
to select a playbook and read just the relevant principle files. A checkout
is reference material. It installs nothing, sets no models and starts no jobs.
The app, CI and offline development work without that download.

For native plugin commands see the pinned README’s Cursor and Claude Code
instructions. Marketplace versions can change. In Codex use AGENTS.md and
[verify-horner](../.agents/skills/verify-horner/SKILL.md) directly. Substitute
local tests and GitHub Actions for unavailable tools. Say which checks ran.
Horner’s privacy, Spark, deployment and user constraints always apply.

## Choose a playbook

These are the files under `skills/poteto-mode/playbooks/`, without `.md`.

| Situation | Playbooks | Evidence to carry forward |
| --- | --- | --- |
| Understand a report | investigation, runtime-forensics, trace-forensics | Trace a synthetic event from view to domain to storage. Find the first wrong value. |
| Change behavior | bug-fix, feature, prototype, visual-parity | Capture a failing case or acceptance example. Compare competing designs on the same phone viewport when the choice is unclear. |
| Simplify | refactoring, multi-phase-plan | Pin current behavior. Delete duplication in independently testable steps. Split new behavior into its own PR. |
| Measure | perf-issue, hillclimb, eval | Use the [benchmark](performance.md), control input and runtime, explain variance and rerun the baseline. |
| Improve the workflow | authoring-a-skill | Turn a recurring failure into a type, check or regression test first. Test new instructions from a fresh checkout. |
| Deliver | opening-a-pr, babysit, shipping | Review the actual diff, wait for the final head and verify the [release](release-safety.md) before the next merge. |
| Work unattended | autonomous-run, autopilot-full, autopilot-stack, pause-safely, session-pickup, worktree-cleanup | Keep a checkpoint with base, head, evidence, unresolved risks and next probe. Resume from current GitHub state. Remove only worktrees you created and verified clean. |

## Apply the 24 principles

| Decision | Principle files under `skills/principle-…` | Horner practice |
| --- | --- | --- |
| What matters? | experience-first, outcome-oriented-execution, foundational-thinking, redesign-from-first-principles | Start with the reading session. Sketch the simplest valid state and what must remain true after a reload. |
| Which approach? | attack-the-premise, exhaust-the-design-space, fix-root-causes, explain-the-number | Challenge assumptions with a counterexample. Compare alternatives on the same fixture. Check what a timing or failure actually measures. |
| How much code? | laziness-protocol, subtract-before-you-add, minimize-reader-load, migrate-callers-then-delete-legacy-apis | Prefer a single owner. Remove redundant branches and update callers together. Preserve old persisted formats and installed clients. |
| Where does a rule belong? | model-the-domain, type-system-discipline, boundary-discipline, encode-lessons-in-structure | Parse unknown inputs at the edge, model valid transitions in pure TypeScript and enforce module boundaries in the graph checker. |
| Can work overlap? | separate-before-serializing-shared-state, make-operations-idempotent, guard-the-context-window, never-block-on-the-human | Isolate profiles, worktrees and test inputs. Replay the same command, retry after interruption and compare results. Proceed on reversible choices within scope. |
| How will we know? | build-the-lever, test-behavior-not-implementation, prove-it-works, sequence-verifiable-units | Keep a rerunnable probe. Check the public result on base and head. Land one verified slice at a time. |

For a contested change, give a reviewer the contract and a way to falsify
it. Reproduce findings before editing. In the PR explain why, scope, risk,
test results and what remains unverified. A second model or a successful
build alone cannot demonstrate that the reader’s progress survived.
