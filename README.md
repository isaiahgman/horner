# Horner

A local-first, phone-first companion for Professor Grant Horner's Ten Lists
Bible Reading System. Choose 1–30 chapters a day. The default is one from
each of ten lists. Only completed reading advances a list, so skipped days
never create a backlog. Extra reading counts separately.

**Live app:** [isaiahgman.github.io/horner](https://isaiahgman.github.io/horner/)

## Start reading

Open the live app in Safari or Chrome. Use **Add to Home Screen** to install the
PWA, which works offline after its first successful load. Reading needs no
account; a verified Google sign-in adds cloud recovery and cross-device sync.
New profiles start at Day 1, while existing progress is preserved.

On the welcome screen, tap or slide between **Dark** and **Light** to
preview either appearance without losing your chapter choice. Your browser
remembers the selection. In **Settings → Appearance**, slide between
**Dark**, **Light** and **System**. System follows your device's theme.

Choose **2** to read from lists 1 and 2, then 3 and 4 on the next day
you read. Choose **15** for two chapters each from the first five lists
and one from every other list. The groups swap after each day with reading.
At 30, each list gets three chapters. You can always read more using **More**.

To adjust your goal, open **Settings → Change daily chapters**, choose a
preset or enter a custom number, then tap **Save changes**. If you have
already read something today, the new goal starts on your next reading day.
Otherwise it applies immediately.

Tap a chapter to read that passage on ESV.org in a new tab. The separate
**Apple Books** link on Today opens Crossway’s [ESV Reader’s Bible (Ebook)](https://books.apple.com/us/book/esv-readers-bible-ebook/id943512322).
Tap **Read** there if prompted and use the book’s contents to find the chapter.

## Your progress

- Reading saves immediately to IndexedDB. Guest progress and each Google
  account have separate local profiles; signing out hides account progress
  without deleting it. Google sign-in from the welcome screen uses the chosen
  plan for a new account and resumes an existing account. In Settings, select
  **Use guest progress for a new account** to copy this browser’s guest plan and
  progress only if that Google account has no local or cloud copy. Leave it
  unchecked on a shared device to start a separate account at the default pace.
- When signing in for the first time on a device, connect to the internet
  so Next Ten can check for an existing plan. If setup stalls, use **Retry
  cloud** or sign out to read as a guest. Established plans work offline.
- Signed-in sync checks Firestore on authentication, focus/resume, and reconnect.
  The newer revision wins; different copies at the same revision require your
  choice. Avoid editing the same account on two offline devices at once.
- If another tab saves first, select **Reload** to reopen that progress,
  then retry your change. Refresh all open tabs after updating the app.
- If tabs close with different unsaved changes, **Choose a reading copy**
  lets you compare them, download backups and choose where to continue.
  **Settings → Recovered copies** keeps those backups on this device for
  the same guest or account. Download any you want to keep before clearing
  browser data. You can delete a copy without changing your reading.
- Clearing browser data removes the local copy. Successfully synced progress
  can be restored by signing in with the same Google account. Guest-only or
  unsynced changes can be lost. Export JSON for an independent backup. Review
  the backup preview before selecting **Restore**. Restore and reset download
  a safety copy before changing progress.
- Local profiles are not encrypted against someone using the same browser or
  OS profile. Use a separate profile on shared or untrusted devices.

To check a save, open **Settings → Backup and storage → Diagnostics**.
The last sync time applies to this session. If the device cannot save,
export your progress before closing.

See [sync details](docs/architecture.md#local-and-cloud-lifecycle) and the
[reading-data recovery guide](docs/recovery.md).

## Development

Use Node.js 22.12 or newer in the Node 22 LTS line, matching CI. The rules suite also needs Java 21 and Firebase CLI
15.26.0 (`npm install --global firebase-tools@15.26.0`).

```sh
npm install
npm run check
npm run dev
```

`npm run check` validates production import boundaries and cycles, verifies
the [dependency graph](docs/dependencies.md), type-checks source and tests,
and runs Vitest. After a production import change, run `npm run graph` and
review the diagram diff. See [where to make changes](docs/architecture.md#system-shape)
and the [architectural audit](docs/architecture-audit.md).

Before publishing a code change, also run the production build and browser
suite:

```sh
npm run build
npx playwright install chromium webkit
npm run test:e2e
npm run test:e2e:webkit
npm run test:rules # requires Java 21
```

The Playwright suite serves the production bundle locally and uses the real
guest IndexedDB/localStorage persistence path. GitHub Actions repeats these
checks, including the Firestore emulator suite, before Pages deploys. An isolated guest-only
QA build supports synthetic UI review without production Firebase access; see
[local QA preview instructions](docs/qa-preview-build.md). Production still gets
only a brief signed-in cloud smoke test after the gated deployment.

All pull requests, including drafts and stacked PRs, run the same verification
checks in a separate read-only workflow. PR checks use the local Firestore
emulator and do not receive production credentials, upload a Pages artifact,
or deploy the app or rules. Each PR has its own verification queue, separate
from production.

PR verification runs the full browser suite in Chromium with Pixel 7 emulation
and WebKit with iPhone 13 emulation, including PWA cache-reload checks. WebKit
automation is not a substitute for a smoke test in Safari on a physical iPhone.
The WebKit preview uses HTTPS with a disposable local certificate and needs
OpenSSL. The production workflow keeps its existing Chromium browser gate.
Chromium tests browser offline mode; WebKit tests a stopped, isolated origin
because its offline emulation currently rejects service-worker responses.
WebKit airplane-mode and online/offline-event behavior remain unverified.

Pushing `main` runs the complete production pipeline: verification, a
rules-only Firestore deployment, and then GitHub Pages publication. The hosted
files contain no personal reading data. Firestore documents live under the
signed-in user's UID; [Firestore rules](firestore.rules) require a verified
Google identity and prevent access to another account's progress.

## Hosting and security

The Firebase project `horner-next-ten-isaiah` stays on the free Spark plan.
Public Firebase web configuration identifies the project; it does not grant
database access. Never commit service-account keys or other secrets.

Spark has finite, project-wide quotas shared by all readers; exhausting them
can temporarily interrupt cloud sync. Do not attach billing or add paid Google
Cloud services, Functions, or phone authentication. No nightly job is needed:
reading-day rollover happens when the app opens or resumes.

See the [security and quota boundaries](docs/architecture.md#free-tier-and-security-boundaries)
and [production deployment guide](docs/architecture.md#production-deployment)
for credential setup, rotation, and the rules-only bootstrap fallback.
For small releases, frontend-only rollback, and the distinction from data
recovery, see the [release safety runbook](docs/release-safety.md).

## More detail

- [Product specification](docs/product-spec.md): reading behavior and acceptance criteria
- [Architecture and operations](docs/architecture.md): state flow, persistence, testing, and deployment
- [AI development with pstack](docs/pstack.md) and [verification skill](.agents/skills/verify-horner/SKILL.md)
- [Maintenance guide](docs/maintenance.md) and [failure matrix](docs/failure-matrix.md)
- [History benchmarks](docs/performance.md) and [Firestore usage](docs/firestore-usage.md)
