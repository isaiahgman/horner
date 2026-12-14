# Horner

[**Open Next Ten**](https://isaiahgman.github.io/horner/) · [How the plan works](docs/product-spec.md#core-model) · [Recover progress](docs/recovery.md) · [Development](#development)

Next Ten is a phone-friendly tracker for Professor Grant Horner’s Ten Lists
Bible Reading System. Choose **1–30 chapters a day** and check off what you
read. Each list remembers its own place.

At the default goal, read Matthew 1 and 2 on Friday and leave Genesis 1
unchecked. Come back on Monday and you’ll see **Matthew 3** and **Genesis 1**.
Skipping the weekend creates no catch-up work.

## Start reading

1. Pick a daily goal and tap **Start reading**. No account required.
2. In **Today**, tap a chapter to open the passage on ESV.org, or use your
   own Bible. Check the box when you finish. The rows stay put until the
   next reading day, which starts at 4 a.m. local time by default.
3. Finish a list’s planned chapters to unlock **More**. Extra chapters count
   separately and advance that list. **History** shows past days read-only.

| Daily goal | What appears in Today |
| --- | --- |
| 2 | Lists 1 and 2, then 3 and 4 on the next day you read |
| 10 (default) | One chapter from each list |
| 15 | Two chapters from five lists and one from the others. The groups swap after a day with reading. |
| 30 | Three consecutive chapters per list |

Use **Settings → Change daily chapters** to adjust your pace. A new goal
applies immediately on an untouched day. After your first checkmark it starts
on the next reading day. You can also change the start hour and choose
Dark, Light or System appearance.

Use **Add to Home Screen** to install the app. After the first successful
load, you can track reading offline. Opening passages on ESV.org requires
internet access. The [Apple Books shortcut](https://books.apple.com/us/book/esv-readers-bible-ebook/id943512322)
opens Crossway’s ESV Reader’s Bible.

## Your progress

**On this device.** The browser saves edits locally. Guests and each Google
account have separate profiles. Signing out hides the account copy and keeps
it on the device. Use separate browser profiles on shared devices.

**Across devices.** Connect to the internet for first sign-in. To copy guest
progress, select **Use guest progress for a new account** in Settings, then
**Sign in with Google**. Existing accounts keep their own plans. The guest
copy stays on this device. Wait for **Cloud saved** before switching devices.
Opening Today on a later day won’t overwrite a checkmark on another device.

**If copies disagree.** Avoid editing on two offline devices. Different
copies at the same revision prompt you to choose. A higher revision can
replace independent edits. If another tab saves first, reload before
retrying. See [how to recover competing copies](docs/failure-matrix.md#what-happens-if-two-devices-diverge).

**Keep a backup.** In **Settings → Backup and storage**, use **Export JSON
backup** before clearing browser data or replacing a plan. Clearing data
can erase guest and unsynced progress. Import shows a preview. Restore and
reset download a safety copy. If saving fails, check **Diagnostics** and
export before closing. See the [recovery guide](docs/recovery.md).

## Development

Use Node.js 22.12 or later in the 22.x line. The app uses React, TypeScript,
Vite, IndexedDB and optional Firebase Authentication and Firestore.

```sh
npm ci
npm run check
npm run dev
```

The check covers types, Vitest and [module boundaries](docs/dependencies.md).
After changing imports, run `npm run graph` and review the diff.

For browser and emulator checks, install Java 21, Firebase CLI 15.26.0 and
OpenSSL. Use synthetic profiles.

```sh
npm run build
npx playwright install chromium webkit
npm run test:e2e
npm run test:e2e:webkit
HORNER_USAGE=1 npm run test:rules
```

Omit `HORNER_USAGE=1` to run just the Firestore rules. The browser suites
use mobile Chromium and WebKit. Check installed Safari
and airplane mode on a physical device separately. See [guest QA](docs/qa-preview-build.md)
and [PR verification](docs/architecture.md#pull-request-verification).

## Hosting and security

Merging to `main` verifies the build, deploys [Firestore rules](firestore.rules)
and publishes GitHub Pages. The rules require a verified Google identity
and restrict each reader to their own data. Keep secrets out of Git. Stay on
the free Spark plan. [Shared quotas](docs/firestore-usage.md) can interrupt sync.

## Project guides

- [Product specification](docs/product-spec.md) and [design decisions](docs/decisions.md)
- [Architecture](docs/architecture.md), [profile lifecycle](docs/lifecycle.md) and [failure tests](docs/failure-matrix.md)
- [Working with pstack](docs/pstack.md) and [verifying a change](.agents/skills/verify-horner/SKILL.md)
- [Maintenance](docs/maintenance.md), [performance](docs/performance.md) and [release safety](docs/release-safety.md)
