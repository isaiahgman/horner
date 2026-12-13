# Firestore calls during a reading session

For the default ten chapters, **each accepted check produced one write**.
Returning from another app can add reads. The two simulated reading days
below differed only in how often the reader returned to the page.

| Synthetic session | Document reads | Document writes |
| --- | ---: | ---: |
| First account setup on an empty profile | 2 | 1 |
| Next day, open once and check ten chapters | 1 | 11 |
| Following day, also return to the page before each check | 11 | 11 |
| Reload later the same day with all ten checked | 1 | 0 |

The setup reads check the account and then check again inside the creation
transaction. That second check protects a concurrent sign-in. On later days
the initial read reconciles the two copies and the first write persists
rollover. A focus event checks the server for progress from another device.
Keep that protection and immediate per-edit saves while usage is modest.

## Reproduce locally

Use the [development prerequisites](../README.md#development) with local
ports 4178 and 8080 available. Run the measurement separately from rules
tests, which clear the emulator database between cases.

```sh
npm ci
npx playwright install chromium
npm run build
HORNER_USAGE=1 firebase emulators:exec --project demo-horner --only firestore --config firebase.json \
  "npx vitest run tests/usage.test.ts --reporter=verbose"
```

The [opt-in test](../tests/usage.test.ts) drives the local production build
in Chromium with a Pixel 7 viewport. It blocks service workers and external
page requests. A synthetic verified reader replaces Google sign-in. The
browser forwards cloud calls to the [real adapter](../src/data/cloud.ts)
in Node, with the Firebase SDK connected to the local Firestore emulator
under the repository's security rules. The test counts server document
gets and sets, including calls inside the transaction. It waits for saves,
injects ten separate focus events on the second reading day, and checks
that the final reload still shows ten completed chapters.

This measures successful SDK calls for a controlled scenario. Actual billed
usage can differ with network retries, legacy migrations, additional devices,
or the focus and visibility events delivered by a particular browser.
The test does not measure production traffic, network bytes or mobile latency.

## Interpreting the free allowance

At 100 signed-in readers each following the more active scenario once a
day, the sample projects to 1,100 reads and 1,100 writes a day. That uses
2.2% of 50,000 daily reads and 5.5% of 20,000 daily writes. These allowances
are shared across the entire project.

Outbound transfer can be limiting even when document counts are low. At
1,000 readers doing 11 reads a day for 30 days, just 32 KiB per read would
total about 10.1 GiB, above the monthly 10 GiB allowance. The stored history
travels with the profile on each full read. Use the [history benchmarks](performance.md)
to estimate how encoded size changes with age. JSON bytes are only a proxy
for transfer. Check actual Firebase usage before broadening access or
changing storage, and leave headroom for retries and setup.

Review [current quotas](https://firebase.google.com/docs/firestore/quotas)
and the [Spark plan](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans).
On Spark, exhausted quotas can interrupt cloud operations until reset.
Established profiles retain their local progress.
