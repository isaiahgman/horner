# Reading history performance

Run this experiment when changing the journal, codec, startup or History.
From the project root with the [development prerequisites](../README.md#development)
and locked dependencies installed, run

```sh
npm run build:qa
npx playwright install chromium
npx playwright test --config scripts/benchmark.config.ts
```

The [benchmark](../scripts/benchmark.history.ts) uses an isolated Chromium
profile, a local guest-only QA build on port 4189, and synthetic data. It
blocks external requests and service workers. No credentials, Firebase calls
or telemetry are involved. Keep the machine free of other builds and test
runs when comparing changes.

## Method

Each synthetic day completes one chapter on each of the ten lists. Each size
starts with an untouched active day. Five reloads alternate checking and
unchecking the first chapter. Each reload checks the prior tap and each
History visit verifies the initial page size. The timer excludes seeding
and Playwright's wait for an actionable button.

- **Ready** measures navigation to the first enabled chapter checkbox.
  This includes serving the local bundle, reading IndexedDB and validating
  the saved profile.
- **Tap** and **History** measure from the click event through the DOM change
  and layout. History opens at most 30 summaries. Neither includes screen paint.
- **IDB** runs from the start of the read/write transaction through its
  completion event. **Saved** runs from the tap through the same event and
  includes the synchronous journal. Times overlap and should not be added.
- **JSON** measures one stringify of the already encoded cloud document,
  averaged over 20 iterations per reload. The codec's own work, including
  chapter lookup, occurs in the actual save path.
- **Heap** is retained JavaScript heap after forced garbage collection on
  History. It excludes peak allocations and browser or OS memory.
- **Bytes** is the UTF-8 length of the compact document as JSON before
  server metadata. It estimates how the payload grows. Firestore storage,
  protocol overhead, compression, retries and billed egress differ. See
  [emulator usage](firestore-usage.md) for document operations.

## Results and storage decision

The table shows medians from Chromium 153.0.8010.12 on a shared Linux
runner in December 2026. Pixel 7 emulation sets the viewport and input.
CPU, disk and memory are the runner's. Other tests shared the host.
Compare broad trends and rerun before drawing conclusions about mobile
latency. All durations are milliseconds.

| Days | Ready | Tap | IDB | Saved | History | JSON | Heap MiB | Bytes |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 309.4 | 7.4 | 22.5 | 27.4 | 8.2 | 0.01 | 3.51 | 255 |
| 365 | 351.9 | 9.1 | 23.4 | 31.2 | 23.3 | 0.03 | 3.69 | 23,663 |
| 1,825 | 579.3 | 24.3 | 47.3 | 70.1 | 24.1 | 0.43 | 4.18 | 117,915 |
| 3,650 | 550.5 | 44.4 | 177.4 | 211.7 | 25.8 | 0.66 | 4.70 | 235,741 |
| 7,300 | 764.5 | 88.9 | 249.4 | 348.0 | 42.1 | 1.05 | 6.01 | 471,402 |
| 10,000 | 470.2 | 55.7 | 154.1 | 213.7 | 15.0 | 0.76 | 6.89 | 645,735 |

Every save that encodes history resolves ten chapter IDs per day. At 10,000
days that means 100,000 lookups before the write. Replacing the repeated
linear searches with a per-list index preserved the compact JSON byte for
byte at all six sizes. A separate Node 22 comparison using the same profiles
alternated the two versions of `encodeCloudCurrent` eleven times each.
Median process CPU time at 10,000 entries fell from 84.8 to 38.0 ms.
This measures encoding alone. IndexedDB still copies the full state.
In the browser the 10,000-day median tap took 128.5 ms before indexing
and 55.7 ms afterward. The high variation across sizes, especially the
slower 7,300-day run, makes the precise browser speedup uncertain.

**Keep the atomic cloud document for now.** At 10,000 days the default-plan
fixture uses about 76% of the codec's 850,000-byte budget. The
[codec tests](../src/data/cloud-codec.test.ts) cover larger counts, legacy
goals and a long URL. The size limit alone is a poor trigger for splitting
history. For example, 100 readers with five years of history, each doing
11 full reads daily for 30 days, would transfer about 3.62 GiB of JSON.
At 20 years the same estimate becomes 14.49 GiB, above Spark's 10 GiB
monthly outbound allowance. These are hypothetical loads.

Check actual outbound usage and profile the app on a physical phone before
changing storage. If journaling delays taps, measure reuse of unchanged
encoded days first. If repeated full reads dominate bandwidth, prototype a
small current document and immutable history chunks in the emulator. Test
atomic restore, old-client compatibility, conflict recovery and the extra
reads needed to rebuild a profile before migrating.
