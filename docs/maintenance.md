# Maintaining Horner

Start with the [design decisions](decisions.md) and
[change guide](architecture.md#changing-one-feature). Keep unrelated dependency
updates separate from behavior changes so regressions are easier to isolate.

## Reviewing a change

- Reproduce a failure with a synthetic profile. Keep the smallest test that
  catches it. For an asynchronous fix, exercise a delayed response after a
  profile change or a retry.
- Keep reading decisions in the domain, rendering in views and storage calls
  in adapters. After changing imports, run `npm run graph` and inspect the
  [new edges](dependencies.md). Run `npm run check` to catch cycles, boundary
  violations and type errors.
- For a format change, test old records, interrupted writes and backup imports.
  Review old installed clients against new rules. A frontend rollback cannot
  undo writes. Follow the [release checks](release-safety.md#before-merging-a-release).

## Reviewing dependency updates

[Dependabot](../.github/dependabot.yml) checks npm and GitHub Actions weekly.
For a proposed update, use the [CI toolchain](../.github/workflows/verify-pr.yml)
and compare the base and candidate on separate clean checkouts.

```sh
npm ci
npm outdated --include=dev
npm audit
npm ls @firebase/firestore @grpc/grpc-js workbox-build glob
```

`npm outdated` exits with status 1 when updates exist. Compare **wanted**
(within the declared range) with **latest** before selecting an update.
Inspect the lockfile diff, especially new install scripts, engines and peers.
For a new package, explain the capability it adds and its impact on offline
loading. Keep workflow actions pinned to reviewed commit SHAs.

### Review of the 2026-12-13 lockfile

The [baseline](https://github.com/isaiahgman/horner/blob/60807c8265094ff09220d68df94823885338e40a/package-lock.json)
had zero known advisories in `npm audit`. The following findings guide the
next updates. Recheck registry results when preparing a change.

| Update candidate | What to verify |
| --- | --- |
| React and React DOM 19.3.0 → 19.3.1 | Update the pair together. Check focus, rapid taps and lifecycle tests. |
| Dexie 4.4.6 → 4.4.7 | Exercise stale tabs, interrupted recovery and legacy upgrades in both browsers. |
| Firebase 12 → 13 and rules testing 5 → 6 | Check peer requirements together. Run the emulator and account-switch tests. Confirm the guest QA build still excludes Firebase. |
| TypeScript 6 → 7 | [The graph checker](../scripts/architecture.mjs) imports the compiler API. Verify module resolution and negative fixtures as well as type checking. |
| Vite React plugin, PWA plugin and Vitest majors | Test each change in isolation. Check [browser targets](architecture.md#build-compatibility), lazy Firebase chunks and offline reloads. |

### Checking the two overrides

The [advisory fixes](https://github.com/isaiahgman/horner/commit/edaf2fd0e4d2b9fb4a30ea063fa333f77976940c)
select versions outside the parent packages' requested ranges.

| Parent | Requested | Locked override | Exercise |
| --- | --- | --- | --- |
| `@firebase/firestore@4.17.2` | `@grpc/grpc-js ~1.9.0` | `1.13.7` | Node SDK and Firestore emulator |
| `workbox-build@7.4.1` | `glob ^11.0.1` | `15.0.3` | PWA precache generation and offline reload |

Each override matches an exact parent version. A parent upgrade can silently
stop applying it. Check the resolved tree above. Test removing a redundant
pin on the candidate branch, regenerate the lockfile and repeat the audit.
Keep a pin narrowly scoped if the upstream resolution still needs a fix.
Verify both production and isolated QA builds, browser suites and rules on
the final commit before release.
